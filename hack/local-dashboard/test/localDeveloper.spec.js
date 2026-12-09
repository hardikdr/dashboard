// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  mkdtempSync,
  rmSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import {
  localDeveloper,
  developerRBAC,
  collection,
} from '../internal/localDeveloper.mjs'

let directory, scope, cluster, request, current, tokenRequests
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'developer-test-'))
  scope = { name: 'dashboard-local-developer', namespace: 'default', testId: 'unit', server: 'https://127.0.0.1:12345', clusterUID: 'cluster', namespaceUID: 'namespace', names: ['dashboard-dev-e2e-unit-1'], networkNames: ['network'], volumeClassNames: [], volumePoolNames: [] }
  cluster = { server: scope.server, 'certificate-authority-data': 'test-ca' }
  current = new Map(); tokenRequests = 0
  for (const [name, uid] of [['kube-system', 'cluster'], ['default', 'namespace']]) {
    current.set('/api/v1/namespaces/' + name, { kind: 'Namespace', metadata: { name, uid } })
  }
  request = vi.fn(async (path, method = 'GET', body) => {
    if (path.endsWith('/token')) {
      tokenRequests++
      const exp = Math.floor(Date.now() / 1000) + 31536000
      const claims = { sub: 'system:serviceaccount:default:dashboard-local-developer', exp, 'kubernetes.io': { serviceaccount: { uid: 'ServiceAccount-uid' } } }
      return { status: { token: 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature', expirationTimestamp: new Date(exp * 1000).toISOString() } }
    }
    if (method === 'POST') {
      const actual = { ...structuredClone(body), metadata: { ...body.metadata, uid: body.kind + '-uid', resourceVersion: '1' } }
      current.set(path + '/' + body.metadata.name, actual)
      return actual
    }
    if (!current.has(path)) {
      throw Object.assign(new Error('NotFound'), { statusCode: 404 })
    }
    return structuredClone(current.get(path))
  })
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))
const run = action => localDeveloper({ action, scope, cluster, request, directory })
it('provisions once, renews only the token, and records exact UIDs without credentials', async () => {
  const first = await run('provision')
  expect(request.mock.calls.find(call => call[0].endsWith('/token'))[2].spec.expirationSeconds).toBe(31536000)
  expect(first.receipts).toHaveLength(5)
  expect(statSync(first.writerFile).mode & 0o777).toBe(0o600)
  const written = readFileSync(first.writerFile, 'utf8')
  expect(written).toContain('signature')
  expect(readFileSync(join(directory, 'provisioning.json'), 'utf8')).not.toContain('signature')
  const posts = request.mock.calls.filter(call => call[1] === 'POST' && !call[0].endsWith('/token')).length
  await run('renew')
  expect(tokenRequests).toBe(2)
  expect(request.mock.calls.filter(call => call[1] === 'POST' && !call[0].endsWith('/token'))).toHaveLength(posts)
  await expect(run('provision')).rejects.toThrow('already attempted')
})
it.each(['UID', 'permissions', 'namespace', 'ownership'])('refuses renewal when provisioned %s changes', async reason => {
  await run('provision')
  const role = developerRBAC(scope)[1]
  const live = current.get(collection(role) + '/' + scope.name)
  if (reason === 'UID') {
    live.metadata.uid = 'replacement'
  }
  if (reason === 'permissions') {
    live.rules.push({ apiGroups: ['*'], resources: ['*'], verbs: ['*'] })
  }
  if (reason === 'namespace') {
    live.metadata.namespace = 'other'
  }
  if (reason === 'ownership') {
    live.metadata.annotations['dashboard.ironcore.dev/lifecycle-test'] = 'other-run'
  }
  await expect(run('renew')).rejects.toThrow()
  expect(tokenRequests).toBe(1)
})
it('rejects existing ServiceAccounts rather than adopting their name', async () => {
  const object = developerRBAC(scope)[0]
  current.set(collection(object) + '/' + scope.name, object)
  await expect(run('provision')).rejects.toThrow('cannot be adopted')
  expect(request.mock.calls.some(call => call[1] === 'POST')).toBe(false)
})
it('records a partial uncertain provisioning attempt and blocks repeat provisioning', async () => {
  const original = request.getMockImplementation()
  request.mockImplementation(async (...args) => {
    if (args[1] === 'POST' && args[2]?.kind === 'RoleBinding') {
      throw new Error('Connection lost')
    }
    return original(...args)
  })
  await expect(run('provision')).rejects.toThrow('Connection lost')
  const record = JSON.parse(readFileSync(join(directory, 'provisioning.json'), 'utf8'))
  expect(record.receipts.map(r => r.kind)).toEqual(['ServiceAccount', 'Role'])
  expect(record.pending.kind).toBe('RoleBinding')
  await expect(run('provision')).rejects.toThrow('already attempted')
  await expect(run('renew')).rejects.toThrow()
})
it.each(['server', 'clusterUID', 'namespaceUID'])('fails closed before provisioning when %s differs', async field => {
  scope[field] = field === 'server' ? 'https://external.invalid' : 'wrong'
  await expect(run('provision')).rejects.toThrow()
  expect(request.mock.calls.some(call => call[1] === 'POST')).toBe(false)
})
it('grants only named CRUD/patch and catalog GETs, with no secret, status or finalizer access', () => {
  const objects = developerRBAC(scope)
  const writes = objects[1].rules
  expect(writes.filter(rule => rule.verbs.includes('patch')).every(rule => rule.resourceNames.length === 1)).toBe(true)
  for (const role of [objects[1], objects[3]]) {
    expect(role.rules.some(rule => rule.resources.some(resource => resource.includes('/') || resource === 'secrets' || resource === '*'))).toBe(false)
    expect(role.rules.some(rule => rule.verbs.includes('update') || rule.verbs.includes('*'))).toBe(false)
  }
})
