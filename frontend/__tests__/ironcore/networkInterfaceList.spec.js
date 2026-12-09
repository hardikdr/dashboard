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

import INetworkInterfaceList from '@/ironcore/showcase/INetworkInterfaceList.vue'
import IMachineListToolbar from '@/ironcore/showcase/IMachineListToolbar.vue'
import {
  networkInterfaceFields,
  searchNetworkInterfaces,
  sortNetworkInterfaces,
} from '@/ironcore/showcase/networkInterfaces'
import { useNetworkInterfaceStore } from '@/ironcore/showcase/networkInterfaceStore'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listNetworkInterfaces: vi.fn() } }))
vi.mock('@/ironcore/showcase/fixtures', () => ({ createMachineRelatedResources: () => {
  throw new Error('No fixtures in live mode')
} }))
const { createVuetifyPlugin } = global.fixtures.helper
const nic = (name = 'real', namespace = 'dev-namespace') => ({ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { name, namespace, uid: name, creationTimestamp: '2026-11-05T12:00:00Z' }, spec: { networkRef: { name: 'blue' }, ips: [{ value: 'requested-only' }] }, status: { state: 'FutureState', ips: ['10.0.0.1', '2001:db8::1'] }, unknown: { kept: true } })
beforeEach(() => {
  setActivePinia(createPinia()); setLocalTarget({ id: 'dev', zone: 'dev-zone', title: 'Dev · Remote Zone' })
})
it('adapts only actual fields, searches/excludes/qualifies and sorts without changing API data', () => {
  const item = nic(); const before = JSON.stringify(item)
  expect(networkInterfaceFields(item)).toMatchObject({ name: 'real', namespace: 'dev-namespace', network: 'blue', ip: '10.0.0.1, 2001:db8::1', state: 'FutureState' })
  for (const query of ['state:FutureState network:blue', 'ip:2001:db8::1', 'ip:"2001:db8::1"', '-state:Pending', '"real"']) {
    expect(searchNetworkInterfaces(query)(item)).toBe(true)
  }
  expect(searchNetworkInterfaces('requested-only')(item)).toBe(false)
  expect(searchNetworkInterfaces('state:')({ metadata: {} })).toBe(true)
  expect(sortNetworkInterfaces([nic('b'), nic('a')], [{ key: 'name', order: 'asc' }]).map(n => n.metadata.name)).toEqual(['a', 'b'])
  expect(sortNetworkInterfaces([nic('b'), nic('a')], [{ key: 'name', order: 'desc' }]).map(n => n.metadata.name)).toEqual(['b', 'a'])
  expect(JSON.stringify(item)).toBe(before)
})
it('uses the existing list controls, namespace links, scope notice, sorting and column settings', async () => {
  localApi.listNetworkInterfaces.mockResolvedValue({ data: { apiVersion: nic().apiVersion, items: [nic('b'), nic('a')] } })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/dev-namespace/networkinterfaces')
  const wrapper = mount(INetworkInterfaceList, { global: { plugins: [router, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  await flushPromises()
  expect(localApi.listNetworkInterfaces).toHaveBeenCalledWith('dev-namespace')
  expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
  expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
  expect(wrapper.text()).toContain('Showing only NetworkInterfaces referenced by verified dev-zone Machines')
  expect(wrapper.text()).toContain('FutureState')
  expect(wrapper.text()).toContain('10.0.0.1, 2001:db8::1')
  expect(wrapper.text()).not.toContain('requested-only')
  expect(wrapper.findAll('tr[data-network-interface] a').map(a => a.text())).toEqual(['a', 'b'])
  const store = useNetworkInterfaceStore()
  store.sortBy = [{ key: 'name', order: 'desc' }]; await flushPromises()
  expect(wrapper.findAll('tr[data-network-interface] a').map(a => a.text())).toEqual(['b', 'a'])
  store.selectedColumns = { network: false }; await flushPromises()
  expect(wrapper.findAll('th').map(h => h.text())).not.toContain('NETWORK')
  store.resetTableSettings(); await flushPromises()
  expect(wrapper.find('a[href="/namespace/dev-namespace/networkinterfaces/a"]').exists()).toBe(true)
  await wrapper.find('a[href="/namespace/dev-namespace/networkinterfaces/a"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('NetworkInterfaceItem'))
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('NetworkInterfaceList'))
  const menu = router.getRoutes().filter(r => r.meta.menu).map(r => r.meta.menu.title)
  expect(menu).toEqual(['Overview', 'Machines', 'Network Interfaces', 'Networks', 'Volumes', 'MachineClasses', 'VolumeClasses', 'MachinePools', 'VolumePools'])
  wrapper.unmount()
})
it('clears stale rows for namespace/target changes and exposes recoverable errors without fixture fallback', async () => {
  const store = useNetworkInterfaceStore()
  let resolveOld
  localApi.listNetworkInterfaces.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const old = store.load('dev-namespace')
  localApi.listNetworkInterfaces.mockResolvedValueOnce({ data: { items: [nic('local', 'default')] } })
  await store.load('default')
  resolveOld({ data: { items: [nic()] } }); await old
  expect(store.items[0].metadata.namespace).toBe('default')
  setLocalTarget({ id: 'local' })
  expect(store.items).toEqual([])
  localApi.listNetworkInterfaces.mockRejectedValueOnce({ statusCode: 403, response: { data: { message: 'Denied' } } })
  await store.load('other', 'populated')
  expect(store.errorCode).toBe(403); expect(store.error).toBe('Denied'); expect(store.items).toEqual([])
  localApi.listNetworkInterfaces.mockResolvedValueOnce({ data: { items: [] } })
  await store.load('default'); expect(store.error).toBeNull()
})
it('preserves the Machine toolbar defaults', () => {
  const wrapper = mount(IMachineListToolbar, { global: { plugins: [createVuetifyPlugin()], directives: { tooltip: () => {} } } })
  expect(wrapper.text()).toContain('Machines')
  expect(wrapper.findComponent(GTableSearch).props('fieldExamples')).toContain('pool:')
  wrapper.unmount()
})
