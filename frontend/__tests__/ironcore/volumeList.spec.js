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

import GTableSearch from '@/components/GTableSearch.vue'
import GTableColumnSelection from '@/components/GTableColumnSelection.vue'

import IVolumeList from '@/ironcore/showcase/IVolumeList.vue'
import IMachineListToolbar from '@/ironcore/showcase/IMachineListToolbar.vue'
import {
  volumeFields,
  searchVolumes,
  sortVolumes,
} from '@/ironcore/showcase/volumes'
import { useNetworkInterfaceStore } from '@/ironcore/showcase/networkInterfaceStore'
import { useVolumeStore } from '@/ironcore/showcase/volumeStore'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listVolumes: vi.fn() } }))
vi.mock('@/ironcore/showcase/fixtures', () => ({ createMachineRelatedResources: () => {
  throw new Error('No fixtures in live mode')
} }))
const { createVuetifyPlugin } = global.fixtures.helper
const nic = (name = 'real', namespace = 'dev-namespace') => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'Volume', metadata: { name, namespace, uid: name, creationTimestamp: '2026-11-05T12:00:00Z' }, spec: { providerID: 'internal-provider' }, status: { state: 'FutureState' }, unknown: { kept: true } })
beforeEach(() => {
  setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('adapts only actual fields, searches/excludes/qualifies and sorts without changing API data', () => {
  const item = nic(); const before = JSON.stringify(item)
  expect(volumeFields(item)).toMatchObject({ name: 'real', namespace: 'dev-namespace', state: 'FutureState' })
  for (const query of ['state:FutureState namespace:dev-namespace', 'name:real', '-state:Pending', '"real"']) {
    expect(searchVolumes(query)(item)).toBe(true)
  }
  expect(searchVolumes('internal-provider')(item)).toBe(false)
  expect(searchVolumes('state:')({ metadata: {} })).toBe(true)
  expect(sortVolumes([nic('b'), nic('a')], [{ key: 'name', order: 'asc' }]).map(n => n.metadata.name)).toEqual(['a', 'b'])
  expect(sortVolumes([nic('b'), nic('a')], [{ key: 'name', order: 'desc' }]).map(n => n.metadata.name)).toEqual(['b', 'a'])
  expect(JSON.stringify(item)).toBe(before)
})
it('uses the existing list controls, namespace links, scope notice, sorting and column settings', async () => {
  localApi.listVolumes.mockResolvedValue({ data: { apiVersion: nic().apiVersion, items: [nic('b'), nic('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/dev-namespace/volumes')
  const wrapper = mount(IVolumeList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listVolumes).toHaveBeenCalledWith('dev-namespace')
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('Actual Volumes referenced by authorized Machines in this namespace.')
  expect(wrapper.text()).toContain('FutureState')
  expect(wrapper.text()).toContain('references to missing objects do not appear as Volumes')
  expect(wrapper.text()).not.toContain('internal-provider')
  expect(wrapper.findAll('tr[data-volume] a').map(a => a.text())).toEqual(['a', 'b'])
  const store = useVolumeStore()
  store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-volume] a').map(a => a.text())).toEqual(['b', 'a'])
  store.selectedColumns = { state: false }; await flushPromises()
  expect(wrapper.findAll('th').map(h => h.text())).not.toContain('REPORTED STATE')
  store.resetTableSettings(); await flushPromises()
  expect(wrapper.find('a[href="/namespace/dev-namespace/volumes/a"]').exists()).toBe(true)
  await wrapper.find('a[href="/namespace/dev-namespace/volumes/a"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('VolumeItem'))
  expect(router.currentRoute.value.meta.breadcrumbs(router.currentRoute.value)[0]).toEqual({ title: 'Volumes', to: { name: 'VolumeList', params: { namespace: 'dev-namespace' } } })
  await router.push('/namespace/dev-namespace/volumes/a/yaml')
  expect(router.currentRoute.value.name).toBe('VolumeItemYaml')
  expect(router.currentRoute.value.meta.tabs(router.currentRoute.value)[0].to.name).toBe('VolumeItem')
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('VolumeItem'))
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('VolumeList'))
  const menu = router.getRoutes().filter(r => r.meta.menu).map(r => r.meta.menu.title)
  expect(menu).toEqual(['Overview', 'Machines', 'Network Interfaces', 'Networks', 'Volumes', 'MachineClasses', 'VolumeClasses', 'MachinePools', 'VolumePools'])
  wrapper.unmount()
})
it('clears stale rows for namespace/target changes and exposes recoverable errors without fixture fallback', async () => {
  const store = useVolumeStore()
  let resolveOld
  localApi.listVolumes.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const old = store.load('dev-namespace')
  localApi.listVolumes.mockResolvedValueOnce({ data: { items: [nic('local', 'default')] } })
  await store.load('default')
  resolveOld({ data: { items: [nic()] } }); await old
  expect(store.items[0].metadata.namespace).toBe('default')
  setLocalTarget({ id: 'local' })
  expect(store.items).toEqual([])
  localApi.listVolumes.mockRejectedValueOnce({ statusCode: 403, response: { data: { message: 'Denied' } } })
  await store.load('other', 'populated')
  expect(store.errorCode).toBe(403); expect(store.error).toBe('Denied'); expect(store.items).toEqual([])
  localApi.listVolumes.mockResolvedValueOnce({ data: { items: [] } })
  await store.load('default'); expect(store.error).toBeNull()
})
it('preserves the Machine toolbar defaults', () => {
  const wrapper = mount(IMachineListToolbar, { global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Machines')
  expect(wrapper.findComponent(GTableSearch).props('fieldExamples')).toContain('pool:')
  wrapper.unmount()
})

it('keeps Volume and NetworkInterface list stores separate', () => {
  const volumes = useVolumeStore()
  const interfaces = useNetworkInterfaceStore()
  volumes.items = [nic('volume')]
  expect(interfaces.items).toEqual([])
  interfaces.cancel()
  expect(volumes.items).toHaveLength(1)
})
