// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { dump } from 'js-yaml'
import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import {
  createMachineLifecycle,
  machineProposal,
  provenanceKey,
} from '../lib/ironcore/machineLifecycle.js'
import { createResourceLifecycle } from '../lib/ironcore/resourceLifecycle.js'
import express from 'express'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { createServer } from 'node:http'
import { createLocalBoundary } from '../lib/ironcore/local.js'

let directory, service, machines, nics, volumes, writer, reader, current, gate, lifecycle, httpServer
const server = 'https://127.0.0.1:52682'
const machineName = 'dashboard-dev-e2e-unit-1'
const descriptors = [['NetworkInterface', 'networking.ironcore.dev', '-nic'], ['Volume', 'storage.ironcore.dev', '-volume']]
const error = statusCode => Object.assign(new Error('rejected'), { statusCode })
function resource (kind, group, suffix) {
  const spec = kind === 'Volume' ? { volumeClassRef: { name: 'class' }, volumePoolRef: { name: 'pool' }, resources: { storage: '1Gi' } } : { networkRef: { name: 'network' }, ipFamilies: ['IPv4'], ips: [{ value: '192.0.2.10' }] }
  return { apiVersion: group + '/v1alpha1', kind, metadata: { namespace: 'default', name: machineName + suffix }, spec }
}
function api () {
  return {
    get: vi.fn(async (namespace, name) => {
      const result = current.get(name)
      if (!result) {
        throw error(404)
      }
      return structuredClone(result)
    }),
    list: vi.fn(async () => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineList', items: [...current.values()].filter(value => value.kind === 'Machine') })),
    dryRunCreate: vi.fn(async () => ({})),
    createApproved: vi.fn(async (namespace, body) => {
      const value = { ...structuredClone(body), metadata: { ...body.metadata, uid: body.metadata.name + '-uid', resourceVersion: '1' }, status: { state: body.kind === 'Machine' ? 'Running' : 'Available' } }
      current.set(value.metadata.name, value)
      return value
    }),
    deleteApproved: vi.fn(async (namespace, name) => {
      current.delete(name)
    }),
    patchApprovedSpec: vi.fn(async (namespace, name, uid, version, changes, dryRun) => {
      const old = current.get(name)
      if (old.metadata.uid !== uid || old.metadata.resourceVersion !== version) {
        throw error(409)
      }
      const updated = { ...old, spec: { ...old.spec, ...changes }, metadata: { ...old.metadata, resourceVersion: String(Number(version) + 1) } }
      if (!dryRun) {
        current.set(name, updated)
      }
      return updated
    }),
  }
}
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'resource-lifecycle-unit-'))
  current = new Map()
  machines = api(); nics = api(); volumes = api()
  gate = { enabled: true, server, clusterUID: 'cluster', namespaceUID: 'namespace', testId: 'unit', recordFile: join(directory, 'run.json'), machine: { namespace: 'default', name: machineName }, development: { enabled: true, names: [machineName], networkNames: ['network'], volumeClassNames: ['class'], volumePoolNames: ['pool'] } }
  writer = {
    cluster: { server: new URL(server), insecureSkipTlsVerify: false },
    core: { namespaces: { get: vi.fn(async name => ({ apiVersion: 'v1', kind: 'Namespace', metadata: { name, uid: name === 'default' ? 'namespace' : 'cluster' } })) } },
    'authorization.k8s.io': { selfsubjectaccessreviews: { create: vi.fn(async body => ({ status: { allowed: body.spec.resourceAttributes.verb !== '*' && !body.spec.resourceAttributes.subresource } })) } },
    'compute.ironcore.dev': { machines, machineclasses: { get: vi.fn(async name => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name } })) }, machinepools: { get: vi.fn(async name => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name }, spec: { providerID: 'libvirt-provider://' + name }, status: { state: 'Ready', availableMachineClasses: [{ name: 't3-small' }] } })) } },
    'networking.ironcore.dev': { networkinterfaces: nics, networks: { get: vi.fn(async (namespace, name) => ({ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'Network', metadata: { name, namespace, uid: 'network-uid' } })) } },
    'storage.ironcore.dev': { volumes, volumeclasses: { get: vi.fn(async name => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeClass', metadata: { name, uid: 'class-uid' } })) }, volumepools: { get: vi.fn(async name => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumePool', metadata: { name, uid: 'pool-uid' }, status: { state: 'Available', availableVolumeClasses: [{ name: 'class' }] } })) } },
  }
  reader = { ...writer }
  lifecycle = createMachineLifecycle({ configuration: gate, reader, writer, server })
  service = createResourceLifecycle({ machineLifecycle: lifecycle, configuration: gate, reader })
  await lifecycle.create('default', dump(machineProposal('default', machineName)))
})
afterEach(async () => {
  if (httpServer) {
    await new Promise(resolve => httpServer.close(resolve))
  }
  httpServer = undefined
  rmSync(directory, { recursive: true, force: true })
})

