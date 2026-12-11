// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import {
  readFileSync,
  statSync,
} from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  X509Certificate,
  createPrivateKey,
} from 'node:crypto'
import httpErrors from 'http-errors'
import { timeIroncore } from './timing.js'
import kubeConfig from '@gardener-dashboard/kube-config'
import kubeClient from '@gardener-dashboard/kube-client'

const execute = promisify(execFile)

// An operator-local viewer bridge, not general kubeconfig exec support. Never
// execute configured commands, arguments, env or shell text from a kubeconfig.
export function createViewerProvider ({ kubeconfigFile, identity, devTarget, options = {}, run = execute, now = Date.now }) {
  assert.ok(devTarget?.server && devTarget?.context && devTarget?.gardenClusterIdentity && devTarget?.shootName && devTarget?.shootNamespace, 'devTarget config is required')
  // Paths are trusted local startup configuration, never request input.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  assert.equal(statSync(kubeconfigFile).mode & 0o077, 0, 'Viewer kubeconfig must be private')
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const config = kubeConfig.parseKubeconfig(readFileSync(kubeconfigFile, 'utf8'))
  assert.equal(config['current-context'], devTarget.context)
  assert.match(identity, /^gardener\.cloud:viewer:[^\s]+$/)
  const cluster = config.currentCluster
  assert.equal(cluster.server, devTarget.server)
  assert.ok(cluster['certificate-authority-data'])
  assert.ok(!cluster['insecure-skip-tls-verify'] && !cluster['proxy-url'] && !cluster['tls-server-name'])
  assert.deepEqual(Object.keys(config.currentUser), ['exec'], 'Only viewer exec credentials are accepted')
  const exec = config.currentUser.exec
  assert.equal(exec.command, 'kubectl-gardenlogin')
  assert.deepEqual(exec.args, ['get-client-certificate', '--access-level=viewer'])
  assert.ok(!exec.env?.length)
  assert.equal(exec.apiVersion, 'client.authentication.k8s.io/v1beta1')
  assert.equal(exec.provideClusterInfo, true)
  const extension = cluster.extensions?.find(e => e.name === 'client.authentication.k8s.io/exec')?.extension
  assert.deepEqual(extension, { gardenClusterIdentity: devTarget.gardenClusterIdentity, shootRef: { name: devTarget.shootName, namespace: devTarget.shootNamespace } })
  const info = JSON.stringify({
    apiVersion: exec.apiVersion,
    kind: 'ExecCredential',
    spec: { interactive: false, cluster: { server: devTarget.server, 'certificate-authority-data': cluster['certificate-authority-data'], config: extension } },
  })
  const base = new kubeConfig.ClientConfig({ currentCluster: cluster, currentUser: {} })
  let cached; let expiresAt = 0; let pending
  async function renew () {
    try {
      const { stdout } = await timeIroncore('credentials.renew', () => run('kubectl-gardenlogin', ['get-client-certificate', '--access-level=viewer'], {
        env: { ...process.env, KUBERNETES_EXEC_INFO: info },
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
      }))
      const credential = JSON.parse(stdout)
      assert.equal(credential.kind, 'ExecCredential')
      assert.equal(credential.apiVersion, exec.apiVersion)
      const { clientCertificateData: cert, clientKeyData: key, expirationTimestamp, token } = credential.status
      assert.ok(cert && key && !token)
      const certificate = new X509Certificate(cert)
      assert.equal(certificate.subject.split('\n').find(v => v.startsWith('CN=')), 'CN=' + identity)
      assert.deepEqual(certificate.subject.split('\n').filter(v => v.startsWith('O=')), ['O=gardener.cloud:project:viewers'])
      assert.ok(certificate.checkPrivateKey(createPrivateKey(key)))
      const expiry = Math.min(Date.parse(expirationTimestamp), Date.parse(certificate.validTo))
      assert.ok(Date.parse(certificate.validFrom) <= now() && expiry > now() + 60000)
      cached = kubeClient.createConfiguredClient(base.extend({ cert, key }), { requestTimeout: 15000, ...options })
      expiresAt = expiry
      return cached
    } catch {
      cached = undefined
      expiresAt = 0
      // Exec errors include stdout/stderr; never propagate or log them.
      throw new httpErrors.ServiceUnavailable('Approved Dev viewer credentials are unavailable')
    }
  }
  return async function getClient () {
    if (cached && now() < expiresAt - 60000) {
      return cached
    }
    if (!pending) {
      pending = renew().finally(() => {
        pending = undefined
      })
    }
    return pending
  }
}
