// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  beforeEach,
  it,
  expect,
  vi,
} from 'vitest'
import {
  createPersistenceClient,
  createReloadingPersistenceProvider,
} from '../lib/ironcore/machinePersistence.js'
import { assertPersistenceScope } from '../lib/ironcore/machineEditing.js'
import {
  createLocalBoundary,
  targets,
} from '../lib/ironcore/local.js'

const mocks = vi.hoisted(() => ({ readFileSync: vi.fn(), statSync: vi.fn(), createConfiguredClient: vi.fn() }))
vi.mock('node:fs', () => ({ readFileSync: mocks.readFileSync, statSync: mocks.statSync }))
vi.mock('@gardener-dashboard/kube-client', () => ({ default: { createConfiguredClient: mocks.createConfiguredClient } }))
const server = 'https://127.0.0.1:52682'
const scope = { namespace: 'default', name: 'real', uid: 'uid' }
let config
beforeEach(() => {
  config = { apiVersion: 'v1', kind: 'Config', 'current-context': 'dedicated-local', contexts: [{ name: 'dedicated-local', context: { cluster: 'local', user: 'writer' } }], clusters: [{ name: 'local', cluster: { server, 'certificate-authority-data': 'Y2E=' } }], users: [{ name: 'writer', user: { token: 'test-token' } }] }
  mocks.readFileSync.mockReset().mockImplementation(() => JSON.stringify(config))
  mocks.statSync.mockReset().mockReturnValue({ mode: 0o100600 })
  mocks.createConfiguredClient.mockReset().mockReturnValue({ dedicated: true })
})
it.each([undefined, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }])('does not load credentials unless explicitly enabled: %s', gate => {
  expect(createPersistenceClient(gate, server)).toBeUndefined()
  expect(mocks.readFileSync).not.toHaveBeenCalled()
  expect(mocks.createConfiguredClient).not.toHaveBeenCalled()
})
it('loads only the configured private static Local identity using the existing client', () => {
  expect(createPersistenceClient({ enabled: true, kubeconfigFile: '/operator/local-writer' }, server, { requestTimeout: 15000 })).toEqual({ dedicated: true })
  expect(mocks.readFileSync).toHaveBeenCalledExactlyOnceWith('/operator/local-writer', 'utf8')
  expect(mocks.createConfiguredClient).toHaveBeenCalledTimes(1)
  expect(mocks.createConfiguredClient.mock.calls[0][0]).toMatchObject({ auth: { bearer: 'test-token' }, rejectUnauthorized: true, url: server })
})
it('reloads renewed SA credentials and refuses changed CA, identity and expired tokens', async () => {
  const subject = 'system:serviceaccount:default:dashboard-local-developer'
  const token = (sub = subject, exp = Math.floor(Date.now() / 1000) + 3600) => 'header.' + Buffer.from(JSON.stringify({ sub, exp })).toString('base64url') + '.signature'
  config.users[0].user.token = token()
  const reload = createReloadingPersistenceProvider({ enabled: true, kubeconfigFile: '/operator/local-writer', development: { enabled: true, serviceAccountSubject: subject } }, server)
  config.users[0].user.token = token(subject, Math.floor(Date.now() / 1000) + 7200)
  await expect(reload()).resolves.toEqual({ dedicated: true })
  expect(mocks.createConfiguredClient.mock.calls.at(-1)[0].auth.bearer).toBe(config.users[0].user.token)
  config.clusters[0].cluster['certificate-authority-data'] = 'ZGlmZmVyZW50'
  await expect(reload()).rejects.toMatchObject({ statusCode: 503 })
  config.clusters[0].cluster['certificate-authority-data'] = 'Y2E='
  config.users[0].user.token = token('system:serviceaccount:default:other')
  await expect(reload()).rejects.toMatchObject({ statusCode: 503 })
  config.users[0].user.token = token(subject, 1)
  await expect(reload()).rejects.toMatchObject({ statusCode: 503 })
})
it('requires a private explicit file and never falls back to dashboard credentials', () => {
  expect(() => createPersistenceClient({ enabled: true }, server)).toThrow()
  mocks.statSync.mockReturnValue({ mode: 0o100644 })
  expect(() => createPersistenceClient({ enabled: true, kubeconfigFile: '/operator/local-writer' }, server)).toThrow('private')
  expect(mocks.createConfiguredClient).not.toHaveBeenCalled()
})
it.each(['remote', 'insecure', 'proxy', 'tls-name', 'exec', 'auth-provider', 'token-file', 'no-credentials', 'no-ca'])('rejects unsafe persistence configuration: %s', field => {
  const cluster = config.clusters[0].cluster
  const user = config.users[0].user
  if (field === 'remote') {
    cluster.server = 'https://attacker.example'
  }
  if (field === 'insecure') {
    cluster['insecure-skip-tls-verify'] = true
  }
  if (field === 'proxy') {
    cluster['proxy-url'] = 'https://attacker.example'
  }
  if (field === 'tls-name') {
    cluster['tls-server-name'] = 'attacker.example'
  }
  if (field === 'exec') {
    user.exec = { command: 'arbitrary' }
  }
  if (field === 'auth-provider') {
    user['auth-provider'] = { name: 'arbitrary' }
  }
  if (field === 'token-file') {
    user.tokenFile = '/other/file'
  }
  if (field === 'no-credentials') {
    config.users[0].user = {}
  }
  if (field === 'no-ca') {
    delete cluster['certificate-authority-data']
  }
  expect(() => createPersistenceClient({ enabled: true, kubeconfigFile: '/operator/local-writer' }, server)).toThrow()
  expect(mocks.createConfiguredClient).not.toHaveBeenCalled()
})
it.each([undefined, { enabled: false }, { enabled: 'true', machine: scope }, { enabled: true }, { enabled: true, machine: { ...scope, uid: '' } }])('fails closed on absent or incomplete gates: %s', gate => {
  expect(() => assertPersistenceScope(gate, 'default', 'real', 'uid')).toThrow()
})
it.each(['namespace', 'name', 'uid'])('requires exact approved %s', field => {
  const gate = { enabled: true, machine: { ...scope, [field]: 'other' } }
  expect(() => assertPersistenceScope(gate, 'default', 'real', 'uid')).toThrow()
})
it('rejects enabling persistence on Dev or using a mismatched Local endpoint/identity', () => {
  const client = { cluster: { server: new URL(server), insecureSkipTlsVerify: false } }
  const base = { target: targets.local, client, server, host: '127.0.0.1', namespaces: ['default'], persistence: { enabled: true, machine: scope } }
  expect(() => createLocalBoundary(base)).toThrow('separate Local')
  expect(() => createLocalBoundary({ ...base, persistenceClient: client })).toThrow('separate Local')
  expect(() => createLocalBoundary({ ...base, persistenceClient: { cluster: { server: new URL('https://127.0.0.1:9999'), insecureSkipTlsVerify: false } } })).toThrow()
  expect(() => createLocalBoundary({ ...base, target: { id: 'dev', title: 'Dev', context: 'garden-example--dev-external', zone: 'dev-zone', enabled: true }, devTargetConfig: { server: 'https://api.dev-cluster.example.com', context: 'garden-example--dev-external', zone: 'dev-zone', namespace: 'dev-namespace', gardenClusterIdentity: 'example-landscape', shootName: 'dev-cluster', shootNamespace: 'garden-example', title: 'Dev' }, client: undefined, getClient: vi.fn(), identity: 'gardener.cloud:viewer:test', server: 'https://api.dev-cluster.example.com' })).toThrow('Dev persistence')
})
it('lifecycle credentials require a dedicated static token; administrator client certificates are rejected', () => {
  config.users[0].user = { 'client-certificate-data': 'Y2E=', 'client-key-data': 'a2V5' }
  expect(() => createPersistenceClient({ enabled: true, tokenOnly: true, kubeconfigFile: '/operator/local-writer' }, server)).toThrow('dedicated static token')
  expect(mocks.createConfiguredClient).not.toHaveBeenCalled()
  config.users[0].user = { token: 'dedicated-test-token' }
  expect(createPersistenceClient({ enabled: true, tokenOnly: true, kubeconfigFile: '/operator/local-writer' }, server)).toEqual({ dedicated: true })
})
