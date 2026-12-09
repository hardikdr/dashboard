// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import { createServer } from 'node:http'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import {
  createLocalBoundary,
} from '../lib/ironcore/local.js'
import createJose from '../lib/security/jose.js'
import {
  vi,
  beforeEach,
  afterEach,
  it,
  expect,
} from 'vitest'

vi.unmock('p-limit')

// Generic dev target fixture — no landscape-specific values.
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

const version = 'compute.ironcore.dev/v1alpha1'
const pool = (name = 'dev-pool', zone = testDevTarget.zone) => ({ apiVersion: version, kind: 'MachinePool', metadata: { name, labels: { 'topology.ironcore.dev/zone': zone } } })
const machine = (poolName = 'dev-pool') => ({ apiVersion: version, kind: 'Machine', metadata: { name: 'real', namespace: testDevTarget.namespace, uid: 'uid', managedFields: [{ manager: 'actual' }] }, spec: { machinePoolRef: { name: poolName } }, unknown: { retained: true } })
const list = (kind, items, metadata = {}) => ({ apiVersion: version, kind: kind + 'List', metadata, items })
const path = `/api/ironcore/targets/dev/namespaces/${testDevTarget.namespace}/machines`
const key = 'a-generated-local-login-key-with-32-characters'
let server, client, resource, pools, review, getClient, cookie, boundary
const send = (method, url) => request(server)[method](url).set('Host', '127.0.0.1:8446').set('X-Requested-With', 'XMLHttpRequest')
beforeEach(async () => {
  resource = { list: vi.fn().mockResolvedValue(list('Machine', [machine()])), get: vi.fn().mockResolvedValue(machine()) }
  pools = { list: vi.fn().mockResolvedValue(list('MachinePool', [pool()])), get: vi.fn().mockResolvedValue(pool()) }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { cluster: { server: new URL(testDevTarget.server), insecureSkipTlsVerify: false }, 'compute.ironcore.dev': { machines: resource, machinepools: pools }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  getClient = vi.fn().mockResolvedValue(client)
  boundary = createLocalBoundary({ getClient, target: { id: 'dev', title: testDevTarget.title, context: testDevTarget.context, zone: testDevTarget.zone, enabled: true }, devTargetConfig: testDevTarget, identity: 'gardener.cloud:viewer:test@example.com', namespaces: [testDevTarget.namespace], server: testDevTarget.server, host: '127.0.0.1', origins: ['http://127.0.0.1:8446'], loginSecret: key, sessionSecrets: ['test-session-secret-with-at-least-64-characters-abcdefghijklmopqrstuvwxyz'] })
  const app = express()
  app.use('/auth', boundary.authRouter)
  app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
  app.use((req, res) => res.sendStatus(404))
  app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
  server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  cookie = (await send('post', '/auth/local/session').send({ key }).expect(200)).headers['set-cookie'][0].split(';')[0]
})
afterEach(() => new Promise(resolve => server.close(resolve)))

it('keeps target, context, zone and namespace separate and binds session to viewer/target', async () => {
  const result = await send('get', '/api/ironcore/target').set('Cookie', cookie).expect(200)
  expect(result.body).toMatchObject({ id: 'dev', zone: testDevTarget.zone, context: testDevTarget.context, namespaces: [testDevTarget.namespace], readOnly: true })
  expect(JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString())).toMatchObject({ target: 'dev', sub: 'gardener.cloud:viewer:test@example.com' })
  expect(getClient).not.toHaveBeenCalled()
})
it('lists only verified pools using scoped queries and fresh authorization', async () => {
  pools.list.mockResolvedValue(list('MachinePool', [pool(), pool('other-pool', 'other-zone'), pool('cn-dev-zone-special', '')]))
  const result = await send('get', path).set('Cookie', cookie).expect(200)
  expect(result.body).toEqual({ apiVersion: version, kind: 'MachineList', items: [machine()] })
  expect(resource.list).toHaveBeenCalledExactlyOnceWith(testDevTarget.namespace, { fieldSelector: 'spec.machinePoolRef.name=dev-pool', limit: 200 })
  expect(pools.get).toHaveBeenCalledWith('dev-pool')
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toEqual([
    { group: 'compute.ironcore.dev', resource: 'machines', verb: 'list', namespace: testDevTarget.namespace },
    { group: 'compute.ironcore.dev', resource: 'machinepools', verb: 'list' },
    { group: 'compute.ironcore.dev', resource: 'machinepools', verb: 'get', name: 'dev-pool' },
  ])
})
it('preserves whole Machine GET/YAML and reuses the verified pool in details', async () => {
  const result = await send('get', path + '/real').set('Cookie', cookie).expect(200)
  expect(result.body).toEqual(machine())
  const details = await send('get', path + '/real/details').set('Cookie', cookie).expect(200)
  expect(details.body.machine).toEqual(machine())
  expect(details.body.relatedResources.machinePools).toEqual([pool()])
  expect(pools.get).toHaveBeenCalledTimes(2)
})
it.each(['other-zone', '', null])('hides Machines assigned to a pool with zone %s', async zone => {
  pools.get.mockResolvedValue(pool('dev-pool', zone))
  await send('get', path + '/real').set('Cookie', cookie).expect(404)
  await send('get', path + '/real/details').set('Cookie', cookie).expect(404)
  expect(resource.get).toHaveBeenCalledTimes(2)
})
it('hides unassigned or missing-pool Machines', async () => {
  resource.get.mockResolvedValue({ ...machine(), spec: {} })
  await send('get', path + '/real').set('Cookie', cookie).expect(404)
  resource.get.mockResolvedValue(machine())
  pools.get.mockRejectedValue({ statusCode: 404 })
  await send('get', path + '/real').set('Cookie', cookie).expect(404)
  expect(pools.get).toHaveBeenCalledTimes(1)
})
it('fails closed when discovery is truncated, selection is ignored or topology changes', async () => {
  pools.list.mockResolvedValue(list('MachinePool', [pool()], { continue: 'next' }))
  await send('get', path).set('Cookie', cookie).expect(503)
  pools.list.mockResolvedValue(list('MachinePool', [pool()]))
  resource.list.mockResolvedValue(list('Machine', [machine('other-pool')]))
  await send('get', path).set('Cookie', cookie).expect(503)
  resource.list.mockResolvedValue(list('Machine', [machine()], { continue: 'next' }))
  await send('get', path).set('Cookie', cookie).expect(503)
  resource.list.mockResolvedValue(list('Machine', [machine()]))
  pools.get.mockResolvedValue(pool('dev-pool', 'other-zone'))
  await send('get', path).set('Cookie', cookie).expect(404)
  expect(resource.list).toHaveBeenCalledTimes(3)
})
it('rejects different namespace/name/API identities', async () => {
  for (const wrong of [{ ...machine(), apiVersion: 'compute.ironcore.dev/v9' }, { ...machine(), metadata: { name: 'real', namespace: 'other' } }, { ...machine(), metadata: { name: 'other', namespace: testDevTarget.namespace } }]) {
    resource.get.mockResolvedValue(wrong)
    await send('get', path + '/real').set('Cookie', cookie).expect(503)
  }
  expect(pools.get).not.toHaveBeenCalled()
})
it('rechecks authorization, sanitizes review errors and never reads after denial', async () => {
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', path).set('Cookie', cookie).expect(403)
  expect(resource.list).not.toHaveBeenCalled()
  review.mockRejectedValue(new Error('private-key-secret'))
  const result = await send('get', path).set('Cookie', cookie).expect(503)
  expect(JSON.stringify(result.body)).not.toContain('private-key-secret')
})
it('enforces authentication, host/origin, namespace, target, query and method before provider access', async () => {
  await send('get', path).expect(401)
  await send('get', path).set('Cookie', cookie).set('Host', 'evil.example').expect(403)
  await send('get', path).set('Cookie', cookie).set('Origin', 'https://evil.example').expect(403)
  for (const url of [path.replace(testDevTarget.namespace, 'default'), path + '?watch=true']) {
    await send('get', url).set('Cookie', cookie).expect(403)
  }
  for (const url of [path.replace('/dev/', '/local/'), path + '/real/exec', '/api/user/kubeconfig']) {
    await send('get', url).set('Cookie', cookie).expect(404)
  }
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, path).set('Cookie', cookie).expect(405)
  }
  expect(getClient).not.toHaveBeenCalled()
})

