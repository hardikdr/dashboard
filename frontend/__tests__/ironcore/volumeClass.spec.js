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

import IVolumeClassList from '@/ironcore/showcase/IVolumeClassList.vue'
import IVolumeClassDetails from '@/ironcore/showcase/IVolumeClassDetails.vue'
import IVolumeDetails from '@/ironcore/showcase/IVolumeDetails.vue'
import {
  volumeClassFields,
  searchVolumeClasses,
  sortVolumeClasses,
} from '@/ironcore/showcase/volumeClasses'
import { useVolumeClassStore } from '@/ironcore/showcase/volumeClassStore'
import { useVolumeClassDetails } from '@/ironcore/showcase/volumeClassDetails'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listVolumeClasses: vi.fn(), getVolumeClass: vi.fn() } }))
const { createVuetifyPlugin } = global.fixtures.helper
const item = (name = 'shared') => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeClass', metadata: { name, uid: name, creationTimestamp: '2026-11-05T12:00:00Z', labels: { internal: 'hidden' }, managedFields: [{ manager: 'api' }] }, capabilities: { storage: '2Gi', resizePolicy: undefined, 'example.dev/gpu': 1 }, unknown: { preserved: true } })
beforeEach(() => {
  setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('shows actual capabilities without a namespace, searches and sorts without mutating raw YAML', () => {
  const data = item(); const before = dump(data)
  expect(volumeClassFields(data)).toEqual({ name: 'shared', storage: '2Gi', iops: undefined, tps: undefined, resizePolicy: undefined, createdAt: data.metadata.creationTimestamp })
  expect(searchVolumeClasses('storage:2Gi -name:other')(data)).toBe(true)
  expect(searchVolumeClasses('hidden')(data)).toBe(false)
  expect(searchVolumeClasses('storage:')({ metadata: {} })).toBe(true)
  expect(sortVolumeClasses([item('b'), item('a')], [{ key: 'name', order: 'asc' }]).map(x => x.metadata.name)).toEqual(['a', 'b'])
  expect(dump(data)).toBe(before)
})
it('uses inherited list controls, cluster routes, scope notice and column selection', async () => {
  localApi.listVolumeClasses.mockResolvedValue({ data: { items: [item('b'), item('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/volumeclasses')
  const wrapper = mount(IVolumeClassList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listVolumeClasses).toHaveBeenCalledWith()
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('authorized, visible Volumes')
  expect(wrapper.text()).toContain('not necessarily exclusive to this zone')
  expect(wrapper.findAll('th').map(x => x.text())).toEqual(['NAME', 'IOPS', 'THROUGHPUT', 'RESIZE POLICY', 'CREATED AT'])
  expect(wrapper.find('a[href="/volumeclasses/a"]').exists()).toBe(true)
  const store = useVolumeClassStore(); store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-volumeClass] a').map(x => x.text())).toEqual(['b', 'a'])
  store.selectedColumns = { iops: false }; await flushPromises()
  expect(wrapper.findAll('th').map(x => x.text())).not.toContain('IOPS')
  await router.push('/volumeclasses/a/yaml')
  expect(router.currentRoute.value.meta.namespaced).toBe(false)
  expect(router.currentRoute.value.meta.breadcrumbs(router.currentRoute.value)[0].to).toEqual({ name: 'VolumeClassList' })
  expect(router.currentRoute.value.meta.tabs(router.currentRoute.value)[0].to.name).toBe('VolumeClassItem')
  wrapper.unmount()
})
it('renders capability overview and keeps Kubernetes metadata behind the existing disclosure', async () => {
  const wrapper = mount(IVolumeClassDetails, { props: { volumeClass: item() }, global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Cluster'); expect(wrapper.text()).toContain('2Gi'); expect(wrapper.text()).toContain('example.dev/gpu')
  expect(wrapper.text()).not.toContain('hidden'); expect(wrapper.text()).not.toContain('Reported state'); expect(wrapper.text()).not.toContain('Provider ID')
  await wrapper.find('.v-expansion-panel-title').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('internal: hidden')
  wrapper.unmount()
})
it('links the Volume class reference only after an authorized detail read', async () => {
  localApi.getVolumeClass.mockResolvedValue({ data: item() })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() }); await router.push('/namespace/dev-namespace/machines/m')
  const wrapper = mount(IVolumeDetails, { props: { volume: { metadata: { name: 'm', namespace: 'dev-namespace' }, spec: { volumeClassRef: { name: 'shared' } } } }, global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  localApi.getVolumeClass.mockResolvedValue({ data: item() }); await flushPromises()
  expect(wrapper.find('a[href="/volumeclasses/shared"]').exists()).toBe(true); wrapper.unmount()
})
it('drops stale detail/name/target replies, exposes forbidden and missing states and retries explicitly', async () => {
  let resolveOld
  localApi.getVolumeClass.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  })).mockResolvedValue({ data: item('b') })
  const route = reactive({ name: 'VolumeClassItem', params: { name: 'a' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useVolumeClassDetails(route))
  route.params.name = 'b'; await flushPromises(); resolveOld({ data: item('a') }); await flushPromises()
  expect(detail.volumeClass.value.metadata.name).toBe('b')
  localApi.getVolumeClass.mockRejectedValueOnce({ statusCode: 403, message: 'Forbidden' }); await detail.retry(); expect(detail.error.value.code).toBe(403); expect(detail.volumeClass.value).toBeNull()
  localApi.getVolumeClass.mockRejectedValueOnce({ statusCode: 404, message: 'Missing' }); await detail.retry(); expect(detail.error.value.code).toBe(404)
  await detail.retry(); expect(detail.volumeClass.value).toEqual(item('b'))
  setLocalTarget({ id: 'local' }); expect(detail.volumeClass.value).toBeNull(); scope.stop()
})
it('clears stale list replies and reports empty and failed collections', async () => {
  const store = useVolumeClassStore(); let resolveOld
  localApi.listVolumeClasses.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const pending = store.load(); setLocalTarget({ id: 'local' }); resolveOld({ data: { items: [item()] } }); await pending
  expect(store.items).toEqual([])
  localApi.listVolumeClasses.mockRejectedValueOnce({ statusCode: 503, message: 'Unavailable' }); await store.load(); expect(store.errorCode).toBe(503); expect(store.items).toEqual([])
  localApi.listVolumeClasses.mockResolvedValueOnce({ data: { items: [] } }); await store.load(); expect(store.error).toBeNull(); expect(store.items).toEqual([])
})
it('opens complete read-only YAML through the cluster detail route and uses the VolumeClass filename', async () => {
  const { default: IVolumeClassItem } = await import('@/ironcore/showcase/IVolumeClassItem.vue')
  localApi.getVolumeClass.mockResolvedValue({ data: item() })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/volumeclasses/shared/yaml')
  const wrapper = mount(IVolumeClassItem, { global: { plugins: [router, createVuetifyPlugin()], stubs: { IMachineYaml: { name: 'IMachineYaml', props: ['machine', 'resourceKind'], template: '<div />' } } } })
  await flushPromises()
  const editor = wrapper.findComponent({ name: 'IMachineYaml' })
  expect(editor.props('machine')).toEqual(item())
  expect(editor.props('resourceKind')).toBe('volumeclass')
  wrapper.unmount()
})
