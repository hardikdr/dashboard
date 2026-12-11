// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  effectScope,
  nextTick,
  reactive,
} from 'vue'
import {
  createPinia,
  setActivePinia,
} from 'pinia'

import { useMachineFixtureStore } from '@/ironcore/showcase/store'
import { useMachineDetails } from '@/ironcore/showcase/machineDetails'
import { useNetworkDetails } from '@/ironcore/showcase/networkDetails'
import { useNetworkInterfaceDetails } from '@/ironcore/showcase/networkInterfaceDetails'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import {
  createShowcaseRoutes,
  machineItemTabs,
  createShowcaseBeforeGuards,
} from '@/ironcore/showcase/router'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({
  localApi: { listMachines: vi.fn(), getMachineDetails: vi.fn(), getNetworkInterface: vi.fn(), getNetwork: vi.fn(), getTarget: vi.fn() },
  machineError: cause => ({ code: cause.statusCode, message: cause.message }),
}))
vi.mock('@/ironcore/showcase/fixtures', () => ({
  createMachineList: () => {
    throw new Error('Fixtures must never run in live mode')
  },
  createMachineRelatedResources: () => {
    throw new Error('Fixtures must never run in live mode')
  },
}))
const item = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'default', name: 'real' }, spec: { power: 'Off' }, status: { state: 'Running' }, unknown: { retained: true } }
beforeEach(() => {
  setLocalTarget({ id: 'local', title: 'Local · IronCore-in-a-Box' })
  setActivePinia(createPinia())
})

it('uses the real LIST regardless of a fixture query and preserves Machine facts', async () => {
  localApi.listMachines.mockResolvedValue({ data: { apiVersion: item.apiVersion, items: [item] } })
  const store = useMachineFixtureStore()
  await store.load('default', 'error')
  expect(localApi.listMachines).toHaveBeenCalledWith('default')
  expect(store.items).toEqual([item])
})

it('registers sign-in as a route while keeping only Overview/YAML tabs', () => {
  expect(createShowcaseRoutes().some(route => route.name === 'LocalLogin')).toBe(true)
  expect(machineItemTabs({ params: {}, query: {} }).map(tab => tab.title)).toEqual(['Overview', 'YAML'])
})
it('redirects unauthenticated deep URLs to local sign-in', async () => {
  localApi.getTarget.mockRejectedValue({ statusCode: 401 })
  const [guard] = createShowcaseBeforeGuards()
  expect(await guard({ name: 'MachineItemYaml', fullPath: '/namespace/default/machines/real/yaml' })).toEqual({ name: 'LocalLogin', query: { redirect: '/namespace/default/machines/real/yaml' } })
  expect(await guard({ name: 'LocalLogin' })).toBeUndefined()
})
it('clears previous rows and reports unavailable LISTs', async () => {
  localApi.listMachines.mockRejectedValue(Object.assign(new Error('unavailable'), { statusCode: 503 }))
  const store = useMachineFixtureStore()
  store.items = [item]
  await store.load('default')
  expect(store.items).toEqual([])
  expect(store.errorCode).toBe(503)
})
it('loads one real scoped detail bundle whole without fixture enrichment', async () => {
  localApi.getMachineDetails.mockResolvedValue({ data: { machine: item, relatedResources: {} } })
  const scope = effectScope()
  const details = scope.run(() => useMachineDetails(reactive({ name: 'MachineItem', params: { namespace: 'default', name: 'real' }, query: { fixture: 'error' } })))
  await nextTick()
  expect(localApi.getMachineDetails).toHaveBeenCalledWith('default', 'real')
  expect(details.machine.value).toEqual(item)
  expect(details.relatedResources.value).toEqual({})
  scope.stop()
})
it('preserves a missing GET error without creating fixture details', async () => {
  localApi.getMachineDetails.mockRejectedValue(Object.assign(new Error('missing'), { statusCode: 404 }))
  const scope = effectScope()
  const details = scope.run(() => useMachineDetails(reactive({ name: 'MachineItem', params: { namespace: 'default', name: 'missing' }, query: {} })))
  await nextTick()
  expect(details.error.value.code).toBe(404)
  expect(details.machine.value).toBeNull()
  scope.stop()
})
it('discards a late GET after namespace navigation', async () => {
  let resolveFirst
  localApi.getMachineDetails.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve
  })).mockResolvedValue({ data: { machine: { ...item, metadata: { namespace: 'kube-public', name: 'real' } }, relatedResources: {} } })
  const scope = effectScope()
  const route = reactive({ name: 'MachineItem', params: { namespace: 'default', name: 'real' }, query: {} })
  const details = scope.run(() => useMachineDetails(route))
  route.params.namespace = 'kube-public'
  await nextTick()
  await nextTick()
  resolveFirst({ data: { machine: item, relatedResources: {} } })
  await nextTick()
  expect(details.machine.value.metadata.namespace).toBe('kube-public')
  scope.stop()
})

it('clears cached list rows and rejects a late LIST across a configured target change', async () => {
  let resolveFirst
  localApi.listMachines.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve
  }))
  const store = useMachineFixtureStore()
  const pending = store.load('default')
  store.items = [item]
  setLocalTarget({ id: 'dev', title: 'Dev · Remote Zone', zone: 'dev-zone' })
  expect(store.items).toEqual([])
  resolveFirst({ data: { items: [item] } })
  await pending
  expect(store.items).toEqual([])
})

