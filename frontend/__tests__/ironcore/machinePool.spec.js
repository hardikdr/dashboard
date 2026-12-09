// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  mount,
  flushPromises,
} from '@vue/test-utils'
import {
  createPinia,
  setActivePinia,
} from 'pinia'
import {
  createRouter,
  createMemoryHistory,
} from 'vue-router'
import {
  reactive,
  effectScope,
} from 'vue'
import { dump } from 'js-yaml'

import GTableSearch from '@/components/GTableSearch.vue'
import GTableColumnSelection from '@/components/GTableColumnSelection.vue'

import IMachinePoolList from '@/ironcore/showcase/IMachinePoolList.vue'
import IMachinePoolDetails from '@/ironcore/showcase/IMachinePoolDetails.vue'
import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import {
  machinePoolFields,
  searchMachinePools,
  sortMachinePools,
} from '@/ironcore/showcase/machinePools'
import { useMachinePoolStore } from '@/ironcore/showcase/machinePoolStore'
import { useMachinePoolDetails } from '@/ironcore/showcase/machinePoolDetails'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listMachinePools: vi.fn(), getMachinePool: vi.fn(), listMachineClasses: vi.fn(), getMachineClass: vi.fn() } }))
const { createVuetifyPlugin } = global.fixtures.helper
const item = (name = 'shared') => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name, uid: name, creationTimestamp: '2026-11-05T12:00:00Z', labels: { internal: 'hidden' }, managedFields: [{ manager: 'api' }] }, spec: { providerID: 'provider-internal', taints: [{ key: 'internal' }] }, status: { state: 'Ready', capacity: { 'machines.example.dev/small': '10', memory: '2Gi' }, allocatable: { 'machines.example.dev/small': '8' }, availableMachineClasses: [{ name: 'allowed' }, { name: 'pool-only' }], conditions: [{ type: 'Ready', status: 'True', reason: 'Reported', message: 'API message' }] }, unknown: { preserved: true } })
beforeEach(() => {
  localApi.listMachineClasses.mockResolvedValue({ data: { items: [{ metadata: { name: 'allowed' } }] } }); setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('shows actual capabilities without a namespace, searches and sorts without mutating raw YAML', () => {
  const data = item(); const before = dump(data)
  expect(machinePoolFields(data)).toEqual({ name: 'shared', state: 'Ready', zone: undefined, region: undefined, createdAt: data.metadata.creationTimestamp })
  expect(searchMachinePools('state:Ready -name:other')(data)).toBe(true)
  expect(searchMachinePools('hidden')(data)).toBe(false)
  expect(searchMachinePools('state:')({ metadata: {} })).toBe(true)
  expect(sortMachinePools([item('b'), item('a')], [{ key: 'name', order: 'asc' }]).map(x => x.metadata.name)).toEqual(['a', 'b'])
  expect(dump(data)).toBe(before)
})
it('uses inherited list controls, cluster routes, scope notice and column selection', async () => {
  localApi.listMachinePools.mockResolvedValue({ data: { items: [item('b'), item('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/machinepools')
  const wrapper = mount(IMachinePoolList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listMachinePools).toHaveBeenCalledWith()
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('authorized, visible Machines')
  expect(wrapper.text()).toContain('idle pools are not included')
  expect(wrapper.findAll('th').map(x => x.text())).toEqual(['NAME', 'STATE', 'ZONE', 'REGION', 'CREATED AT'])
  expect(wrapper.find('a[href="/machinepools/a"]').exists()).toBe(true)
  const store = useMachinePoolStore(); store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-machinePool] a').map(x => x.text())).toEqual(['b', 'a'])
  store.selectedColumns = { region: false }; await flushPromises()
  expect(wrapper.findAll('th').map(x => x.text())).not.toContain('REGION')
  await router.push('/machinepools/a/yaml')
  expect(router.currentRoute.value.meta.namespaced).toBe(false)
  expect(router.currentRoute.value.meta.breadcrumbs(router.currentRoute.value)[0].to).toEqual({ name: 'MachinePoolList' })
  expect(router.currentRoute.value.meta.tabs(router.currentRoute.value)[0].to.name).toBe('MachinePoolItem')
  wrapper.unmount()
})
it('renders capability overview and keeps Kubernetes metadata behind the existing disclosure', async () => {
  const wrapper = mount(IMachinePoolDetails, { props: { machinePool: item(), navigableClasses: ['allowed'] }, global: { plugins: [createVuetifyPlugin()], stubs: { RouterLink: { props: ['to'], template: '<a :href="to.params.name"><slot /></a>' } }, directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Cluster'); expect(wrapper.text()).toContain('2Gi'); expect(wrapper.text()).toContain('machines.example.dev/small'); expect(wrapper.text()).toContain('API message'); expect(wrapper.find('a[href=allowed]').exists()).toBe(true); expect(wrapper.find('a[href=pool-only]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('hidden'); expect(wrapper.text()).toContain('Reported state'); expect(wrapper.text()).not.toContain('provider-internal')
  await wrapper.find('.v-expansion-panel-title').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('internal: hidden')
  wrapper.unmount()
})
it('links the Machine class reference to its cluster-scoped detail', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() }); await router.push('/namespace/dev-namespace/machines/m')
  const wrapper = mount(IMachineDetails, { props: { machine: { metadata: { name: 'm', namespace: 'dev-namespace' }, spec: { machinePoolRef: { name: 'shared' } } } }, global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.find('a[href="/machinepools/shared"]').exists()).toBe(true); wrapper.unmount()
})
it('drops stale detail/name/target replies, exposes forbidden and missing states and retries explicitly', async () => {
  let resolveOld
  localApi.getMachinePool.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  })).mockResolvedValue({ data: item('b') })
  const route = reactive({ name: 'MachinePoolItem', params: { name: 'a' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useMachinePoolDetails(route))
  route.params.name = 'b'; await flushPromises(); resolveOld({ data: item('a') }); await flushPromises()
  expect(detail.machinePool.value.metadata.name).toBe('b')
  localApi.getMachinePool.mockRejectedValueOnce({ statusCode: 403, message: 'Forbidden' }); await detail.retry(); expect(detail.error.value.code).toBe(403); expect(detail.machinePool.value).toBeNull()
  localApi.getMachinePool.mockRejectedValueOnce({ statusCode: 404, message: 'Missing' }); await detail.retry(); expect(detail.error.value.code).toBe(404)
  await detail.retry(); expect(detail.machinePool.value).toEqual(item('b'))
  setLocalTarget({ id: 'local' }); expect(detail.machinePool.value).toBeNull(); scope.stop()
})
it('clears stale list replies and reports empty and failed collections', async () => {
  const store = useMachinePoolStore(); let resolveOld
  localApi.listMachinePools.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const pending = store.load(); setLocalTarget({ id: 'local' }); resolveOld({ data: { items: [item()] } }); await pending
  expect(store.items).toEqual([])
  localApi.listMachinePools.mockRejectedValueOnce({ statusCode: 503, message: 'Unavailable' }); await store.load(); expect(store.errorCode).toBe(503); expect(store.items).toEqual([])
  localApi.listMachinePools.mockResolvedValueOnce({ data: { items: [] } }); await store.load(); expect(store.error).toBeNull(); expect(store.items).toEqual([])
})

it('keeps pool-reported classes distinct and disables links when class discovery fails', async () => {
  localApi.getMachinePool.mockResolvedValue({ data: item() })
  localApi.listMachineClasses.mockRejectedValueOnce({ statusCode: 403 })
  const route = reactive({ name: 'MachinePoolItem', params: { name: 'shared' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useMachinePoolDetails(route)); await flushPromises()
  expect(detail.machinePool.value.status.availableMachineClasses.map(x => x.name)).toEqual(['allowed', 'pool-only'])
  expect(detail.navigableClasses.value).toEqual([]); expect(detail.classLookupFailed.value).toBe(true)
  await detail.retry(); expect(detail.navigableClasses.value).toEqual(['allowed'])
  localApi.listMachineClasses.mockClear(); route.name = 'MachinePoolItemYaml'; await flushPromises()
  expect(localApi.listMachineClasses).not.toHaveBeenCalled()
  scope.stop()
})
it('requires exact Local class GET permission and leaves missing ResourceLists neutral', async () => {
  setLocalTarget({ id: 'local' })
  localApi.getMachinePool.mockResolvedValue({ data: item() }); localApi.getMachineClass.mockRejectedValueOnce({ statusCode: 403 })
  const scope = effectScope(); const detail = scope.run(() => useMachinePoolDetails(reactive({ name: 'MachinePoolItem', params: { name: 'shared' }, query: {} }))); await flushPromises()
  expect(localApi.getMachineClass).toHaveBeenCalledWith('allowed'); expect(detail.navigableClasses.value).toEqual([])
  scope.stop()
  const wrapper = mount(IMachinePoolDetails, { props: { machinePool: { metadata: { name: 'empty' } } }, global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Capacity'); expect(wrapper.text()).toContain('Not reported'); expect(wrapper.text()).not.toContain('0')
  wrapper.unmount()
})