it('rejects a local session even when renamed as a Dev cookie and signed with the same key', async () => {
  const { sign } = createJose(['test-session-secret-with-at-least-64-characters-abcdefghijklmopqrstuvwxyz'])
  const token = await sign({ target: 'local' }, { subject: 'local-developer', audience: 'ironcore-local-dashboard', issuer: 'ironcore-local-dashboard', expiresIn: '1h', algorithm: 'HS256' })
  await send('get', path).set('Cookie', 'ironcore-dev-session=' + token).expect(401)
  expect(getClient).not.toHaveBeenCalled()
})

it('returns an empty result only after a complete authorized topology read', async () => {
  pools.list.mockResolvedValue(list('MachinePool', []))
  const result = await send('get', path).set('Cookie', cookie).expect(200)
  expect(result.body.items).toEqual([])
  expect(resource.list).not.toHaveBeenCalled()
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', path).set('Cookie', cookie).expect(403)
})

const nicPath = path.replace('/machines', '/networkinterfaces')
function referencedMachine (source = 'spec') {
  return { ...machine(), [source]: { ...machine()[source], networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'nic' } }] } }
}
function nic () {
  return { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { namespace: testDevTarget.namespace, name: 'nic', managedFields: [{ manager: 'actual' }] }, spec: { machineRef: { name: 'real', uid: 'uid' }, networkRef: { name: 'network' } }, status: { state: 'Available', ips: ['10.0.0.1'] }, unknown: { preserved: true } }
}
function prepareNic (source = 'spec') {
  resource.list.mockResolvedValue(list('Machine', [referencedMachine(source)]))
  resource.get.mockResolvedValue(referencedMachine(source))
  const get = vi.fn().mockResolvedValue(nic())
  client['networking.ironcore.dev'] = { networkinterfaces: { get } }
  return get
}
it.each(['spec', 'status'])('authorizes direct NIC reads from verified F Machine %s references and preserves the complete object', async source => {
  const get = prepareNic(source)
  const result = await send('get', nicPath + '/nic').set('Cookie', cookie).expect(200)
  expect(result.body).toEqual(nic())
  expect(get).toHaveBeenCalledExactlyOnceWith(testDevTarget.namespace, 'nic')
  expect(resource.get).toHaveBeenCalledExactlyOnceWith(testDevTarget.namespace, 'real')
  expect(pools.get).toHaveBeenCalledTimes(2)
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'networking.ironcore.dev', resource: 'networkinterfaces', verb: 'get', namespace: testDevTarget.namespace, name: 'nic' })
})
it('rejects unknown, unreferenced and out-of-zone NICs before any NIC read', async () => {
  const get = prepareNic()
  await send('get', nicPath + '/unknown').set('Cookie', cookie).expect(404)
  pools.get.mockResolvedValue(pool('dev-pool', 'other-zone'))
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(404)
  expect(get).not.toHaveBeenCalled()
})
it('fails closed on incomplete F discovery and ignored selectors for direct NIC URLs', async () => {
  const get = prepareNic()
  resource.list.mockResolvedValue(list('Machine', [referencedMachine()], { continue: 'more' }))
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(503)
  resource.list.mockResolvedValue(list('Machine', [{ ...referencedMachine(), spec: { ...referencedMachine().spec, machinePoolRef: { name: 'other-pool' } } }]))
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(503)
  expect(get).not.toHaveBeenCalled()
})
it('rejects stale claims, replacement Machines, removed references and topology changes', async () => {
  const get = prepareNic()
  for (const claim of [{ name: 'other', uid: 'uid' }, { name: 'real', uid: 'old' }]) {
    get.mockResolvedValue({ ...nic(), spec: { machineRef: claim } })
    await send('get', nicPath + '/nic').set('Cookie', cookie).expect(404)
  }
  get.mockResolvedValue(nic())
  resource.get.mockResolvedValue({ ...referencedMachine(), metadata: { ...machine().metadata, uid: 'new' } })
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(404)
  resource.get.mockResolvedValue(machine())
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(404)
  resource.get.mockResolvedValue(referencedMachine())
  pools.get.mockResolvedValueOnce(pool()).mockResolvedValueOnce(pool('dev-pool', 'other-zone'))
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(404)
  expect(get).toHaveBeenCalledTimes(5)
})
it('enforces NIC auth/session/namespace/target/method and rejects query/subresource requests', async () => {
  const get = prepareNic()
  await send('get', nicPath + '/nic').expect(401)
  for (const [url, code] of [[nicPath.replace(testDevTarget.namespace, 'other') + '/nic', 403], [nicPath.replace('/dev/', '/local/') + '/nic', 404], [nicPath + '/nic?watch=true', 403], [nicPath + '/nic/status', 404]]) {
    await send('get', url).set('Cookie', cookie).expect(code)
  }
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, nicPath + '/nic').set('Cookie', cookie).expect(405)
  }
  review.mockImplementation(body => Promise.resolve({ status: { allowed: body.spec.resourceAttributes.resource !== 'networkinterfaces' } }))
  await send('get', nicPath + '/nic').set('Cookie', cookie).expect(403)
  expect(get).not.toHaveBeenCalled()
})
it('keeps NIC missing/forbidden responses and sanitizes failures and wrong API identities', async () => {
  const get = prepareNic()
  for (const code of [403, 404, 503]) {
    get.mockRejectedValue({ statusCode: code, message: 'private credential' })
    const result = await send('get', nicPath + '/nic').set('Cookie', cookie).expect(code)
    expect(JSON.stringify(result.body)).not.toContain('private credential')
  }
  for (const wrong of [{ ...nic(), kind: 'Network' }, { ...nic(), apiVersion: 'networking.ironcore.dev/v9' }, { ...nic(), metadata: { namespace: 'other', name: 'nic' } }, { ...nic(), metadata: { namespace: testDevTarget.namespace, name: 'other' } }]) {
    get.mockResolvedValue(wrong)
    await send('get', nicPath + '/nic').set('Cookie', cookie).expect(503)
  }
})
function prepareNicList (items = [nic()]) {
  prepareNic()
  const listNics = vi.fn().mockResolvedValue({ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterfaceList', metadata: { resourceVersion: 'actual' }, items })
  client['networking.ironcore.dev'].networkinterfaces.list = listNics
  return listNics
}
it('lists only current F references with compatible claims using constant batch reads', async () => {
  const gNic = { ...nic(), metadata: { ...nic().metadata, name: 'g-nic' }, spec: { machineRef: { name: 'g-machine', uid: 'g-uid' } } }
  const readNics = prepareNicList([nic(), gNic])
  const result = await send('get', nicPath).set('Cookie', cookie).expect(200)
  expect(result.body).toEqual({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [nic()] })
  expect(readNics).toHaveBeenCalledExactlyOnceWith(testDevTarget.namespace, { limit: 200 })
  expect(resource.list).toHaveBeenCalledTimes(2)
  expect(pools.list).toHaveBeenCalledTimes(1)
  expect(pools.get).toHaveBeenCalledTimes(2)
  expect(resource.get).not.toHaveBeenCalled()
  expect(client['networking.ironcore.dev'].networkinterfaces.get).not.toHaveBeenCalled()
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'networking.ironcore.dev', resource: 'networkinterfaces', verb: 'list', namespace: testDevTarget.namespace })
})
it('filters changed references, replacement UIDs and conflicting claims after the NIC batch', async () => {
  prepareNicList()
  resource.list.mockResolvedValueOnce(list('Machine', [referencedMachine()])).mockResolvedValueOnce(list('Machine', [machine()]))
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body.items).toEqual([])
  resource.list.mockResolvedValueOnce(list('Machine', [referencedMachine()])).mockResolvedValueOnce(list('Machine', [{ ...referencedMachine(), metadata: { ...machine().metadata, uid: 'replacement' } }]))
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body.items).toEqual([])
  prepareNicList([{ ...nic(), spec: { machineRef: { name: 'real', uid: 'old' } } }])
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body.items).toEqual([])
})
it('reuses only candidate pool names and excludes Machines moved to a new pool', async () => {
  prepareNicList()
  resource.list.mockResolvedValueOnce(list('Machine', [referencedMachine()])).mockResolvedValueOnce(list('Machine', []))
  pools.list.mockResolvedValueOnce(list('MachinePool', [pool()])).mockResolvedValue(list('MachinePool', [pool(), pool('new-f')]))
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body.items).toEqual([])
  expect(pools.list).toHaveBeenCalledTimes(1)
  expect(resource.list.mock.calls).toEqual([
    [testDevTarget.namespace, { fieldSelector: 'spec.machinePoolRef.name=dev-pool', limit: 200 }],
    [testDevTarget.namespace, { fieldSelector: 'spec.machinePoolRef.name=dev-pool', limit: 200 }],
  ])
  expect(pools.get.mock.calls).toEqual([['dev-pool'], ['dev-pool']])
})
it.each(['machines', 'machinepools'])('fails closed when %s authorization is lost on the second pass', async denied => {
  const readNics = prepareNicList()
  let seenNic = false
  review.mockImplementation(body => {
    const resource = body.spec.resourceAttributes.resource
    if (resource === 'networkinterfaces') {
      seenNic = true
    }
    return Promise.resolve({ status: { allowed: !(seenNic && resource === denied) } })
  })
  await send('get', nicPath).set('Cookie', cookie).expect(403)
  expect(readNics).toHaveBeenCalledTimes(1)
  expect(pools.get).toHaveBeenCalledTimes(1)
  expect(resource.list).toHaveBeenCalledTimes(denied === 'machines' ? 1 : 2)
})
it('rejects second-pass truncation, selector violations and deleted or unavailable pools', async () => {
  prepareNicList()
  for (const wrong of [list('Machine', [referencedMachine()], { continue: 'more' }), list('Machine', [machine('other-pool')])]) {
    resource.list.mockResolvedValueOnce(list('Machine', [referencedMachine()])).mockResolvedValueOnce(wrong)
    await send('get', nicPath).set('Cookie', cookie).expect(503)
  }
  resource.list.mockResolvedValue(list('Machine', [referencedMachine()]))
  for (const statusCode of [404, 503]) {
    pools.get.mockResolvedValueOnce(pool()).mockRejectedValueOnce({ statusCode, message: 'private credential' })
    const response = await send('get', nicPath).set('Cookie', cookie).expect(statusCode)
    expect(JSON.stringify(response.body)).not.toContain('private credential')
  }
})
it('performs independent authorization and discovery for repeated requests and rotated clients', async () => {
  prepareNicList()
  await send('get', nicPath).set('Cookie', cookie).expect(200)
  const replacementReview = vi.fn().mockResolvedValue({ status: { allowed: false } })
  getClient.mockResolvedValue({ ...client, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: replacementReview } } })
  await send('get', nicPath).set('Cookie', cookie).expect(403)
  expect(replacementReview).toHaveBeenCalledTimes(1)
  expect(resource.list).toHaveBeenCalledTimes(2)
})
it('fails closed on truncated NIC collections, foreign identity, discovery failure and unavailable authorization', async () => {
  const readNics = prepareNicList()
  for (const wrong of [
    { apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', metadata: { continue: 'more' }, items: [nic()] },
    { apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [{ ...nic(), metadata: { name: 'nic', namespace: 'other' } }] },
    { apiVersion: 'wrong', kind: 'NetworkInterfaceList', items: [] },
    { apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [nic(), nic()] },
  ]) {
    readNics.mockResolvedValue(wrong)
    await send('get', nicPath).set('Cookie', cookie).expect(503)
  }
  readNics.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [nic()] })
  pools.get.mockResolvedValueOnce(pool()).mockResolvedValueOnce(pool('dev-pool', 'other-zone'))
  await send('get', nicPath).set('Cookie', cookie).expect(404)
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', nicPath).set('Cookie', cookie).expect(403)
  expect(readNics).toHaveBeenCalledTimes(5)
})
it('returns an authorized empty F reference list without reading the namespace NIC collection', async () => {
  const readNics = prepareNicList()
  resource.list.mockResolvedValue(list('Machine', [machine()]))
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body.items).toEqual([])
  expect(readNics).not.toHaveBeenCalled()
  review.mockImplementation(body => Promise.resolve({ status: { allowed: body.spec.resourceAttributes.resource !== 'networkinterfaces' } }))
  await send('get', nicPath).set('Cookie', cookie).expect(403)
})
it('enforces LIST session, namespace, target, query and read-only method boundaries', async () => {
  const readNics = prepareNicList()
  await send('get', nicPath).expect(401)
  for (const [url, status] of [[nicPath.replace(testDevTarget.namespace, 'other'), 403], [nicPath.replace('/dev/', '/local/'), 404], [nicPath + '?labelSelector=all', 403]]) {
    await send('get', url).set('Cookie', cookie).expect(status)
  }
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, nicPath).set('Cookie', cookie).expect(405)
  }
  expect(readNics).not.toHaveBeenCalled()
})
it('deduplicates many Machine references without per-NIC or per-Machine GETs', async () => {
  const nics = Array.from({ length: 100 }, (_, index) => ({ ...nic(), metadata: { ...nic().metadata, name: 'nic-' + index } }))
  const readNics = prepareNicList(nics)
  const source = { ...machine(), spec: { ...machine().spec, networkInterfaces: nics.flatMap(n => [{ networkInterfaceRef: { name: n.metadata.name } }, { networkInterfaceRef: { name: n.metadata.name } }]) } }
  resource.list.mockResolvedValue(list('Machine', [source]))
  const result = await send('get', nicPath).set('Cookie', cookie).expect(200)
  expect(result.body.items).toHaveLength(100)
  expect(readNics).toHaveBeenCalledTimes(1)
  expect(resource.list).toHaveBeenCalledTimes(2)
  expect(resource.get).not.toHaveBeenCalled()
  expect(client['networking.ironcore.dev'].networkinterfaces.get).not.toHaveBeenCalled()
})
it('overlaps independent pool queries but waits for every live post-LIST topology proof', async () => {
  pools.list.mockResolvedValue(list('MachinePool', [pool('dev-pool'), pool('dev-pool2')]))
  const releases = new Map()
  resource.list.mockImplementation((namespace, { fieldSelector }) => new Promise(resolve => releases.set(fieldSelector.split('=')[1], resolve)))
  pools.get.mockImplementation(name => Promise.resolve(pool(name)))
  const response = send('get', path).set('Cookie', cookie).then(value => value)
  await vi.waitFor(() => expect(releases.size).toBe(2))
  expect(pools.get).not.toHaveBeenCalled()
  releases.get('dev-pool2')(list('Machine', [{ ...machine('dev-pool2'), metadata: { ...machine().metadata, name: 'second', uid: 'second' } }]))
  await vi.waitFor(() => expect(pools.get).toHaveBeenCalledExactlyOnceWith('dev-pool2'))
  releases.get('dev-pool')(list('Machine', [machine()]))
  expect((await response).status).toBe(200)
  expect(pools.get).toHaveBeenCalledTimes(2)
})
it('returns no partial collection when a concurrent candidate fails its topology proof', async () => {
  pools.list.mockResolvedValue(list('MachinePool', [pool('dev-pool'), pool('dev-pool2')]))
  resource.list.mockImplementation((namespace, { fieldSelector }) => Promise.resolve(list('Machine', [
    { ...machine(fieldSelector.split('=')[1]), metadata: { ...machine().metadata, name: fieldSelector.split('=')[1] } },
  ])))
  pools.get.mockImplementation(name => Promise.resolve(pool(name, name === 'dev-pool' ? testDevTarget.zone : 'other-zone')))
  const response = await send('get', path).set('Cookie', cookie).expect(404)
  expect(response.body).not.toHaveProperty('items')
})

