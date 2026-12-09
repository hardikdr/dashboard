// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import { createServer } from 'node:http'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import { createLocalBoundary } from '../lib/ironcore/local.js'

const key = 'test-local-key-with-at-least-32-characters'
const path = '/api/ironcore/targets/local/namespaces/default/machines'
let resource, app, boundary, server, related, review
function send (method, url) {
  return request(server)[method](url).set('Host', '127.0.0.1:8446').set('X-Requested-With', 'XMLHttpRequest')
}
async function login () {
  const response = await send('post', '/auth/local/session').send({ key }).expect(200)
  return response.headers['set-cookie'][0].split(';')[0]
}
beforeEach(async () => {
  resource = { list: vi.fn().mockResolvedValue({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineList', items: [] }), get: vi.fn() }
  related = Object.fromEntries(['networkinterfaces', 'networks', 'machineclasses', 'machinepools', 'volumes', 'volumeclasses', 'volumepools'].map(name => [name, { list: vi.fn().mockResolvedValue({ items: [] }), get: vi.fn() }]))
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  boundary = createLocalBoundary({
    client: { 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } }, cluster: { server: new URL('https://127.0.0.1:52682'), insecureSkipTlsVerify: false }, 'compute.ironcore.dev': { machines: resource, machineclasses: related.machineclasses, machinepools: related.machinepools }, 'storage.ironcore.dev': { volumes: related.volumes, volumeclasses: related.volumeclasses, volumepools: related.volumepools }, 'networking.ironcore.dev': { networkinterfaces: related.networkinterfaces, networks: related.networks } },
    sessionSecrets: ['test-session-secret-with-at-least-64-characters-abcdefghijklmopqrstuvwxyz'],
    loginSecret: key,
    namespaces: ['default'],
    origins: ['http://127.0.0.1:8446'],
    server: 'https://127.0.0.1:52682',
    host: '127.0.0.1',
  })
  app = express()
  app.use('/auth', boundary.authRouter)
  app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
  app.use((req, res) => res.sendStatus(404))
  app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
  server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
})
afterEach(() => new Promise(resolve => server.close(resolve)))

it('rejects unauthenticated requests and wrong login keys without reading Kubernetes', async () => {
  await send('get', path).expect(401)
  await send('post', '/auth/local/session').send({ key: 'wrong' }).expect(401)
  expect(resource.list).not.toHaveBeenCalled()
})
it('uses an HttpOnly SameSite session with no Kubernetes identity material', async () => {
  const response = await send('post', '/auth/local/session').send({ key }).expect(200)
  const cookie = response.headers['set-cookie'][0]
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('SameSite=Strict')
  expect(cookie).not.toContain(key)
  const payload = JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString())
  expect(payload).toMatchObject({ target: 'local', sub: 'local-developer', aud: 'ironcore-local-dashboard' })
  expect(Object.keys(payload)).not.toContain('auth')
  expect(payload.exp - payload.iat).toBe(3600)
})
it('rejects cross-origin requests, hostile hosts, missing custom headers and forged cookies', async () => {
  const cookie = await login()
  await send('get', path).set('Cookie', cookie).set('Origin', 'https://attacker.example').expect(403)
  await send('get', path).set('Cookie', cookie).set('Host', 'attacker.example').expect(403)
  await request(server).get(path).set('Host', '127.0.0.1:8446').set('Cookie', cookie).expect(403)
  await send('get', path).set('Cookie', cookie + 'tampered').expect(401)
  expect(resource.list).not.toHaveBeenCalled()
})
it('preserves namespace/name and whole Machine objects with unknown fields', async () => {
  const cookie = await login()
  const machine = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'default', name: 'real-machine', managedFields: [{ manager: 'real' }] }, spec: { power: 'Off', unknown: { retained: true } }, status: { state: 'Running' } }
  resource.get.mockResolvedValue(machine)
  const result = await send('get', path + '/real-machine').set('Cookie', cookie).expect(200)
  expect(result.body).toEqual(machine)
  expect(resource.get).toHaveBeenCalledWith('default', 'real-machine')
  await send('get', path).set('Cookie', cookie).expect(200)
  expect(resource.list).toHaveBeenCalledWith('default')
  expect(boundary.measurements).toEqual({ get: 1, list: 1, succeeded: 2, failed: 0 })
})
it('rejects mutation/subresource/other-namespace/remote-target paths', async () => {
  const cookie = await login()
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, path + '/real-machine').set('Cookie', cookie).expect(405)
  }
  await send('get', path + '/real-machine/exec').set('Cookie', cookie).expect(404)
  await send('get', path.replace('default', 'other')).set('Cookie', cookie).expect(403)
  await send('get', path.replace('/local/', '/dev-zone/')).set('Cookie', cookie).expect(404)
  await send('get', '/api/user/kubeconfig').set('Cookie', cookie).expect(404)
  await send('get', path + '?watch=true').set('Cookie', cookie).expect(403)
  expect(resource.list).not.toHaveBeenCalled()
  expect(resource.get).not.toHaveBeenCalled()
})
it('returns real missing/forbidden and unavailable errors without fixture fallback', async () => {
  const cookie = await login()
  for (const statusCode of [403, 404]) {
    resource.get.mockRejectedValue(Object.assign(new Error('upstream'), { statusCode }))
    await send('get', path + '/missing').set('Cookie', cookie).expect(statusCode)
  }
  resource.list.mockRejectedValue(new Error('connection refused'))
  await send('get', path).set('Cookie', cookie).expect(503)
  expect(boundary.measurements.failed).toBe(3)
})
it('limits repeated failed login attempts', async () => {
  for (let i = 0; i < 5; i++) {
    await send('post', '/auth/local/session').send({ key: 'wrong' }).expect(401)
  }
  const result = await send('post', '/auth/local/session').send({ key }).expect(429)
  expect(result.body.message).toContain('Wait')
})

