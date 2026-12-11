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

import IVolumePoolList from '@/ironcore/showcase/IVolumePoolList.vue'
import IVolumePoolDetails from '@/ironcore/showcase/IVolumePoolDetails.vue'
import IVolumeDetails from '@/ironcore/showcase/IVolumeDetails.vue'
import {
  volumePoolFields,
  searchVolumePools,
  sortVolumePools,
} from '@/ironcore/showcase/volumePools'
import { useVolumePoolStore } from '@/ironcore/showcase/volumePoolStore'
import { useVolumePoolDetails } from '@/ironcore/showcase/volumePoolDetails'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listVolumePools: vi.fn(), getVolumePool: vi.fn(), listVolumeClasses: vi.fn(), getVolumeClass: vi.fn() } }))
const { createVuetifyPlugin } = global.fixtures.helper
const item = (name = 'shared') => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumePool', metadata: { name, uid: name, creationTimestamp: '2026-11-05T12:00:00Z', labels: { internal: 'hidden' }, managedFields: [{ manager: 'api' }] }, spec: { providerID: 'provider-internal', taints: [{ key: 'internal' }] }, status: { state: 'Available', capacity: { 'class/volume.small': '10', storage: '2Gi' }, allocatable: { 'class/volume.small': '8' }, availableVolumeClasses: [{ name: 'allowed' }, { name: 'pool-only' }], conditions: [{ type: 'Ready', status: 'True', reason: 'Reported', message: 'API message' }] }, unknown: { preserved: true } })
beforeEach(() => {
  localApi.listVolumeClasses.mockResolvedValue({ data: { items: [{ metadata: { name: 'allowed' } }] } }); setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('shows actual capabilities without a namespace, searches and sorts without mutating raw YAML', () => {
  const data = item(); const before = dump(data)
  expect(volumePoolFields(data)).toEqual({ name: 'shared', state: 'Available', zone: undefined, region: undefined, createdAt: data.metadata.creationTimestamp })
  expect(searchVolumePools('state:Available -name:other')(data)).toBe(true)
  expect(searchVolumePools('hidden')(data)).toBe(false)
  expect(searchVolumePools('state:')({ metadata: {} })).toBe(true)
  expect(sortVolumePools([item('b'), item('a')], [{ key: 'name', order: 'asc' }]).map(x => x.metadata.name)).toEqual(['a', 'b'])
  expect(dump(data)).toBe(before)
})
it('uses inherited list controls, cluster routes, scope notice and column selection', async () => {
  localApi.listVolumePools.mockResolvedValue({ data: { items: [item('b'), item('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/volumepools')
  const wrapper = mount(IVolumePoolList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listVolumePools).toHaveBeenCalledWith()
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('authorized, visible Volumes')
  expect(wrapper.text()).toContain('unreferenced pools are not included')
  expect(wrapper.findAll('th').map(x => x.text())).toEqual(['NAME', 'STATE', 'ZONE', 'REGION', 'CREATED AT'])
  expect(wrapper.find('a[href="/volumepools/a"]').exists()).toBe(true)
  const store = useVolumePoolStore(); store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-volumePool] a').map(x => x.text())).toEqual(['b', 'a'])
  store.selectedColumns = { region: false }; await flushPromises()
  expect(wrapper.findAll('th').map(x => x.text())).not.toContain('REGION')
  await router.push('/volumepools/a/yaml')
  expect(router.currentRoute.value.meta.namespaced).toBe(false)
  expect(router.currentRoute.value.meta.breadcrumbs(router.currentRoute.value)[0].to).toEqual({ name: 'VolumePoolList' })
  expect(router.currentRoute.value.meta.tabs(router.currentRoute.value)[0].to.name).toBe('VolumePoolItem')
  wrapper.unmount()
})
it('renders capability overview and keeps Kubernetes metadata behind the existing disclosure', async () => {
  const wrapper = mount(IVolumePoolDetails, { props: { volumePool: item(), navigableClasses: ['allowed'] }, global: { plugins: [createVuetifyPlugin()], stubs: { RouterLink: { props: ['to'], template: '<a :href="to.params.name"><slot /></a>' } }, directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Cluster'); expect(wrapper.text()).toContain('2 GiB'); expect(wrapper.text()).toContain('class/volume.small'); expect(wrapper.text()).toContain('API message'); expect(wrapper.find('a[href=allowed]').exists()).toBe(true); expect(wrapper.find('a[href=pool-only]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('hidden'); expect(wrapper.text()).toContain('Reported state'); expect(wrapper.text()).not.toContain('provider-internal')
  await wrapper.find('.v-expansion-panel-title').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('internal: hidden')
  wrapper.unmount()
})
it('links the Volume pool reference only after an authorized detail read', async () => {
  localApi.getVolumePool.mockResolvedValue({ data: item() })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() }); await router.push('/namespace/dev-namespace/machines/m')
  const wrapper = mount(IVolumeDetails, { props: { volume: { metadata: { name: 'm', namespace: 'dev-namespace' }, spec: { volumePoolRef: { name: 'shared' } } } }, global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(wrapper.find('a[href="/volumepools/shared"]').exists()).toBe(true); wrapper.unmount()
})
it('drops stale detail/name/target replies, exposes forbidden and missing states and retries explicitly', async () => {
  let resolveOld
  localApi.getVolumePool.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  })).mockResolvedValue({ data: item('b') })
  const route = reactive({ name: 'VolumePoolItem', params: { name: 'a' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useVolumePoolDetails(route))
  route.params.name = 'b'; await flushPromises(); resolveOld({ data: item('a') }); await flushPromises()
  expect(detail.volumePool.value.metadata.name).toBe('b')
  localApi.getVolumePool.mockRejectedValueOnce({ statusCode: 403, message: 'Forbidden' }); await detail.retry(); expect(detail.error.value.code).toBe(403); expect(detail.volumePool.value).toBeNull()
  localApi.getVolumePool.mockRejectedValueOnce({ statusCode: 404, message: 'Missing' }); await detail.retry(); expect(detail.error.value.code).toBe(404)
  await detail.retry(); expect(detail.volumePool.value).toEqual(item('b'))
  setLocalTarget({ id: 'local' }); expect(detail.volumePool.value).toBeNull(); scope.stop()
})
it('clears stale list replies and reports empty and failed collections', async () => {
  const store = useVolumePoolStore(); let resolveOld
  localApi.listVolumePools.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const pending = store.load(); setLocalTarget({ id: 'local' }); resolveOld({ data: { items: [item()] } }); await pending
  expect(store.items).toEqual([])
  localApi.listVolumePools.mockRejectedValueOnce({ statusCode: 503, message: 'Unavailable' }); await store.load(); expect(store.errorCode).toBe(503); expect(store.items).toEqual([])
  localApi.listVolumePools.mockResolvedValueOnce({ data: { items: [] } }); await store.load(); expect(store.error).toBeNull(); expect(store.items).toEqual([])
})

it('keeps pool-reported classes distinct and disables links when class discovery fails', async () => {
  localApi.getVolumePool.mockResolvedValue({ data: item() })
  localApi.listVolumeClasses.mockRejectedValueOnce({ statusCode: 403 })
  const route = reactive({ name: 'VolumePoolItem', params: { name: 'shared' }, query: {} })
  const scope = effectScope(); const detail = scope.run(() => useVolumePoolDetails(route)); await flushPromises()
  expect(detail.volumePool.value.status.availableVolumeClasses.map(x => x.name)).toEqual(['allowed', 'pool-only'])
  expect(detail.navigableClasses.value).toEqual([]); expect(detail.classLookupFailed.value).toBe(true)
  await detail.retry(); expect(detail.navigableClasses.value).toEqual(['allowed'])
  localApi.listVolumeClasses.mockClear(); route.name = 'VolumePoolItemYaml'; await flushPromises()
  expect(localApi.listVolumeClasses).not.toHaveBeenCalled()
  scope.stop()
})
it('requires exact Local class GET permission and leaves missing ResourceLists neutral', async () => {
  setLocalTarget({ id: 'local' })
  localApi.getVolumePool.mockResolvedValue({ data: item() }); localApi.getVolumeClass.mockRejectedValueOnce({ statusCode: 403 })
  const scope = effectScope(); const detail = scope.run(() => useVolumePoolDetails(reactive({ name: 'VolumePoolItem', params: { name: 'shared' }, query: {} }))); await flushPromises()
  expect(localApi.getVolumeClass).toHaveBeenCalledWith('allowed'); expect(detail.navigableClasses.value).toEqual([])
  scope.stop()
  const wrapper = mount(IVolumePoolDetails, { props: { volumePool: { metadata: { name: 'empty' } } }, global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Capacity'); expect(wrapper.text()).toContain('Not reported'); expect(wrapper.text()).not.toContain('0')
  wrapper.unmount()
})
it('passes the whole VolumePool to the existing YAML editor and skips class lookup', async () => {
  const { default: IVolumePoolItem } = await import('@/ironcore/showcase/IVolumePoolItem.vue')
  localApi.getVolumePool.mockResolvedValue({ data: item() })
  localApi.listVolumeClasses.mockClear()
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/volumepools/shared/yaml')
  const wrapper = mount(IVolumePoolItem, { global: { plugins: [router, createVuetifyPlugin()], stubs: { IMachineYaml: { name: 'IMachineYaml', props: ['machine', 'resourceKind'], template: '<div />' } } } })
  await flushPromises()
  const editor = wrapper.findComponent({ name: 'IMachineYaml' })
  expect(editor.props('machine')).toEqual(item())
  expect(editor.props('resourceKind')).toBe('volumepool')
  expect(localApi.listVolumeClasses).not.toHaveBeenCalled()
  wrapper.unmount()
})