const networkPath = path.replace('/machines', '/networks')
const network = () => ({ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'Network', metadata: { name: 'network', namespace: testDevTarget.namespace, uid: 'network-uid', managedFields: [{ manager: 'actual' }] }, spec: { providerID: 'actual-provider' }, status: { state: 'FutureState' }, unknown: { retained: true } })
function prepareNetwork () {
  const candidate = { ...nic(), metadata: { ...nic().metadata, uid: 'nic-uid' } }
  prepareNicList([candidate])
  client['networking.ironcore.dev'].networkinterfaces.get.mockResolvedValue(candidate)
  const get = vi.fn().mockResolvedValue(network())
  client['networking.ironcore.dev'].networks = { get, list: vi.fn() }
  return get
}
it('returns complete Network only through a freshly verified F Machine/NIC relationship and exact GET review', async () => {
  const get = prepareNetwork()
  const result = await send('get', networkPath + '/network').set('Cookie', cookie).expect(200)
  expect(result.body).toEqual(network())
  expect(get).toHaveBeenCalledExactlyOnceWith(testDevTarget.namespace, 'network')
  expect(client['networking.ironcore.dev'].networks.list).not.toHaveBeenCalled()
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'networking.ironcore.dev', resource: 'networks', verb: 'get', namespace: testDevTarget.namespace, name: 'network' })
  expect(resource.get).toHaveBeenCalledWith(testDevTarget.namespace, 'real')
})
it('rejects unrelated Networks, G-zone pools, unproven NIC identities and conflicting claims before Network GET', async () => {
  const get = prepareNetwork()
  await send('get', networkPath + '/unrelated').set('Cookie', cookie).expect(404)
  pools.get.mockResolvedValueOnce(pool('dev-pool', 'other-zone'))
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(404)
  client['networking.ironcore.dev'].networkinterfaces.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [nic()] })
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(404)
  client['networking.ironcore.dev'].networkinterfaces.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [{ ...nic(), metadata: { ...nic().metadata, uid: 'nic-uid' }, spec: { ...nic().spec, machineRef: { name: 'real', uid: 'old' } } }] })
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(404)
  expect(get).not.toHaveBeenCalled()
})
it.each(['networks', 'networkinterfaces', 'machines', 'machinepools'])('fails closed on %s permission loss', async denied => {
  const get = prepareNetwork()
  review.mockImplementation(body => Promise.resolve({ status: { allowed: body.spec.resourceAttributes.resource !== denied } }))
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(403)
  expect(get).not.toHaveBeenCalled()
})
it.each(['uid', 'reference', 'claim', 'machineUid', 'topology', 'permission'])('rejects relationship %s changes after Network GET', async change => {
  const get = prepareNetwork()
  get.mockImplementation(async () => {
    const nics = client['networking.ironcore.dev'].networkinterfaces
    if (change === 'uid') {
      nics.get.mockResolvedValue({ ...nic(), metadata: { ...nic().metadata, uid: 'replaced' } })
    }
    if (change === 'reference') {
      nics.get.mockResolvedValue({ ...nic(), metadata: { ...nic().metadata, uid: 'nic-uid' }, spec: { ...nic().spec, networkRef: { name: 'other' } } })
    }
    if (change === 'claim') {
      nics.get.mockResolvedValue({ ...nic(), spec: { ...nic().spec, machineRef: { name: 'real', uid: 'other' } } })
    }
    if (change === 'machineUid') {
      resource.get.mockResolvedValue({ ...referencedMachine(), metadata: { ...machine().metadata, uid: 'replaced' } })
    }
    if (change === 'topology') {
      pools.get.mockResolvedValue(pool('dev-pool', 'other-zone'))
    }
    if (change === 'permission') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    return network()
  })
  const result = await send('get', networkPath + '/network').set('Cookie', cookie).expect(change === 'permission' ? 403 : 404)
  expect(result.body).not.toHaveProperty('spec')
})
it('enforces Network session, namespace, target, queries, read-only and no subresource routes', async () => {
  const get = prepareNetwork()
  await send('get', networkPath + '/network').expect(401)
  for (const [url, code] of [[networkPath + '/network/status', 404], [networkPath.replace(testDevTarget.namespace, 'other') + '/network', 403], [networkPath.replace('/dev/', '/local/') + '/network', 404], [networkPath + '/network?machine=real', 403]]) {
    await send('get', url).set('Cookie', cookie).expect(code)
  }
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, networkPath + '/network').set('Cookie', cookie).expect(405)
  }
  expect(get).not.toHaveBeenCalled()
})
it.each([403, 404, 500])('preserves upstream Network %s as a bounded error', async code => {
  const get = prepareNetwork()
  get.mockRejectedValue({ statusCode: code })
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(code === 500 ? 503 : code)
  expect(get).toHaveBeenCalledTimes(1)
})
it.each(['namespace', 'name', 'kind', 'version'])('rejects foreign Network %s', async field => {
  const get = prepareNetwork()
  const wrong = network()
  if (field === 'namespace' || field === 'name') {
    wrong.metadata[field] = 'other'
  } else if (field === 'kind') {
    wrong.kind = 'NetworkInterface'
  } else {
    wrong.apiVersion = 'other/v1'
  }
  get.mockResolvedValue(wrong)
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(503)
  expect(get).toHaveBeenCalledTimes(1)
})