function realMachine () {
  return { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'default', name: 'real', uid: 'machine-uid' }, spec: { machineClassRef: { name: 'small' }, machinePoolRef: { name: 'pool' }, networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'desired' } }] }, status: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'actual' } }, { name: 'retiring', networkInterfaceRef: { name: 'old' } }] }, unknownField: { retained: true } }
}
it('protects the namespaced Volume endpoint, returns the actual empty collection and rejects unsupported reads and writes', async () => {
  const volumePath = path.replace('/machines', '/volumes')
  await send('get', volumePath).expect(401)
  const cookie = await login()
  const response = await send('get', volumePath).set('Cookie', cookie).expect(200)
  expect(response.body).toEqual({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeList', items: [] })
  expect(response.headers['cache-control']).toBe('no-store')
  await send('get', volumePath + '/missing').set('Cookie', cookie).expect(404)
  await send('get', volumePath.replace('/local/', '/dev/')).set('Cookie', cookie).expect(404)
  await send('get', volumePath.replace('/default/', '/other/')).set('Cookie', cookie).expect(403)
  await send('get', volumePath + '?watch=true').set('Cookie', cookie).expect(403)
  await send('get', volumePath + '/missing/status').set('Cookie', cookie).expect(404)
  await send('get', '/api/ironcore/targets/local/volumes').set('Cookie', cookie).expect(404)
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, volumePath + '/missing').set('Cookie', cookie).expect(405)
  }
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', volumePath).set('Cookie', cookie).expect(403)
})
function networkingObject (kind, name, namespace = 'default') {
  return { apiVersion: 'networking.ironcore.dev/v1alpha1', kind, metadata: { namespace, name }, spec: { networkRef: { name: 'blue' }, machineRef: { name: 'real', uid: 'machine-uid' } }, status: { state: 'Available', ips: ['10.0.0.10'] } }
}
it('enriches one detail in five scoped reads independent of attachment count, preserving whole objects', async () => {
  const cookie = await login()
  const machine = realMachine()
  for (let i = 0; i < 40; i++) {
    machine.spec.networkInterfaces.push({ name: 'slot-' + i, networkInterfaceRef: { name: 'nic-' + i } })
  }
  resource.get.mockResolvedValue(machine)
  const nic = networkingObject('NetworkInterface', 'actual')
  related.networkinterfaces.list.mockResolvedValue({ items: [nic, networkingObject('NetworkInterface', 'desired'), networkingObject('NetworkInterface', 'old'), networkingObject('NetworkInterface', 'unrelated'), networkingObject('NetworkInterface', 'actual', 'other'), networkingObject('Network', 'actual')] })
  const network = networkingObject('Network', 'blue')
  related.networks.list.mockResolvedValue({ items: [network, networkingObject('Network', 'unrelated'), networkingObject('Network', 'blue', 'other')] })
  related.machineclasses.get.mockResolvedValue({ kind: 'MachineClass', capabilities: { cpu: '2', memory: '2Gi' } })
  related.machinepools.get.mockResolvedValue({ kind: 'MachinePool', status: { state: 'Ready', capacity: { 'class/machine.small': '3' } } })
  const response = await send('get', path + '/real/details').set('Cookie', cookie).expect(200)
  expect(response.body.machine).toEqual(machine)
  expect(response.body.relatedResources.networkInterfaces).toEqual([nic, networkingObject('NetworkInterface', 'desired'), networkingObject('NetworkInterface', 'old')])
  expect(response.body.relatedResources.networks).toEqual([network])
  expect(related.networkinterfaces.list).toHaveBeenCalledExactlyOnceWith('default', { limit: 200 })
  expect(related.networks.list).toHaveBeenCalledExactlyOnceWith('default', { limit: 200 })
  expect(related.machineclasses.get).toHaveBeenCalledExactlyOnceWith('small')
  expect(related.machinepools.get).toHaveBeenCalledExactlyOnceWith('pool')
  expect(boundary.measurements).toEqual({ get: 3, list: 2, succeeded: 5, failed: 0 })
})
it('protects the enrichment route before all resource reads', async () => {
  const detail = path + '/real/details'
  await send('get', detail).expect(401)
  const cookie = await login()
  await send('get', detail.replace('default', 'other')).set('Cookie', cookie).expect(403)
  await send('get', detail.replace('/local/', '/dev-zone/')).set('Cookie', cookie).expect(404)
  await send('get', detail + '?watch=true').set('Cookie', cookie).expect(403)
  await send('get', detail + '/status').set('Cookie', cookie).expect(404)
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, detail).set('Cookie', cookie).expect(405)
  }
  for (const kind of ['networkinterfaces', 'networks']) {
    await send('get', '/api/ironcore/targets/local/' + kind).set('Cookie', cookie).expect(404)
    expect(related[kind].get).not.toHaveBeenCalled()
    expect(related[kind].list).not.toHaveBeenCalled()
  }
  expect(resource.get).not.toHaveBeenCalled()
})
it('keeps missing, forbidden and incomplete related reads neutral without leaking upstream details', async () => {
  const cookie = await login()
  resource.get.mockResolvedValue(realMachine())
  related.networkinterfaces.list.mockResolvedValue({ metadata: { continue: 'more' }, items: [networkingObject('NetworkInterface', 'actual')] })
  related.machineclasses.get.mockRejectedValue(Object.assign(new Error('credential must never escape'), { statusCode: 403 }))
  related.machinepools.get.mockRejectedValue(Object.assign(new Error('credential must never escape'), { statusCode: 404 }))
  const result = await send('get', path + '/real/details').set('Cookie', cookie).expect(200)
  expect(result.body.relatedResources.errors).toMatchObject({ networkInterfaces: { code: 503 }, machineClasses: { code: 403 }, machinePools: { code: 404 } })
  expect(result.body.relatedResources.networkInterfaces).toEqual([])
  expect(JSON.stringify(result.body)).not.toContain('credential')
  expect(related.networks.list).not.toHaveBeenCalled()
})
it('does not enrich missing Machines, and needs only one GET with no references', async () => {
  const cookie = await login()
  resource.get.mockRejectedValueOnce(Object.assign(new Error('missing'), { statusCode: 404 }))
  await send('get', path + '/missing/details').set('Cookie', cookie).expect(404)
  resource.get.mockResolvedValue({ metadata: { namespace: 'default', name: 'details' } })
  const raw = await send('get', path + '/details').set('Cookie', cookie).expect(200)
  expect(raw.body.machine).toBeUndefined() // A Machine named details is still a raw GET.
  const result = await send('get', path + '/details/details').set('Cookie', cookie).expect(200)
  expect(result.body.relatedResources).toEqual({ networkInterfaces: [], networks: [], machineClasses: [], machinePools: [], volumes: [], errors: {} })
  for (const value of Object.values(related)) {
    expect(value.list).not.toHaveBeenCalled()
    expect(value.get).not.toHaveBeenCalled()
  }
})
it('refuses related reads if the upstream Machine has a different namespace identity', async () => {
  const cookie = await login()
  resource.get.mockResolvedValue({ ...realMachine(), metadata: { namespace: 'other', name: 'real' } })
  await send('get', path + '/real/details').set('Cookie', cookie).expect(503)
  for (const value of Object.values(related)) {
    expect(value.list).not.toHaveBeenCalled()
    expect(value.get).not.toHaveBeenCalled()
  }
})
it('reads complete local NICs by namespace with authorization and without zone discovery', async () => {
  const cookie = await login()
  const nicPath = path.replace('/machines', '/networkinterfaces') + '/real-nic'
  const nic = { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { namespace: 'default', name: 'real-nic', managedFields: [{ manager: 'actual' }] }, status: { state: 'Available', ips: ['10.0.0.10'] }, unknown: { kept: true } }
  related.networkinterfaces.get.mockResolvedValue(nic)
  const result = await send('get', nicPath).set('Cookie', cookie).expect(200)
  expect(result.body).toEqual(nic)
  expect(related.networkinterfaces.get).toHaveBeenCalledExactlyOnceWith('default', 'real-nic')
  expect(resource.list).not.toHaveBeenCalled()
  expect(review.mock.calls[0][0].spec.resourceAttributes).toEqual({ group: 'networking.ironcore.dev', resource: 'networkinterfaces', verb: 'get', namespace: 'default', name: 'real-nic' })
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', nicPath).set('Cookie', cookie).expect(403)
  expect(related.networkinterfaces.get).toHaveBeenCalledTimes(1)
})
it('lists the configured local namespace with one authorized bounded NIC read', async () => {
  const cookie = await login()
  const nicPath = path.replace('/machines', '/networkinterfaces')
  const list = { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterfaceList', metadata: { resourceVersion: 'real' }, items: [{ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { namespace: 'default', name: 'nic' }, unknown: { kept: true } }] }
  related.networkinterfaces.list.mockResolvedValue(list)
  expect((await send('get', nicPath).set('Cookie', cookie).expect(200)).body).toEqual(list)
  expect(related.networkinterfaces.list).toHaveBeenCalledExactlyOnceWith('default', { limit: 200 })
  expect(resource.list).not.toHaveBeenCalled()
  related.networkinterfaces.list.mockResolvedValue({ ...list, metadata: { continue: 'more' } })
  await send('get', nicPath).set('Cookie', cookie).expect(503)
})

it('keeps Local Network GET independent of Dev topology with exact authorization and complete data', async () => {
  const cookie = await login()
  const networkPath = path.replace('/machines', '/networks')
  const network = { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'Network', metadata: { namespace: 'default', name: 'network', managedFields: [{ manager: 'actual' }] }, status: { state: 'Available' }, unknown: { retained: true } }
  related.networks.get.mockResolvedValue(network)
  expect((await send('get', networkPath + '/network').set('Cookie', cookie).expect(200)).body).toEqual(network)
  expect(related.networkinterfaces.list).not.toHaveBeenCalled()
  expect(related.machinepools.list).not.toHaveBeenCalled()
  expect(review.mock.calls[0][0].spec.resourceAttributes).toEqual({ group: 'networking.ironcore.dev', resource: 'networks', verb: 'get', namespace: 'default', name: 'network' })
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', networkPath + '/network').set('Cookie', cookie).expect(403)
  expect(related.networks.get).toHaveBeenCalledTimes(1)
})

it('resolves Local Networks from allowed namespace NICs without Dev topology or Network LIST', async () => {
  const cookie = await login()
  const networkPath = path.replace('/machines', '/networks')
  const nic = { ...networkingObject('NetworkInterface', 'nic'), metadata: { name: 'nic', namespace: 'default', uid: 'nic-uid' } }
  const network = networkingObject('Network', 'blue')
  related.networkinterfaces.list.mockResolvedValue({ apiVersion: nic.apiVersion, kind: 'NetworkInterfaceList', items: [nic] })
  related.networks.get.mockResolvedValue(network)
  expect((await send('get', networkPath).set('Cookie', cookie).expect(200)).body).toEqual({ apiVersion: nic.apiVersion, kind: 'NetworkList', items: [network] })
  expect(related.networks.get).toHaveBeenCalledExactlyOnceWith('default', 'blue')
  expect(related.networks.list).not.toHaveBeenCalled()
  expect(related.networkinterfaces.list).toHaveBeenCalledTimes(2)
  expect(resource.list).not.toHaveBeenCalled()
  expect(related.machinepools.list).not.toHaveBeenCalled()
  await send('get', networkPath.replace('default', 'dev-namespace')).set('Cookie', cookie).expect(403)
  await send('get', networkPath.replace('/local/', '/dev/')).set('Cookie', cookie).expect(404)
})

it('serves authorized Local cluster MachinePools without Dev topology restrictions', async () => {
  const pool = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: 'local-pool' }, status: { state: 'Ready', capacity: { 'class/small': '3' }, allocatable: { 'class/small': '2' } } }
  related.machinepools.list.mockResolvedValue({ apiVersion: pool.apiVersion, kind: 'MachinePoolList', items: [pool] })
  related.machinepools.get.mockResolvedValue(pool)
  const poolPath = '/api/ironcore/targets/local/machinepools'
  await send('get', poolPath).expect(401)
  const cookie = await login()
  expect((await send('get', poolPath).set('Cookie', cookie).expect(200)).body.items).toEqual([pool])
  expect((await send('get', poolPath + '/local-pool').set('Cookie', cookie).expect(200)).body).toEqual(pool)
  expect(resource.list).not.toHaveBeenCalled()
  await send('get', poolPath + '?namespace=default').set('Cookie', cookie).expect(403)
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', poolPath + '/local-pool').set('Cookie', cookie).expect(403)
})