it('authenticated HTTP Volume lifecycle exposes owned standalone list/detail and denies CSRF, queries and unknown kinds', async () => {
  const key = 'private-local-login-key-at-least-32-characters'
  const boundary = createLocalBoundary({ client: reader, lifecycle: gate, lifecycleClient: writer, sessionSecrets: ['test-session-secret-with-at-least-64-characters-abcdefghijklmnopqrstuvwxyz'], loginSecret: key, namespaces: ['default'], origins: ['http://127.0.0.1:8446'], server, host: '127.0.0.1' })
  const app = express()
  app.use('/auth', boundary.authRouter)
  app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
  app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
  httpServer = createServer(app)
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve))
  const send = (method, path, cookie = '') => request(httpServer)[method](path).set('Host', '127.0.0.1:8446').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie)
  const login = await send('post', '/auth/local/session').send({ key }).expect(200)
  const cookie = login.headers['set-cookie'][0].split(';')[0]
  const path = '/api/ironcore/targets/local/namespaces/default/resource-lifecycle/volumes'
  const body = resource(...descriptors[1])
  await send('post', path + '/create').send({ yaml: dump(body) }).expect(401)
  await send('post', path + '/create', cookie).set('Origin', 'https://attacker.invalid').send({ yaml: dump(body) }).expect(403)
  await send('post', path + '/create?force=true', cookie).send({ yaml: dump(body) }).expect(403)
  await send('post', path.replace('/volumes', '/secrets') + '/create', cookie).send({ yaml: dump(body) }).expect(403)
  await send('post', path.replace('/local/', '/dev/') + '/create', cookie).send({ yaml: dump(body) }).expect(403)
  await send('post', path + '/create', cookie).send({ yaml: dump(body) }).expect(200)
  const list = await send('get', '/api/ironcore/targets/local/namespaces/default/volumes', cookie).expect(200)
  expect(list.body.items.map(item => item.metadata.name)).toContain(body.metadata.name)
  const detail = await send('get', '/api/ironcore/targets/local/namespaces/default/volumes/' + body.metadata.name, cookie).expect(200)
  expect(detail.body.metadata.uid).toBe(body.metadata.name + '-uid')
  expect(volumes.createApproved).toHaveBeenCalledTimes(1)
})