it('lists deduplicated reachable Networks with exact reviews and fixed dependency batches', async () => {
  const get = prepareNetwork()
  const candidates = Array.from({ length: 100 }, (_, i) => ({ ...nic(), metadata: { ...nic().metadata, name: 'nic-' + i, uid: 'nic-' + i }, spec: { ...nic().spec, networkRef: { name: i % 2 ? 'second' : 'network' } } }))
  const source = { ...referencedMachine(), spec: { ...referencedMachine().spec, networkInterfaces: candidates.map(n => ({ networkInterfaceRef: { name: n.metadata.name } })) } }
  resource.list.mockResolvedValue(list('Machine', [source]))
  const nics = client['networking.ironcore.dev'].networkinterfaces
  nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: candidates })
  get.mockImplementation((namespace, name) => Promise.resolve({ ...network(), metadata: { ...network().metadata, name } }))
  const result = await send('get', networkPath).set('Cookie', cookie).expect(200)
  expect(result.body.kind).toBe('NetworkList')
  expect(result.body.items.map(n => n.metadata.name)).toEqual(['network', 'second'])
  expect(result.body.items[0]).toEqual(network())
  expect(get.mock.calls).toEqual([[testDevTarget.namespace, 'network'], [testDevTarget.namespace, 'second']])
  expect(client['networking.ironcore.dev'].networks.list).not.toHaveBeenCalled()
  expect(nics.list).toHaveBeenCalledTimes(2)
  expect(nics.get).not.toHaveBeenCalled()
  expect(resource.list).toHaveBeenCalledTimes(4)
  expect(resource.get).not.toHaveBeenCalled()
  expect(pools.list).toHaveBeenCalledTimes(2)
  expect(pools.get).toHaveBeenCalledTimes(4)
  expect(review.mock.calls.filter(([body]) => body.spec.resourceAttributes.resource === 'networks').map(([body]) => body.spec.resourceAttributes)).toEqual([
    { group: nic().apiVersion.split('/')[0], resource: 'networks', verb: 'get', namespace: testDevTarget.namespace, name: 'network' },
    { group: nic().apiVersion.split('/')[0], resource: 'networks', verb: 'get', namespace: testDevTarget.namespace, name: 'second' },
  ])
})
it.each(['uid', 'reference', 'claim', 'machineUid', 'topology', 'permission'])('fails Network collection explicitly after %s changes', async change => {
  const get = prepareNetwork()
  get.mockImplementation(async () => {
    const nics = client['networking.ironcore.dev'].networkinterfaces
    const candidate = { ...nic(), metadata: { ...nic().metadata, uid: 'nic-uid' } }
    if (change === 'uid') {
      candidate.metadata.uid = 'replaced'
    }
    if (change === 'reference') {
      candidate.spec.networkRef.name = 'other'
    }
    if (change === 'claim') {
      candidate.spec.machineRef.uid = 'other'
    }
    nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [candidate] })
    if (change === 'machineUid') {
      resource.list.mockResolvedValue(list('Machine', [{ ...referencedMachine(), metadata: { ...machine().metadata, uid: 'new' } }]))
    }
    if (change === 'topology') {
      pools.get.mockResolvedValue(pool('dev-pool', 'other-zone'))
    }
    if (change === 'permission') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    return network()
  })
  const codes = { permission: 403, topology: 404 }
  const response = await send('get', networkPath).set('Cookie', cookie).expect(codes[change] ?? 503)
  expect(response.body).not.toHaveProperty('items')
})
it.each([403, 404, 500])('returns no partial Network list for upstream %s', async code => {
  const get = prepareNetwork()
  get.mockRejectedValue({ statusCode: code, message: 'private credential' })
  const response = await send('get', networkPath).set('Cookie', cookie).expect(code === 500 ? 503 : code)
  expect(response.body).not.toHaveProperty('items')
  expect(JSON.stringify(response.body)).not.toContain('private credential')
})
it.each(['networks', 'networkinterfaces', 'machines', 'machinepools'])('enforces Network collection %s authorization', async denied => {
  const get = prepareNetwork()
  review.mockImplementation(body => Promise.resolve({ status: { allowed: body.spec.resourceAttributes.resource !== denied } }))
  await send('get', networkPath).set('Cookie', cookie).expect(403)
  expect(get).not.toHaveBeenCalled()
})
it('fails Network collection on invalid references, identity and incomplete dependency batches', async () => {
  const get = prepareNetwork()
  const nics = client['networking.ironcore.dev'].networkinterfaces
  const valid = { ...nic(), metadata: { ...nic().metadata, uid: 'nic-uid' } }
  for (const candidate of [{ ...valid, spec: { networkRef: { name: '../escape' } } }, nic()]) {
    nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [candidate] })
    await send('get', networkPath).set('Cookie', cookie).expect(503)
  }
  nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', metadata: { continue: 'more' }, items: [valid] })
  await send('get', networkPath).set('Cookie', cookie).expect(503)
  nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: Array.from({ length: 201 }, (_, i) => ({ ...valid, metadata: { ...valid.metadata, name: 'nic-' + i } })) })
  await send('get', networkPath).set('Cookie', cookie).expect(503)
  expect(get).not.toHaveBeenCalled()
  nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: [valid] })
  get.mockResolvedValue({ ...network(), kind: 'Machine' })
  await send('get', networkPath).set('Cookie', cookie).expect(503)
  get.mockImplementation(async () => {
    resource.list.mockResolvedValue(list('Machine', [referencedMachine()], { continue: 'more' }))
    return network()
  })
  await send('get', networkPath).set('Cookie', cookie).expect(503)
})
it('returns a complete empty list without Network reads and preserves list boundaries', async () => {
  const get = prepareNetwork()
  resource.list.mockResolvedValue(list('Machine', [machine()]))
  const response = await send('get', networkPath).set('Cookie', cookie).expect(200)
  expect(response.body.items).toEqual([])
  await send('get', networkPath).expect(401)
  for (const [url, code] of [[networkPath.replace('/dev/', '/local/'), 404], [networkPath.replace(testDevTarget.namespace, 'default'), 403], [networkPath + '?limit=1', 403]]) {
    await send('get', url).set('Cookie', cookie).expect(code)
  }
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, networkPath).set('Cookie', cookie).expect(405)
  }
  expect(get).not.toHaveBeenCalled()
})