it('protects cluster VolumeClasses with exact storage authorization, fixed target, no-store and read-only paths', async () => {
  const url = '/api/ironcore/targets/local/volumeclasses'
  await send('get', url).expect(401)
  const cookie = await login()
  const item = { apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeClass', metadata: { name: 'shared', uid: 'shared' }, capabilities: { storage: '1Ti' }, resizePolicy: 'ExpandOnly', unknown: { kept: true } }
  related.volumeclasses.list.mockResolvedValue({ apiVersion: item.apiVersion, kind: 'VolumeClassList', items: [item] })
  related.volumeclasses.get.mockResolvedValue(item)
  const response = await send('get', url).set('Cookie', cookie).expect(200)
  expect(response.headers['cache-control']).toBe('no-store')
  expect((await send('get', url + '/shared').set('Cookie', cookie).expect(200)).body).toEqual(item)
  await send('get', url.replace('/local/', '/dev/')).set('Cookie', cookie).expect(404)
  await send('get', url + '?watch=true').set('Cookie', cookie).expect(403)
  await send('get', url + '/shared/status').set('Cookie', cookie).expect(404)
  await send('get', path.replace('/machines', '/volumeclasses')).set('Cookie', cookie).expect(404)
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, url + '/shared').set('Cookie', cookie).expect(405)
  }
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'storage.ironcore.dev', resource: 'volumeclasses', verb: 'get', name: 'shared' })
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', url + '/shared').set('Cookie', cookie).expect(403)
})
it('protects cluster VolumePooles with exact storage authorization, fixed target, no-store and read-only paths', async () => {
  const url = '/api/ironcore/targets/local/volumepools'
  await send('get', url).expect(401)
  const cookie = await login()
  const item = { apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumePool', metadata: { name: 'shared', uid: 'shared' }, capabilities: { storage: '1Ti' }, resizePolicy: 'ExpandOnly', unknown: { kept: true } }
  related.volumepools.list.mockResolvedValue({ apiVersion: item.apiVersion, kind: 'VolumePoolList', items: [item] })
  related.volumepools.get.mockResolvedValue(item)
  const response = await send('get', url).set('Cookie', cookie).expect(200)
  expect(response.headers['cache-control']).toBe('no-store')
  expect((await send('get', url + '/shared').set('Cookie', cookie).expect(200)).body).toEqual(item)
  await send('get', url.replace('/local/', '/dev/')).set('Cookie', cookie).expect(404)
  await send('get', url + '?watch=true').set('Cookie', cookie).expect(403)
  await send('get', url + '/shared/status').set('Cookie', cookie).expect(404)
  await send('get', path.replace('/machines', '/volumepools')).set('Cookie', cookie).expect(404)
  for (const method of ['post', 'put', 'patch', 'delete']) {
    await send(method, url + '/shared').set('Cookie', cookie).expect(405)
  }
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'storage.ironcore.dev', resource: 'volumepools', verb: 'get', name: 'shared' })
  review.mockResolvedValue({ status: { allowed: false } })
  await send('get', url + '/shared').set('Cookie', cookie).expect(403)
})