it('clears loaded details and discards late data across targets with identical namespace/name', async () => {
  let resolveFirst
  localApi.getMachineDetails.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve
  }))
    .mockResolvedValue({ data: { machine: { ...item, unknown: { source: 'dev' } }, relatedResources: {} } })
  const scope = effectScope()
  const details = scope.run(() => useMachineDetails(reactive({ name: 'MachineItem', params: { namespace: 'default', name: 'real' }, query: {} })))
  setLocalTarget({ id: 'dev', title: 'Dev · Remote Zone', zone: 'dev-zone' })
  expect(details.machine.value).toBeNull()
  await nextTick()
  resolveFirst({ data: { machine: item, relatedResources: {} } })
  await nextTick()
  expect(details.machine.value.unknown).toEqual({ source: 'dev' })
  scope.stop()
})
it('loads live NICs without fixtures and clears old identities on navigation, target changes and failures', async () => {
  const nic = { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { namespace: 'default', name: 'nic' }, unknown: { kept: true } }
  localApi.getNetworkInterface.mockResolvedValueOnce({ data: nic })
  const route = reactive({ name: 'NetworkInterfaceItem', params: { namespace: 'default', name: 'nic' }, query: { fixture: 'error' } })
  const scope = effectScope()
  const detail = scope.run(() => useNetworkInterfaceDetails(route))
  await Promise.resolve()
  expect(detail.networkInterface.value).toEqual(nic)
  let resolveOld
  localApi.getNetworkInterface.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  route.params.name = 'old'
  expect(detail.networkInterface.value).toBeNull()
  localApi.getNetworkInterface.mockRejectedValueOnce({ statusCode: 404, response: { data: { message: 'Missing NIC' } } })
  route.params.namespace = 'dev-namespace'
  await Promise.resolve()
  resolveOld({ data: nic }); await Promise.resolve()
  expect(detail.networkInterface.value).toBeNull()
  expect(detail.error.value).toMatchObject({ code: 404, message: 'Missing NIC' })
  localApi.getNetworkInterface.mockResolvedValueOnce({ data: { ...nic, metadata: { namespace: 'dev-namespace', name: 'old' } } })
  setLocalTarget({ id: 'dev' })
  await Promise.resolve()
  expect(detail.networkInterface.value.metadata.namespace).toBe('dev-namespace')
  expect(localApi.getNetworkInterface).toHaveBeenLastCalledWith('dev-namespace', 'old')
  scope.stop()
})

it('suppresses departing Machine reads for a resource-kind transition and retains direct/YAML/namespace reads', async () => {
  localApi.getMachineDetails.mockResolvedValue({ data: { machine: item, relatedResources: {} } })
  localApi.getMachineDetails.mockClear()
  const route = reactive({ name: 'MachineItemYaml', params: { namespace: 'default', name: 'real' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useMachineDetails(route))
  await nextTick()
  expect(localApi.getMachineDetails).toHaveBeenCalledExactlyOnceWith('default', 'real')
  // Vue Router replaces route state before the departing component is disposed.
  Object.assign(route, { name: 'NetworkInterfaceItem', params: { namespace: 'default', name: 'nic' } })
  await nextTick()
  expect(localApi.getMachineDetails).toHaveBeenCalledTimes(1)
  Object.assign(route, { name: 'MachineItem', params: { namespace: 'lab', name: 'real' } })
  await nextTick()
  expect(localApi.getMachineDetails).toHaveBeenLastCalledWith('lab', 'real')
  expect(detail.loading.value).toBe(false)
  scope.stop()
})
it('loads live Networks whole, rejects stale namespace replies, supports retry and suppresses departed NIC reads', async () => {
  const network = { kind: 'Network', metadata: { namespace: 'lab', name: 'blue' }, unknown: { kept: true } }
  let resolveFirst
  localApi.getNetwork.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve
  })).mockResolvedValue({ data: network })
  const route = reactive({ name: 'NetworkItem', params: { namespace: 'default', name: 'blue' }, query: { fixture: 'error' } })
  const scope = effectScope(); const detail = scope.run(() => useNetworkDetails(route))
  route.params.namespace = 'lab'; await nextTick()
  resolveFirst({ data: { ...network, metadata: { namespace: 'default', name: 'blue' } } }); await nextTick()
  expect(detail.network.value).toEqual(network)
  localApi.getNetwork.mockRejectedValueOnce({ statusCode: 403, message: 'denied' })
  await detail.retry(); expect(detail.error.value.code).toBe(403); expect(detail.network.value).toBeNull()
  await detail.retry(); expect(detail.network.value).toEqual(network)
  localApi.getNetworkInterface.mockClear().mockResolvedValue({ data: { metadata: { namespace: 'lab', name: 'nic' } } })
  const nicRoute = reactive({ name: 'NetworkInterfaceItem', params: { namespace: 'lab', name: 'nic' }, query: {} })
  scope.run(() => useNetworkInterfaceDetails(nicRoute)); await nextTick()
  Object.assign(nicRoute, { name: 'NetworkItem', params: { namespace: 'lab', name: 'blue' } }); await nextTick()
  expect(localApi.getNetworkInterface).toHaveBeenCalledTimes(1)
  scope.stop()
})