it.each(descriptors)('creates, observes and UID-safely deletes a durable owned %s', async (kind, group, suffix) => {
  const body = resource(kind, group, suffix)
  const result = await service.create(kind, 'default', dump(body))
  expect(result.runtimeVerified).toBe(false)
  const { name, uid, resourceVersion } = result.resource.metadata
  expect(result.resource.metadata.annotations[provenanceKey]).toBe('unit')
  lifecycle = createMachineLifecycle({ configuration: gate, reader, writer, server })
  const restarted = createResourceLifecycle({ machineLifecycle: lifecycle, configuration: gate, reader })
  expect(await restarted.observe(kind, 'default', name, uid)).toMatchObject({ phase: 'present' })
  expect(await restarted.remove(kind, 'default', name, { uid, resourceVersion })).toMatchObject({ phase: 'deletion-requested', runtimeCleanupVerified: false })
  expect(await restarted.observe(kind, 'default', name, uid)).toMatchObject({ phase: 'api-absent', runtimeCleanupVerified: false })
  const collection = kind === 'Volume' ? volumes : nics
  expect(collection.deleteApproved).toHaveBeenCalledExactlyOnceWith('default', name, uid, resourceVersion)
})
it.each(descriptors)('allows explicit fresh review after a known DELETE rejection for %s', async (kind, group, suffix) => {
  const { resource: live } = await service.create(kind, 'default', dump(resource(kind, group, suffix)))
  const collection = kind === 'Volume' ? volumes : nics
  collection.deleteApproved.mockRejectedValueOnce(error(409))
  await expect(service.remove(kind, 'default', live.metadata.name, live.metadata)).rejects.toMatchObject({ statusCode: 409 })
  expect(collection.deleteApproved).toHaveBeenCalledTimes(1)
  const observed = await service.observe(kind, 'default', live.metadata.name, live.metadata.uid)
  expect(observed.phase).toBe('present')
  await expect(service.remove(kind, 'default', live.metadata.name, observed.resource.metadata)).resolves.toMatchObject({ phase: 'deletion-requested' })
  expect(collection.deleteApproved).toHaveBeenCalledTimes(2)
})
it.each(descriptors)('never retries an uncertain DELETE for %s across restart', async (kind, group, suffix) => {
  const { resource: live } = await service.create(kind, 'default', dump(resource(kind, group, suffix)))
  const collection = kind === 'Volume' ? volumes : nics
  collection.deleteApproved.mockRejectedValueOnce(error(503))
  await expect(service.remove(kind, 'default', live.metadata.name, live.metadata)).rejects.toMatchObject({ statusCode: 503 })
  const restarted = createResourceLifecycle({ machineLifecycle: createMachineLifecycle({ configuration: gate, reader, writer, server }), configuration: gate, reader })
  await expect(restarted.remove(kind, 'default', live.metadata.name, live.metadata)).rejects.toMatchObject({ statusCode: 409 })
  expect(collection.deleteApproved).toHaveBeenCalledTimes(1)
})
it.each(descriptors)('attaches and independently detaches %s through Machine slots, retaining the resource and rootdisk', async (kind, group, suffix) => {
  const result = await service.create(kind, 'default', dump(resource(kind, group, suffix)))
  const identity = result.resource.metadata
  const machine = current.get(machineName)
  const request = { uid: identity.uid, resourceVersion: identity.resourceVersion, machine: { name: machineName, uid: machine.metadata.uid, resourceVersion: machine.metadata.resourceVersion }, slot: kind === 'Volume' ? 'data' : 'eth0', action: 'attach' }
  expect(await service.attachment(kind, 'default', identity.name, request)).toMatchObject({ accepted: true, runtimeVerified: false })
  await expect(service.remove(kind, 'default', identity.name, identity)).rejects.toMatchObject({ statusCode: 409 })
  const attached = current.get(machineName)
  request.machine.resourceVersion = attached.metadata.resourceVersion
  request.action = 'detach'
  expect(await service.attachment(kind, 'default', identity.name, request)).toMatchObject({ accepted: true, runtimeVerified: false })
  expect(current.has(identity.name)).toBe(true)
  expect(current.get(machineName).spec.volumes[0]).toEqual(machine.spec.volumes[0])
  expect((kind === 'Volume' ? volumes : nics).deleteApproved).not.toHaveBeenCalled()
})
it.each(descriptors)('edits only supported fields of %s with concurrency and admission dry-run', async (kind, group, suffix) => {
  const result = await service.create(kind, 'default', dump(resource(kind, group, suffix)))
  const proposed = structuredClone(result.resource)
  proposed.unknown = { retained: true }
  current.get(proposed.metadata.name).unknown = proposed.unknown
  if (kind === 'Volume') {
    proposed.spec.resources.storage = '2Gi'
  } else {
    proposed.spec.ips[0].value = '192.0.2.11'
  }
  expect(await service.edit(kind, 'default', proposed.metadata.name, dump(proposed))).toMatchObject({ accepted: false })
  expect(await service.edit(kind, 'default', proposed.metadata.name, dump(proposed), true)).toMatchObject({ accepted: true, runtimeVerified: false, resource: { unknown: { retained: true } } })
  await expect(service.edit(kind, 'default', proposed.metadata.name, dump(proposed), true)).rejects.toMatchObject({ statusCode: 409 })
})
it.each(descriptors)('refuses existing, spoofed, changed UID/provenance/version and claimed %s', async (kind, group, suffix) => {
  const body = resource(kind, group, suffix)
  current.set(body.metadata.name, { ...body, metadata: { ...body.metadata, uid: 'old', resourceVersion: '1', annotations: { [provenanceKey]: 'unit' } } })
  await expect(service.create(kind, 'default', dump(body))).rejects.toMatchObject({ statusCode: 409 })
  await expect(service.remove(kind, 'default', body.metadata.name, { uid: 'old', resourceVersion: '1' })).rejects.toMatchObject({ statusCode: 403 })
  current.delete(body.metadata.name)
  const { resource: created } = await service.create(kind, 'default', dump(body))
  const live = current.get(created.metadata.name)
  await expect(service.remove(kind, 'default', live.metadata.name, { uid: live.metadata.uid, resourceVersion: 'stale' })).rejects.toMatchObject({ statusCode: 409 })
  live.spec[kind === 'Volume' ? 'claimRef' : 'machineRef'] = { name: 'unrelated', uid: 'unrelated' }
  await expect(service.remove(kind, 'default', live.metadata.name, live.metadata)).rejects.toMatchObject({ statusCode: 409 })
  live.metadata.annotations[provenanceKey] = 'other'
  await expect(service.observe(kind, 'default', live.metadata.name, live.metadata.uid)).rejects.toMatchObject({ statusCode: 409 })
})
it.each(descriptors)('blocks unsupported edits and unavailable resource attachment for %s', async (kind, group, suffix) => {
  const { resource: created } = await service.create(kind, 'default', dump(resource(kind, group, suffix)))
  const changed = structuredClone(created)
  if (kind === 'Volume') {
    changed.spec.volumeClassRef.name = 'other'
  } else {
    changed.spec.networkRef.name = 'other'
  }
  await expect(service.edit(kind, 'default', changed.metadata.name, dump(changed), true)).rejects.toMatchObject({ statusCode: 400 })
  current.get(created.metadata.name).status.state = 'Pending'
  const machine = current.get(machineName)
  await expect(service.attachment(kind, 'default', created.metadata.name, { ...created.metadata, machine: { ...machine.metadata }, slot: 'data', action: 'attach' })).rejects.toMatchObject({ statusCode: 409 })
})
it('does not grant ownership or retry after uncertain resource CREATE across restart', async () => {
  volumes.createApproved.mockRejectedValue(error(503))
  const body = resource(...descriptors[1])
  await expect(service.create('Volume', 'default', dump(body))).rejects.toMatchObject({ statusCode: 503 })
  const restarted = createResourceLifecycle({ machineLifecycle: createMachineLifecycle({ configuration: gate, reader, writer, server }), configuration: gate, reader })
  await expect(restarted.create('Volume', 'default', dump(body))).rejects.toMatchObject({ statusCode: 409 })
  expect(volumes.createApproved).toHaveBeenCalledTimes(1)
})
it.each(['namespace', 'target', 'status-permission'])('blocks mutations when %s isolation changes', async scenario => {
  if (scenario === 'namespace') {
    writer.core.namespaces.get.mockResolvedValue({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'default', uid: 'other' } })
  }
  if (scenario === 'target') {
    writer.cluster = { server: new URL('https://remote.invalid'), insecureSkipTlsVerify: false }
  }
  if (scenario === 'status-permission') {
    writer['authorization.k8s.io'].selfsubjectaccessreviews.create.mockResolvedValue({ status: { allowed: true } })
  }
  await expect(service.create('Volume', 'default', dump(resource(...descriptors[1])))).rejects.toMatchObject({ statusCode: 403 })
  expect(volumes.createApproved).not.toHaveBeenCalled()
})
it('requires current owned Machine before child creation and never detaches rootdisk', async () => {
  current.get(machineName).metadata.deletionTimestamp = '2026-11-09T00:00:00Z'
  await expect(service.create('Volume', 'default', dump(resource(...descriptors[1])))).rejects.toMatchObject({ statusCode: 409 })
})
it('refuses unsupported kinds and default-off services before any client request', async () => {
  await expect(service.create('Secret', 'default', '{}')).rejects.toMatchObject({ statusCode: 403 })
  const off = createResourceLifecycle({ machineLifecycle: createMachineLifecycle({ reader, server }), reader })
  await expect(off.create('Volume', 'default', dump(resource(...descriptors[1])))).rejects.toMatchObject({ statusCode: 403 })
})