it('includes only authorized actual Volume detail data and sanitizes denied resolution', async () => {
  const cookie = await login()
  const machine = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'default', name: 'real', uid: 'machine-uid' }, spec: { volumes: [{ name: 'root', volumeRef: { name: 'actual-disk' } }] } }
  const volume = { apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'Volume', metadata: { namespace: 'default', name: 'actual-disk', uid: 'volume-uid' }, spec: { claimRef: { name: 'real', uid: 'machine-uid' } } }
  resource.get.mockResolvedValue(machine)
  related.volumes.get.mockResolvedValue(volume)
  const result = await send('get', path + '/real/details').set('Cookie', cookie).expect(200)
  expect(result.body.relatedResources.volumes).toEqual([volume])
  expect(related.volumes.get).toHaveBeenCalledExactlyOnceWith('default', 'actual-disk')
  expect(resource.list).not.toHaveBeenCalled()
  expect(related.volumes.list).not.toHaveBeenCalled()
  review.mockImplementation(async body => ({ status: { allowed: body.spec.resourceAttributes.resource !== 'volumes' } }))
  related.volumes.get.mockClear()
  const denied = await send('get', path + '/real/details').set('Cookie', cookie).expect(200)
  expect(denied.body.relatedResources.volumes).toEqual([])
  expect(denied.body.relatedResources.errors.volumes).toEqual({ code: 403, message: 'Access denied' })
  expect(related.volumes.get).not.toHaveBeenCalled()
})
