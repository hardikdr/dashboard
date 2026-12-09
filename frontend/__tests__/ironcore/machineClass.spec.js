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

import IMachineClassList from '@/ironcore/showcase/IMachineClassList.vue'
import IMachineClassDetails from '@/ironcore/showcase/IMachineClassDetails.vue'
import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import {
  machineClassFields,
  searchMachineClasses,
  sortMachineClasses,
} from '@/ironcore/showcase/machineClasses'
import { useMachineClassStore } from '@/ironcore/showcase/machineClassStore'
import { useMachineClassDetails } from '@/ironcore/showcase/machineClassDetails'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listMachineClasses: vi.fn(), getMachineClass: vi.fn() } }))
const { createVuetifyPlugin } = global.fixtures.helper
const item = (name = 'shared') => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name, uid: name, creationTimestamp: '2026-11-05T12:00:00Z', labels: { internal: 'hidden' }, managedFields: [{ manager: 'api' }] }, capabilities: { cpu: 2, memory: '2Gi', 'example.dev/gpu': 1 }, unknown: { preserved: true } })
beforeEach(() => {
  setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('shows actual capabilities without a namespace, searches and sorts without mutating raw YAML', () => {
  const data = item(); const before = dump(data)
  expect(machineClassFields(data)).toEqual({ name: 'shared', cpu: 2, memory: '2Gi', createdAt: data.metadata.creationTimestamp })
  expect(searchMachineClasses('cpu:2 memory:2Gi -name:other')(data)).toBe(true)
  expect(searchMachineClasses('hidden')(data)).toBe(false)
  expect(searchMachineClasses('cpu:')({ metadata: {} })).toBe(true)
  expect(sortMachineClasses([item('b'), item('a')], [{ key: 'name', order: 'asc' }]).map(x => x.metadata.name)).toEqual(['a', 'b'])
  expect(dump(data)).toBe(before)
})
it('uses inherited list controls, cluster routes, scope notice and column selection', async () => {
  localApi.listMachineClasses.mockResolvedValue({ data: { items: [item('b'), item('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/machineclasses')
  const wrapper = mount(IMachineClassList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listMachineClasses).toHaveBeenCalledWith()
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('authorized, visible Machines')
  expect(wrapper.text()).toContain('not necessarily exclusive to this zone')
  expect(wrapper.findAll('th').map(x => x.text())).toEqual(['NAME', 'CPU', 'MEMORY', 'CREATED AT'])
  expect(wrapper.find('a[href="/machineclasses/a"]').exists()).toBe(true)
  const store = useMachineClassStore(); store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-machineClass] a').map(x => x.text())).toEqual(['b', 'a'])
  store.selectedColumns = { memory: false }; await flushPromises()
  expect(wrapper.findAll('th').map(x => x.text())).not.toContain('MEMORY')
  await router.push('/machineclasses/a/yaml')
  expect(router.currentRoute.value.meta.namespaced).toBe(false)
  expect(router.currentRoute.value.meta.breadcrumbs(router.currentRoute.value)[0].to).toEqual({ name: 'MachineClassList' })
  expect(router.currentRoute.value.meta.tabs(router.currentRoute.value)[0].to.name).toBe('MachineClassItem')
  wrapper.unmount()
})
it('renders capability overview and keeps Kubernetes metadata behind the existing disclosure', async () => {
  const wrapper = mount(IMachineClassDetails, { props: { machineClass: item() }, global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Cluster'); expect(wrapper.text()).toContain('2Gi'); expect(wrapper.text()).toContain('example.dev/gpu')
  expect(wrapper.text()).not.toContain('hidden'); expect(wrapper.text()).not.toContain('Reported state'); expect(wrapper.text()).not.toContain('Provider ID')
  await wrapper.find('.v-expansion-panel-title').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('internal: hidden')
  wrapper.unmount()
})
it('links the Machine class reference to its cluster-scoped detail', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() }); await router.push('/namespace/dev-namespace/machines/m')
  const wrapper = mount(IMachineDetails, { props: { machine: { metadata: { name: 'm', namespace: 'dev-namespace' }, spec: { machineClassRef: { name: 'shared' } } } }, global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.find('a[href="/machineclasses/shared"]').exists()).toBe(true); wrapper.unmount()
})
it('drops stale detail/name/target replies, exposes forbidden and missing states and retries explicitly', async () => {
  let resolveOld
  localApi.getMachineClass.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  })).mockResolvedValue({ data: item('b') })
  const route = reactive({ name: 'MachineClassItem', params: { name: 'a' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useMachineClassDetails(route))
  route.params.name = 'b'; await flushPromises(); resolveOld({ data: item('a') }); await flushPromises()
  expect(detail.machineClass.value.metadata.name).toBe('b')
  localApi.getMachineClass.mockRejectedValueOnce({ statusCode: 403, message: 'Forbidden' }); await detail.retry(); expect(detail.error.value.code).toBe(403); expect(detail.machineClass.value).toBeNull()
  localApi.getMachineClass.mockRejectedValueOnce({ statusCode: 404, message: 'Missing' }); await detail.retry(); expect(detail.error.value.code).toBe(404)
  await detail.retry(); expect(detail.machineClass.value).toEqual(item('b'))
  setLocalTarget({ id: 'local' }); expect(detail.machineClass.value).toBeNull(); scope.stop()
})
it('clears stale list replies and reports empty and failed collections', async () => {
  const store = useMachineClassStore(); let resolveOld
  localApi.listMachineClasses.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const pending = store.load(); setLocalTarget({ id: 'local' }); resolveOld({ data: { items: [item()] } }); await pending
  expect(store.items).toEqual([])
  localApi.listMachineClasses.mockRejectedValueOnce({ statusCode: 503, message: 'Unavailable' }); await store.load(); expect(store.errorCode).toBe(503); expect(store.items).toEqual([])
  localApi.listMachineClasses.mockResolvedValueOnce({ data: { items: [] } }); await store.load(); expect(store.error).toBeNull(); expect(store.items).toEqual([])
})
