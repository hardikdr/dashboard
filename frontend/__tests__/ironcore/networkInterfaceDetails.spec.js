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
  effectScope,
  reactive,
  ref,
  nextTick,
} from 'vue'
import { load as yamlLoad } from 'js-yaml'

import INetworkInterfaceDetails from '@/ironcore/showcase/INetworkInterfaceDetails.vue'
import INetworkInterfaceItem from '@/ironcore/showcase/INetworkInterfaceItem.vue'
import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import {
  createShowcaseRoutes,
  networkInterfaceItemTabs,
} from '@/ironcore/showcase/router'
import {
  createMachineList,
  createMachineRelatedResources,
} from '@/ironcore/showcase/fixtures'
import { useNetworkInterfaceDetails } from '@/ironcore/showcase/networkInterfaceDetails'
import { useMachineYaml } from '@/ironcore/showcase/useMachineYaml'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const { createVuetifyPlugin } = global.fixtures.helper
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 50)); await flushPromises()
}
function plugins (router) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return { stubs: router ? {} : { RouterLink: { template: '<a><slot /></a>' } }, plugins: [pinia, ...(router ? [router] : []), createVuetifyPlugin()], directives: { tooltip: () => {} } }
}
it('keeps literal state, assigned and requested addresses distinct; discloses metadata without changing the object', async () => {
  const nic = { ...createMachineRelatedResources('default').networkInterfaces[0], metadata: { name: 'nic', namespace: 'default', uid: 'uid', labels: { technical: 'value' }, annotations: { note: 'value' }, finalizers: ['cleanup'] }, spec: { networkRef: { name: 'blue' }, ipFamilies: ['IPv4'], ips: [{ value: '10.0.0.2' }, { ephemeral: { prefixTemplate: {} } }], prefixes: [{ value: '10.0.0.0/24' }], virtualIP: { virtualIPRef: { name: 'vip' } }, providerID: 'private-provider', attributes: { mode: 'api-value' } }, status: { state: 'FutureState', ips: ['10.0.0.1'], prefixes: ['192.0.2.0/24'], virtualIP: '192.0.2.5' } }
  const before = JSON.stringify(nic)
  const wrapper = mount(INetworkInterfaceDetails, { props: { networkInterface: nic }, global: plugins() })
  for (const text of ['FutureState', 'default/blue', 'IP addresses10.0.0.1', 'Requested IP addresses10.0.0.2, Ephemeral allocation', '192.0.2.0/24', '10.0.0.0/24', 'vip', '192.0.2.5']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toMatch(/Healthy|Observed generation|private-provider|technical/)
  await wrapper.find('[data-test="advanced-network-interface-details"] button').trigger('click'); await flushPromises()
  for (const text of ['private-provider', 'technical: value', 'note: value', 'cleanup', 'mode: api-value']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(JSON.stringify(nic)).toBe(before)
  wrapper.unmount()
})
it('keeps missing facts neutral without borrowing requested IPs or inventing health', () => {
  const wrapper = mount(INetworkInterfaceDetails, { props: { networkInterface: { spec: { ips: [{ value: '10.0.0.2' }] } } }, global: plugins() })
  expect(wrapper.text()).toContain('Reported stateNot reported')
  expect(wrapper.text()).toContain('IP addressesNot reported')
  expect(wrapper.text()).not.toMatch(/Healthy|Ready|Available/)
  wrapper.unmount()
})
it('links Machine references and supports direct namespace identity, tabs, missing resources and browser history', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/lab/machines/machine-001?fixture=populated')
  const global = plugins(router)
  const machineWrapper = mount(IMachineDetails, { props: { machine: createMachineList('lab').items[0], relatedResources: createMachineRelatedResources('lab') }, global })
  const link = machineWrapper.find('a[href*="networkinterfaces"]')
  expect(link.attributes('href')).toBe('/namespace/lab/networkinterfaces/machine-001-nic?fixture=populated')
  await link.trigger('click'); await settle()
  const wrapper = mount(INetworkInterfaceItem, { global }); await settle()
  expect(wrapper.text()).toContain('Namespacelab')
  const route = router.currentRoute.value
  expect(networkInterfaceItemTabs(route)[1].to).toMatchObject({ name: 'NetworkInterfaceItemYaml', params: { namespace: 'lab', name: 'machine-001-nic' }, query: { fixture: 'populated' } })
  expect(route.meta.breadcrumbs(route)[0].to).toEqual({ name: 'NetworkInterfaceList', params: { namespace: 'lab' } })
  await router.push('/namespace/default/networkinterfaces/missing'); await settle()
  expect(wrapper.text()).toContain('Not Found')
  router.back(); await settle()
  expect(wrapper.text()).toContain('Namespacelab')
  await router.push('/namespace/default/networkinterfaces/machine-002-nic'); await settle()
  expect(wrapper.text()).toContain('Namespacedefault')
  wrapper.unmount(); machineWrapper.unmount()
})
it('drops stale fixture replies on namespace changes and supports retry', async () => {
  const route = reactive({ name: 'NetworkInterfaceItem', params: { namespace: 'default', name: 'machine-001-nic' }, query: { fixture: 'delayed' } })
  const scope = effectScope(); const detail = scope.run(() => useNetworkInterfaceDetails(route))
  route.params.namespace = 'lab'; route.query.fixture = 'error'; await settle()
  expect(detail.networkInterface.value).toBeNull()
  expect(detail.error.value.code).toBe(500)
  await detail.retry()
  expect(detail.networkInterface.value.metadata.namespace).toBe('lab')
  scope.stop()
})
it('serializes complete NIC YAML through the same read-only editor and updates on navigation', async () => {
  setActivePinia(createPinia())
  const instance = { destroy: vi.fn(), setDocValue: vi.fn(), dispatchWhitespaceEffect: vi.fn() }
  cm.useCodemirror.mockReturnValue(instance)
  const nic = ref({ ...createMachineRelatedResources('default').networkInterfaces[0], unknown: { kept: true }, metadata: { name: 'nic', managedFields: [{ manager: 'actual' }] } })
  const scope = effectScope()
  const editor = scope.run(() => useMachineYaml(nic, { resourceKind: 'networkinterface', theme: { global: { current: ref({ dark: false }) } }, logger: { error: vi.fn() }, localStorageStore: reactive({ renderEditorWhitespaces: false }) }))
  await editor.loadEditor(document.createElement('div'))
  const options = cm.useCodemirror.mock.calls.at(-1)[1]
  expect(yamlLoad(options.doc)).toEqual(nic.value)
  expect(options.readOnly).toBe(true)
  expect(editor.filename.value).toBe('networkinterface--nic.yaml')
  nic.value = createMachineRelatedResources('lab').networkInterfaces[1]; await nextTick()
  expect(yamlLoad(instance.setDocValue.mock.calls.at(-1)[0])).toEqual(nic.value)
  editor.destroyEditor(); scope.stop()
})
it('keeps the NIC list fixture source independent and supports empty and error scenarios', async () => {
  setActivePinia(createPinia())
  const { useNetworkInterfaceStore } = await import('@/ironcore/showcase/networkInterfaceStore')
  const store = useNetworkInterfaceStore()
  await store.load('lab')
  expect(store.items).toEqual(createMachineRelatedResources('lab').networkInterfaces)
  await store.load('lab', 'empty')
  expect(store.items).toEqual([])
  await store.load('lab', 'error')
  expect(store.errorCode).toBe(500)
  expect(store.items).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})
