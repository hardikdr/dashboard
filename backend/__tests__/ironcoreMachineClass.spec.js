// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { readMachineClasses } from '../lib/ironcore/machineClass.js'
vi.unmock('p-limit')
const version = 'compute.ironcore.dev/v1alpha1'
const list = (kind, items, metadata = {}) => ({ apiVersion: version, kind: kind + 'List', items, metadata })
const machine = (name = 'm', className = 'shared', uid = name) => ({ apiVersion: version, kind: 'Machine', metadata: { name, namespace: 'dev-namespace', uid }, spec: { machinePoolRef: { name: 'dev-pool' }, machineClassRef: { name: className } } })
const pool = () => ({ apiVersion: version, kind: 'MachinePool', metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'dev-zone' } }, status: { availableMachineClasses: [{ name: 'unused' }] } })
const item = (name = 'shared') => ({ apiVersion: version, kind: 'MachineClass', metadata: { name, uid: name, managedFields: [{ manager: 'api' }] }, capabilities: { cpu: 2, memory: '2Gi', 'example.dev/gpu': 1 }, unknown: { preserved: true } })
const scope = { namespaces: ['dev-namespace'], zone: 'dev-zone' }
let client, machines, pools, classes, review, read
beforeEach(() => {
  machines = { list: vi.fn().mockResolvedValue(list('Machine', [machine()])), get: vi.fn() }
  pools = { list: vi.fn().mockResolvedValue(list('MachinePool', [pool()])), get: vi.fn().mockResolvedValue(pool()) }
  classes = { list: vi.fn().mockResolvedValue(list('MachineClass', [item()])), get: vi.fn().mockImplementation(async name => item(name)) }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { 'compute.ironcore.dev': { machines, machinepools: pools, machineclasses: classes }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  read = vi.fn((resource, method, operation) => operation())
})
it('deduplicates reachable shared classes, preserves whole objects and rechecks membership without class LIST', async () => {
  machines.list.mockResolvedValue(list('Machine', [machine(), machine('second')]))
  expect(await readMachineClasses(client, scope, read)).toEqual({ apiVersion: version, kind: 'MachineClassList', items: [item()] })
  expect(classes.get).toHaveBeenCalledExactlyOnceWith('shared')
  expect(classes.list).not.toHaveBeenCalled()
  expect(machines.list).toHaveBeenCalledTimes(2)
  expect(machines.get).not.toHaveBeenCalled()
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toContainEqual({ group: 'compute.ironcore.dev', resource: 'machineclasses', verb: 'get', name: 'shared' })
})
it('blocks direct unreferenced classes, including pool availability, before class GET', async () => {
  await expect(readMachineClasses(client, { ...scope, name: 'unused' }, read)).rejects.toMatchObject({ statusCode: 404 })
  expect(classes.get).not.toHaveBeenCalled()
})
it('serves direct cluster GET through the same relationship boundary', async () => {
  expect(await readMachineClasses(client, { ...scope, name: 'shared' }, read)).toEqual(item())
  expect(machines.list).toHaveBeenCalledTimes(2)
})
it.each(['reference', 'uid', 'pool', 'authorization'])('fails closed after %s changes during class GET', async change => {
  classes.get.mockImplementation(async () => {
    if (change === 'reference') {
      machines.list.mockResolvedValue(list('Machine', [machine('m', 'other')]))
    }
    if (change === 'uid') {
      machines.list.mockResolvedValue(list('Machine', [machine('m', 'shared', 'replacement')]))
    }
    if (change === 'pool') {
      pools.get.mockResolvedValue({ ...pool(), metadata: { name: 'dev-pool', labels: { 'topology.ironcore.dev/zone': 'other-zone' } } })
    }
    if (change === 'authorization') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    return item()
  })
  await expect(readMachineClasses(client, scope, read)).rejects.toHaveProperty('statusCode')
})
it.each([{ kind: 'Machine' }, { apiVersion: 'compute.ironcore.dev/v9' }, { metadata: { name: 'wrong' } }, { metadata: { name: 'shared', namespace: 'dev-namespace' } }])('rejects incorrect returned identity %j', async patch => {
  classes.get.mockResolvedValue({ ...item(), ...patch })
  await expect(readMachineClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('fails explicitly on incomplete discovery, invalid refs and failed class authorization', async () => {
  machines.list.mockResolvedValue(list('Machine', [machine()], { continue: 'next' }))
  await expect(readMachineClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  machines.list.mockResolvedValue(list('Machine', [machine('m', '../bad')]))
  await expect(readMachineClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  machines.list.mockResolvedValue(list('Machine', [machine()]))
  review.mockImplementation(async body => ({ status: { allowed: body.spec.resourceAttributes.resource !== 'machineclasses' } }))
  await expect(readMachineClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 403 })
  expect(classes.get).not.toHaveBeenCalled()
})
it('handles the cap and rejects overflow without returning partial data', async () => {
  machines.list.mockResolvedValue(list('Machine', Array.from({ length: 200 }, (_, i) => machine('m' + i, 'class' + i))))
  expect((await readMachineClasses(client, scope, read)).items).toHaveLength(200)
  machines.list.mockResolvedValue(list('Machine', Array.from({ length: 201 }, (_, i) => machine('m' + i, 'class' + i))))
  await expect(readMachineClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('preserves Local cluster scope and enforces complete class LIST and exact GET authorization', async () => {
  expect(await readMachineClasses(client, { namespaces: ['default'] }, read)).toEqual(list('MachineClass', [item()]))
  expect(machines.list).not.toHaveBeenCalled()
  expect(await readMachineClasses(client, { name: 'shared' }, read)).toEqual(item())
  classes.list.mockResolvedValue(list('MachineClass', [item()], { continue: 'next' }))
  await expect(readMachineClasses(client, {}, read)).rejects.toMatchObject({ statusCode: 503 })
})