it('resolves the full supported 200 Network references without per-NIC dependency reads', async () => {
  const get = prepareNetwork()
  const candidates = Array.from({ length: 200 }, (_, i) => ({ ...nic(), metadata: { name: 'nic-' + i, namespace: testDevTarget.namespace, uid: 'nic-' + i }, spec: { ...nic().spec, networkRef: { name: 'network-' + i } } }))
  const source = { ...referencedMachine(), spec: { ...referencedMachine().spec, networkInterfaces: candidates.map(n => ({ networkInterfaceRef: { name: n.metadata.name } })) } }
  resource.list.mockResolvedValue(list('Machine', [source]))
  const nics = client['networking.ironcore.dev'].networkinterfaces
  nics.list.mockResolvedValue({ apiVersion: nic().apiVersion, kind: 'NetworkInterfaceList', items: candidates })
  get.mockImplementation((namespace, name) => Promise.resolve({ ...network(), metadata: { ...network().metadata, name } }))
  const response = await send('get', networkPath).set('Cookie', cookie).expect(200)
  expect(response.body.items).toHaveLength(200)
  expect(get).toHaveBeenCalledTimes(200)
  expect(nics.list).toHaveBeenCalledTimes(2)
  expect(nics.get).not.toHaveBeenCalled()
  expect(resource.list).toHaveBeenCalledTimes(4)
  expect(resource.get).not.toHaveBeenCalled()
})

