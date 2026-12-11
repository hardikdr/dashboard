// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
// All filesystem paths below are generated inside a private temporary directory.
/* eslint-disable security/detect-non-literal-fs-filename */

import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  createViewerProvider,
} from '../lib/ironcore/viewer.js'
import kubeClient from '@gardener-dashboard/kube-client'
import {
  vi,
  beforeAll,
  afterAll,
  beforeEach,
  it,
  expect,
} from 'vitest'

vi.unmock('@gardener-dashboard/kube-config')
vi.mock('@gardener-dashboard/kube-client', () => ({ default: { createConfiguredClient: vi.fn(config => ({ config })) } }))
const identity = 'gardener.cloud:viewer:test@example.com'

// Generic dev target config — no landscape-specific values committed.
const testDevTarget = {
  server: 'https://api.dev-cluster.example.com',
  context: 'garden-example--dev-cluster-external',
  zone: 'dev-zone',
  namespace: 'dev-namespace',
  gardenClusterIdentity: 'example-landscape',
  shootName: 'dev-cluster',
  shootNamespace: 'garden-example',
  title: 'Dev · dev-zone',
}

let directory, file, config, run, now, cert, key
beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'viewer-unit-'))
  file = join(directory, 'config.json')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(directory, 'key'), '-out', join(directory, 'cert'), '-days', '1', '-subj', '/O=gardener.cloud:project:viewers/CN=' + identity], { stdio: 'ignore' })
  cert = readFileSync(join(directory, 'cert'), 'utf8')
  key = readFileSync(join(directory, 'key'), 'utf8')
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))
beforeEach(() => {
  now = Date.now()
  config = {
    'current-context': testDevTarget.context,
    contexts: [{ name: testDevTarget.context, context: { cluster: 'dev', user: 'viewer' } }],
    clusters: [{
      name: 'dev',
      cluster: {
        server: testDevTarget.server,
        'certificate-authority-data': Buffer.from(cert).toString('base64'),
        extensions: [{ name: 'client.authentication.k8s.io/exec', extension: { gardenClusterIdentity: testDevTarget.gardenClusterIdentity, shootRef: { name: testDevTarget.shootName, namespace: testDevTarget.shootNamespace } } }],
      },
    }],
    users: [{ name: 'viewer', user: { exec: { command: 'kubectl-gardenlogin', args: ['get-client-certificate', '--access-level=viewer'], apiVersion: 'client.authentication.k8s.io/v1beta1', provideClusterInfo: true } } }],
  }
  run = vi.fn(async () => ({ stdout: JSON.stringify({ apiVersion: 'client.authentication.k8s.io/v1beta1', kind: 'ExecCredential', status: { clientCertificateData: cert, clientKeyData: key, expirationTimestamp: new Date(now + 900000).toISOString() } }) }))
})
function provider () {
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 })
  chmodSync(file, 0o600)
  return createViewerProvider({ kubeconfigFile: file, identity, devTarget: testDevTarget, run, now: () => now })
}
it('uses only fixed viewer exec, TLS and certificate identity in memory; renews on demand once concurrently', async () => {
  const getClient = provider()
  const [first, second] = await Promise.all([getClient(), getClient()])
  expect(first).toBe(second)
  expect(run).toHaveBeenCalledTimes(1)
  expect(run.mock.calls[0].slice(0, 2)).toEqual(['kubectl-gardenlogin', ['get-client-certificate', '--access-level=viewer']])
  expect(JSON.parse(run.mock.calls[0][2].env.KUBERNETES_EXEC_INFO).spec).toMatchObject({ interactive: false, cluster: { server: testDevTarget.server, config: { shootRef: { name: testDevTarget.shootName, namespace: testDevTarget.shootNamespace } } } })
  expect(first.config.rejectUnauthorized).toBe(true)
  expect(first.config.cert).toBe(cert)
  now += 850000
  expect(await getClient()).not.toBe(first)
  expect(run).toHaveBeenCalledTimes(2)
})
it.each(['command', 'args', 'env', 'user', 'server', 'tls', 'context'])('rejects unsafe %s configuration before execution', async field => {
  if (field === 'command') {
    config.users[0].user.exec.command = 'sh'
  }
  if (field === 'args') {
    config.users[0].user.exec.args = ['get-client-certificate', '--access-level=admin']
  }
  if (field === 'env') {
    config.users[0].user.exec.env = [{ name: 'KUBECONFIG', value: 'admin' }]
  }
  if (field === 'user') {
    config.users[0].user.token = 'never-use-this'
  }
  if (field === 'server') {
    config.clusters[0].cluster.server = 'https://other.example'
  }
  if (field === 'tls') {
    config.clusters[0].cluster['insecure-skip-tls-verify'] = true
  }
  if (field === 'context') {
    config['current-context'] = 'other'
  }
  expect(provider).toThrow()
  expect(run).not.toHaveBeenCalled()
})
it('rejects wrong certificate identity, expired or token-only results without creating a client', async () => {
  for (const status of [{ clientCertificateData: cert, clientKeyData: key, expirationTimestamp: new Date(now - 1).toISOString() }, { token: 'private-token' }, { clientCertificateData: cert.replace(/./, 'broken'), clientKeyData: key }]) {
    run.mockResolvedValue({ stdout: JSON.stringify({ kind: 'ExecCredential', apiVersion: 'client.authentication.k8s.io/v1beta1', status }) })
    await expect(provider()()).rejects.toMatchObject({ statusCode: 503, message: 'Approved Dev viewer credentials are unavailable' })
  }
  writeFileSync(file, JSON.stringify(config))
  run.mockResolvedValue({ stdout: JSON.stringify({ kind: 'ExecCredential', apiVersion: 'client.authentication.k8s.io/v1beta1', status: { clientCertificateData: cert, clientKeyData: key, expirationTimestamp: new Date(now + 900000).toISOString() } }) })
  const other = createViewerProvider({ kubeconfigFile: file, identity: 'gardener.cloud:viewer:other@example.com', devTarget: testDevTarget, run, now: () => now })
  await expect(other()).rejects.toMatchObject({ statusCode: 503 })
  expect(kubeClient.createConfiguredClient).not.toHaveBeenCalled()
})
it('sanitizes failed renewals, discards stale credentials and retries without fallback', async () => {
  const getClient = provider()
  await getClient()
  now += 850000
  run.mockRejectedValueOnce(Object.assign(new Error('private-key'), { stdout: 'credential', stderr: 'secret' }))
  await expect(getClient()).rejects.toMatchObject({ statusCode: 503, message: 'Approved Dev viewer credentials are unavailable' })
  await getClient()
  expect(run).toHaveBeenCalledTimes(3)
})
