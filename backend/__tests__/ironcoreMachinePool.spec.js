// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { readMachinePools } from '../lib/ironcore/machinePool.js'
vi.unmock('p-limit')
const version = 'compute.ironcore.dev/v1alpha1'
const list = (kind, items, metadata = {}) => ({ apiVersion: version, kind: kind + 'List', items, metadata })
const pool = (name = 'dev-pool', zone = 'dev-zone') => ({ apiVersion: version, kind: 'MachinePool', metadata: { name, labels: { 'topology.ironcore.dev/zone': zone }, managedFields: [{ manager: 'api' }] }, status: { state: 'Ready', capacity: { 'machines.example.dev/small': '10' }, allocatable: { 'machines.example.dev/small': '8' }, availableMachineClasses: [{ name: 'unused' }] }, unknown: { preserved: true } })
const machine = (uid = 'uid', poolName = 'dev-pool') => ({ apiVersion: version, kind: 'Machine', metadata: { name: 'm', namespace: 'dev-namespace', uid }, spec: { machinePoolRef: { name: poolName } } })
const scope = { namespaces: ['dev-namespace'], zone: 'dev-zone' }
let client, machines, pools, review, read
beforeEach(() => {
  machines = { list: vi.fn().mockResolvedValue(list('Machine', [machine()])) }
  pools = { list: vi.fn().mockResolvedValue(list('MachinePool', [pool()])), get: vi.fn().mockImplementation(async name => pool(name)) }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { 'compute.ironcore.dev': { machines, machinepools: pools }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  read = vi.fn((resource, method, operation) => operation())
})
it('preserves whole cluster objects and ResourceLists, deduplicates references and rechecks', async () => {
  machines.list.mockResolvedValue(list('Machine', [machine(), { ...machine(), metadata: { name: 'second', namespace: 'dev-namespace', uid: 'second' } }]))
  expect(await readMachinePools(client, scope, read)).toEqual({ apiVersion: version, kind: 'MachinePoolList', items: [pool()] })
  expect(machines.list).toHaveBeenCalledTimes(2)
  expect(pools.get).toHaveBeenCalledTimes(3)
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'compute.ironcore.dev', resource: 'machinepools', verb: 'get', name: 'dev-pool' })
})
it.each(['other-pool', 'dev-zone-name-match', 'unlabelled', 'idle-f'])('hides direct %s and excludes idle/G/unlabelled candidates', async name => {
  pools.list.mockResolvedValue(list('MachinePool', [pool(), pool('other-pool', 'other-zone'), pool('dev-zone-name-match', ''), pool('unlabelled', ''), pool('idle-f')]))
  machines.list.mockImplementation(async (namespace, options) => list('Machine', options.fieldSelector.endsWith('=dev-pool') ? [machine()] : []))
  await expect(readMachinePools(client, { ...scope, name }, read)).rejects.toMatchObject({ statusCode: 404 })
  expect((await readMachinePools(client, scope, read)).items).toEqual([pool()])
})
it('uses all allowed namespaces without equating namespace and pool identity', async () => {
  machines.list.mockImplementation(async namespace => list('Machine', namespace === 'dev-namespace' ? [machine()] : []))
  expect(await readMachinePools(client, { ...scope, namespaces: ['empty', 'dev-namespace'], name: 'dev-pool' }, read)).toEqual(pool())
})
it.each(['uid', 'removed', 'topology', 'authorization'])('fails closed after %s changes during the final pool GET', async change => {
  let calls = 0
  pools.get.mockImplementation(async () => {
    if (++calls === 2) {
      if (change === 'uid') {
        machines.list.mockResolvedValue(list('Machine', [machine('replacement')]))
      }
      if (change === 'removed') {
        machines.list.mockResolvedValue(list('Machine', []))
      }
      if (change === 'topology') {
        pools.get.mockResolvedValue(pool('dev-pool', 'other-zone'))
      }
      if (change === 'authorization') {
        review.mockResolvedValue({ status: { allowed: false } })
      }
    }
    return pool()
  })
  await expect(readMachinePools(client, scope, read)).rejects.toHaveProperty('statusCode')
})
it.each(['machines', 'machinepools'])('requires %s authorization for list and direct GET', async denied => {
  review.mockImplementation(async body => ({ status: { allowed: body.spec.resourceAttributes.resource !== denied } }))
  await expect(readMachinePools(client, scope, read)).rejects.toMatchObject({ statusCode: 403 })
  await expect(readMachinePools(client, { ...scope, name: 'dev-pool' }, read)).rejects.toMatchObject({ statusCode: 403 })
})
it.each([403, 404])('preserves failed dependency status %s', async statusCode => {
  pools.get.mockRejectedValue({ statusCode })
  await expect(readMachinePools(client, scope, read)).rejects.toMatchObject({ statusCode })
})
it.each([{ kind: 'Machine' }, { apiVersion: 'compute.ironcore.dev/v9' }, { metadata: { name: 'wrong' } }, { metadata: { name: 'dev-pool', namespace: 'dev-namespace' } }])('rejects incorrect Local cluster identity %j', async patch => {
  pools.get.mockResolvedValue({ ...pool(), ...patch })
  await expect(readMachinePools(client, { name: 'dev-pool' }, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('keeps Local topology independent and rejects partial, duplicate or overflowing lists', async () => {
  const local = pool('local', '')
  pools.list.mockResolvedValue(list('MachinePool', [local]))
  expect(await readMachinePools(client, {}, read)).toEqual(list('MachinePool', [local]))
  expect(machines.list).not.toHaveBeenCalled()
  for (const invalid of [list('MachinePool', [local], { continue: 'next' }), list('MachinePool', [local, local]), list('MachinePool', Array.from({ length: 201 }, (_, i) => pool('p' + i)))]) {
    pools.list.mockResolvedValue(invalid)
    await expect(readMachinePools(client, {}, read)).rejects.toMatchObject({ statusCode: 503 })
  }
})
it('rejects incomplete Dev discovery and invalid Machine identities', async () => {
  pools.list.mockResolvedValue(list('MachinePool', [pool()], { continue: 'next' }))
  await expect(readMachinePools(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  pools.list.mockResolvedValue(list('MachinePool', [pool()]))
  machines.list.mockResolvedValue(list('Machine', [machine(undefined)]))
  machines.list.mockResolvedValue(list('Machine', [machine('')]))
  await expect(readMachinePools(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