it('protects cluster-scoped MachineClass endpoints before acquiring the viewer', async () => {
  const classesPath = '/api/ironcore/targets/dev/machineclasses'
  await send('get', classesPath).expect(401)
  await send('get', classesPath).set('Cookie', cookie).set('Host', 'evil.example').expect(403)
  await send('get', classesPath.replace('/dev/', '/local/')).set('Cookie', cookie).expect(404)
  await send('get', classesPath + '?namespace=other').set('Cookie', cookie).expect(403)
  await send('get', classesPath.replace('/machineclasses', '/namespaces/other/machineclasses')).set('Cookie', cookie).expect(404)
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, classesPath).set('Cookie', cookie).expect(405)
  }
  expect(getClient).not.toHaveBeenCalled()
  resource.list.mockResolvedValue(list('Machine', [{ ...machine(), spec: { ...machine().spec, machineClassRef: { name: 'shared' } } }]))
  client['compute.ironcore.dev'].machineclasses = { get: vi.fn().mockResolvedValue({ apiVersion: version, kind: 'MachineClass', metadata: { name: 'shared' }, capabilities: { cpu: 2, memory: '2Gi' } }) }
  await send('get', classesPath).set('Cookie', cookie).expect(200)
  await send('get', classesPath + '/shared').set('Cookie', cookie).expect(200)
  await send('get', classesPath + '/unreferenced').set('Cookie', cookie).expect(404)
})

it('enforces cluster-scoped MachinePool HTTP routes, session, target and read-only access', async () => {
  const poolPath = '/api/ironcore/targets/dev/machinepools'
  expect((await send('get', poolPath).set('Cookie', cookie).expect(200)).body.items).toEqual([pool()])
  expect((await send('get', poolPath + '/dev-pool').set('Cookie', cookie).expect(200)).body).toEqual(pool())
  await send('get', poolPath).expect(401)
  await send('get', poolPath + `?namespace=${testDevTarget.namespace}`).set('Cookie', cookie).expect(403)
  await send('get', poolPath + '/idle').set('Cookie', cookie).expect(404)
  await send('get', poolPath.replace('/dev/', '/local/')).set('Cookie', cookie).expect(404)
  await send('get', `/api/ironcore/targets/dev/namespaces/${testDevTarget.namespace}/machinepools/dev-pool`).set('Cookie', cookie).expect(404)
  await send('post', poolPath).set('Cookie', cookie).expect(405)
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', poolPath + '/dev-pool').set('Cookie', cookie).expect(403)
})
