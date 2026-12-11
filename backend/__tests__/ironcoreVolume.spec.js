// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import {
  readVolumes,
  readMachineVolumes,
} from '../lib/ironcore/volume.js'
vi.unmock('p-limit')
const version = 'compute.ironcore.dev/v1alpha1'
const machine = (name = 'm', reference = 'disk', uid = name) => ({ apiVersion: version, kind: 'Machine', metadata: { namespace: 'dev-namespace', name, uid }, spec: { machinePoolRef: { name: 'dev-pool' }, volumes: [{ name: 'boot', volumeRef: { name: reference } }] } })
const pool = () => ({ apiVersion: version, kind: 'MachinePool', metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'dev-zone' } } })
const volume = (name = 'disk') => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'Volume', metadata: { namespace: 'dev-namespace', name, uid: name, managedFields: [{ manager: 'api' }] }, spec: { volumeClassRef: { name: 'class' }, volumePoolRef: { name: 'pool' }, resources: { storage: '40Gi' } }, status: { state: 'Available', resources: { storage: '42949672960', 'example.dev/iops': '1k' } }, unknown: { retained: true } })
const ephemeralMachine = () => ({ ...machine(), spec: { machinePoolRef: { name: 'dev-pool' }, volumes: [{ name: 'root', ephemeral: { volumeTemplate: { spec: { resources: { storage: '50Gi' } } } } }] }, status: { volumes: [{ name: 'root', state: 'Attached', volumeRef: { name: 'root' } }] } })
const ephemeralVolume = () => ({ ...volume('m-root'), metadata: { ...volume('m-root').metadata, annotations: { 'common.ironcore.dev/ephemeral-managed-by': 'ephemeral-manager' }, ownerReferences: [{ apiVersion: version, kind: 'Machine', controller: true, name: 'm', uid: 'm' }] }, spec: { ...volume().spec, claimRef: { name: 'm', uid: 'm' } } })
const list = (kind, items, metadata = {}) => ({ apiVersion: version, kind: kind + 'List', items, metadata })
const scope = { namespace: 'dev-namespace', zone: 'dev-zone' }
let client, machines, pools, volumes, review, read
beforeEach(() => {
  machines = { list: vi.fn().mockResolvedValue(list('Machine', [machine()])), get: vi.fn() }
  pools = { list: vi.fn().mockResolvedValue(list('MachinePool', [pool()])), get: vi.fn().mockResolvedValue(pool()) }
  volumes = { get: vi.fn().mockImplementation(async (namespace, name) => volume(name)), list: vi.fn() }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { 'compute.ironcore.dev': { machines, machinepools: pools }, 'storage.ironcore.dev': { volumes }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  read = vi.fn((resource, method, operation) => operation())
})
it('deduplicates references, preserves whole objects and uses exact storage GET authorization without Volume LIST', async () => {
  machines.list.mockResolvedValue(list('Machine', [machine(), machine('second')]))
  expect(await readVolumes(client, scope, read)).toEqual({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeList', items: [volume()] })
  expect(volumes.get).toHaveBeenCalledExactlyOnceWith('dev-namespace', 'disk')
  expect(volumes.list).not.toHaveBeenCalled()
  expect(machines.list).toHaveBeenCalledTimes(2)
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'storage.ironcore.dev', resource: 'volumes', verb: 'get', namespace: 'dev-namespace', name: 'disk' })
})
it('supports direct GET using the same scoped relationship validation', async () => {
  expect(await readVolumes(client, { ...scope, name: 'disk' }, read)).toEqual(volume())
  await expect(readVolumes(client, { ...scope, name: 'unreferenced' }, read)).rejects.toMatchObject({ statusCode: 404 })
  expect(volumes.get).toHaveBeenCalledTimes(1)
})
it('does not synthesize embedded disks or templates and resolves status-only actual references', async () => {
  const m = machine()
  m.spec.volumes = [{ name: 'root', ephemeral: { volumeTemplate: { spec: { resources: { storage: '50Gi' } } } } }, { name: 'local', localDisk: { sizeLimit: '20Gi' } }, { name: 'empty', emptyDisk: { sizeLimit: '1Gi' } }]
  machines.list.mockResolvedValue(list('Machine', [m]))
  volumes.get.mockImplementation(async (namespace, name) => {
    if (name === 'm-root') {
      throw Object.assign(new Error('Not found'), { statusCode: 404 })
    }
    return volume(name)
  })
  expect((await readVolumes(client, scope, read)).items).toEqual([])
  expect(volumes.get).toHaveBeenCalledExactlyOnceWith('dev-namespace', 'm-root')
  m.status = { volumes: [{ name: 'retiring', state: 'Attached', volumeRef: { name: 'disk' } }] }
  expect((await readVolumes(client, scope, read)).items).toEqual([volume()])
})
it('resolves actual controller-owned ephemeral Volumes with canonical names despite a status slot-name reference', async () => {
  machines.list.mockResolvedValue(list('Machine', [ephemeralMachine()]))
  volumes.get.mockResolvedValue(ephemeralVolume())
  expect((await readVolumes(client, scope, read)).items).toEqual([ephemeralVolume()])
  expect(volumes.get).toHaveBeenCalledExactlyOnceWith('dev-namespace', 'm-root')
  expect(volumes.list).not.toHaveBeenCalled()
  expect(await readVolumes(client, { ...scope, name: 'm-root' }, read)).toEqual(ephemeralVolume())
  await expect(readVolumes(client, { ...scope, name: 'root' }, read)).rejects.toMatchObject({ statusCode: 404 })
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'storage.ironcore.dev', resource: 'volumes', verb: 'get', namespace: 'dev-namespace', name: 'm-root' })
})
it.each(['missing-owner', 'owner-name', 'owner-uid', 'owner-kind', 'owner-version', 'non-controller', 'missing-manager', 'other-manager', 'claim'])('does not trust canonical name alone when %s differs', async change => {
  machines.list.mockResolvedValue(list('Machine', [ephemeralMachine()]))
  const item = ephemeralVolume()
  if (change === 'missing-owner') {
    item.metadata.ownerReferences = []
  }
  if (change === 'owner-name') {
    item.metadata.ownerReferences[0].name = 'other'
  }
  if (change === 'owner-uid') {
    item.metadata.ownerReferences[0].uid = 'replacement'
  }
  if (change === 'owner-kind') {
    item.metadata.ownerReferences[0].kind = 'Other'
  }
  if (change === 'owner-version') {
    item.metadata.ownerReferences[0].apiVersion = 'compute.ironcore.dev/v9'
  }
  if (change === 'non-controller') {
    item.metadata.ownerReferences[0].controller = false
  }
  if (change === 'missing-manager') {
    item.metadata.annotations = {}
  }
  if (change === 'other-manager') {
    item.metadata.annotations['common.ironcore.dev/ephemeral-managed-by'] = 'other'
  }
  if (change === 'claim') {
    item.spec.claimRef.uid = 'other'
  }
  volumes.get.mockResolvedValue(item)
  expect((await readVolumes(client, scope, read)).items).toEqual([])
  await expect(readVolumes(client, { ...scope, name: 'm-root' }, read)).rejects.toMatchObject({ statusCode: 404 })
})
it.each(['removed', 'renamed', 'machine-uid', 'zone', 'permission'])('revalidates an ephemeral relationship after %s changes', async change => {
  machines.list.mockResolvedValue(list('Machine', [ephemeralMachine()]))
  volumes.get.mockImplementation(async () => {
    const next = ephemeralMachine()
    if (change === 'removed') {
      next.spec.volumes = []
    }
    if (change === 'renamed') {
      next.spec.volumes[0].name = 'new-root'
    }
    if (change === 'machine-uid') {
      next.metadata.uid = 'replacement'
    }
    if (change === 'zone') {
      pools.get.mockResolvedValue({ ...pool(), metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'other-zone' } } })
    }
    if (change === 'permission') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    machines.list.mockResolvedValue(list('Machine', [next]))
    return ephemeralVolume()
  })
  await expect(readVolumes(client, scope, read)).rejects.toHaveProperty('statusCode')
})
it('supports verified ephemeral objects in Local without a zone label, and rejects invalid generated identities', async () => {
  machines.list.mockResolvedValue(list('Machine', [ephemeralMachine()]))
  volumes.get.mockResolvedValue(ephemeralVolume())
  expect((await readVolumes(client, { namespace: 'dev-namespace' }, read)).items).toEqual([ephemeralVolume()])
  const invalid = ephemeralMachine()
  invalid.spec.volumes[0].name = '../escape'
  machines.list.mockResolvedValue(list('Machine', [invalid]))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('omits genuine missing references in collections and returns 404 for their direct URL', async () => {
  volumes.get.mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
  expect((await readVolumes(client, scope, read)).items).toEqual([])
  await expect(readVolumes(client, { ...scope, name: 'disk' }, read)).rejects.toMatchObject({ statusCode: 404 })
})
it.each([403, 503])('propagates failed Volume reads (%s) without partial results', async statusCode => {
  volumes.get.mockRejectedValue(Object.assign(new Error('Unavailable'), { statusCode }))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode })
})
it.each(['uid', 'reference', 'zone', 'permission'])('fails closed when %s changes during the read', async change => {
  volumes.get.mockImplementation(async () => {
    if (change === 'uid') {
      machines.list.mockResolvedValue(list('Machine', [machine('m', 'disk', 'replacement')]))
    }
    if (change === 'reference') {
      machines.list.mockResolvedValue(list('Machine', [machine('m', 'other')]))
    }
    if (change === 'zone') {
      pools.get.mockResolvedValue({ ...pool(), metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'other-zone' } } })
    }
    if (change === 'permission') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    return volume()
  })
  await expect(readVolumes(client, scope, read)).rejects.toHaveProperty('statusCode')
})
it.each(['other-name', 'replacement-uid'])('excludes mismatched Volume claims (%s)', async claim => {
  volumes.get.mockResolvedValue({ ...volume(), spec: { claimRef: { name: claim === 'other-name' ? 'other' : 'm', uid: claim === 'replacement-uid' ? 'other' : 'm' } } })
  expect((await readVolumes(client, scope, read)).items).toEqual([])
  await expect(readVolumes(client, { ...scope, name: 'disk' }, read)).rejects.toMatchObject({ statusCode: 404 })
})
it.each([{ kind: 'VolumeSnapshot' }, { apiVersion: 'storage.ironcore.dev/v9' }, { metadata: { namespace: 'other', name: 'disk', uid: 'disk' } }, { metadata: { namespace: 'dev-namespace', name: 'other', uid: 'disk' } }, { metadata: { namespace: 'dev-namespace', name: 'disk' } }])('rejects wrong or incomplete Volume identity %j', async patch => {
  volumes.get.mockResolvedValue({ ...volume(), ...patch })
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('rejects incomplete, oversized and invalid reference discovery', async () => {
  machines.list.mockResolvedValue(list('Machine', [machine()], { continue: 'next' }))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  machines.list.mockResolvedValue(list('Machine', Array.from({ length: 201 }, (_, i) => machine('m' + i))))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  machines.list.mockResolvedValue(list('Machine', [machine('m', '../invalid')]))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  expect(volumes.get).not.toHaveBeenCalled()
})
it.each(['machines', 'volumes'])('checks exact %s GET permission before resolving a Volume', async resource => {
  review.mockImplementation(async body => ({ status: { allowed: !(body.spec.resourceAttributes.resource === resource && body.spec.resourceAttributes.verb === 'get') } }))
  await expect(readVolumes(client, scope, read)).rejects.toMatchObject({ statusCode: 403 })
  expect(volumes.get).not.toHaveBeenCalled()
})
it('keeps Local access namespaced, bounded and referenced without a topology requirement', async () => {
  expect((await readVolumes(client, { namespace: 'dev-namespace' }, read)).items).toEqual([volume()])
  expect(pools.list).not.toHaveBeenCalled()
  machines.list.mockResolvedValue(list('Machine', []))
  expect((await readVolumes(client, { namespace: 'dev-namespace' }, read)).items).toEqual([])
  machines.list.mockResolvedValue(list('Machine', [machine()], { continue: 'next' }))
  await expect(readVolumes(client, { namespace: 'dev-namespace' }, read)).rejects.toMatchObject({ statusCode: 503 })
})

it.each([undefined, 'dev-zone'])('resolves detail Volumes without broad Machine discovery in scope %s', async zone => {
  machines.get.mockResolvedValue(ephemeralMachine())
  volumes.get.mockResolvedValue(ephemeralVolume())
  expect(await readMachineVolumes(client, { machine: ephemeralMachine(), zone }, read)).toEqual([ephemeralVolume()])
  expect(machines.list).not.toHaveBeenCalled()
  expect(volumes.list).not.toHaveBeenCalled()
  expect(volumes.get).toHaveBeenCalledExactlyOnceWith('dev-namespace', 'm-root')
})
it.each(['uid', 'namespace', 'reference', 'zone', 'permission'])('rejects detail resolution after %s changes', async change => {
  const fresh = ephemeralMachine()
  if (change === 'uid') {
    fresh.metadata.uid = 'replacement'
  }
  if (change === 'namespace') {
    fresh.metadata.namespace = 'other'
  }
  if (change === 'reference') {
    fresh.spec.volumes = []
  }
  if (change === 'zone') {
    pools.get.mockResolvedValue({ ...pool(), metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'other' } } })
  }
  if (change === 'permission') {
    review.mockResolvedValue({ status: { allowed: false } })
  }
  machines.get.mockResolvedValue(fresh)
  volumes.get.mockResolvedValue(ephemeralVolume())
  await expect(readMachineVolumes(client, { machine: ephemeralMachine(), zone: 'dev-zone' }, read)).rejects.toBeDefined()
  expect(volumes.list).not.toHaveBeenCalled()
})
it('does not query any Volume for detail embedded local disks', async () => {
  const value = machine()
  value.spec.volumes = [{ name: 'rootdisk', localDisk: { image: 'verified-image' } }]
  expect(await readMachineVolumes(client, { machine: value }, read)).toEqual([])
  expect(volumes.get).not.toHaveBeenCalled()
  expect(machines.list).not.toHaveBeenCalled()
})
