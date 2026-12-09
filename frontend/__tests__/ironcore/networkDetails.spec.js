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

import INetworkDetails from '@/ironcore/showcase/INetworkDetails.vue'
import INetworkItem from '@/ironcore/showcase/INetworkItem.vue'
import INetworkInterfaceDetails from '@/ironcore/showcase/INetworkInterfaceDetails.vue'
import {
  createShowcaseRoutes,
  networkItemTabs,
} from '@/ironcore/showcase/router'
import { createMachineRelatedResources } from '@/ironcore/showcase/fixtures'
import { useMachineYaml } from '@/ironcore/showcase/useMachineYaml'
vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const { createVuetifyPlugin } = global.fixtures.helper
function plugins (router) {
  const pinia = createPinia(); setActivePinia(pinia)
  return { plugins: [pinia, ...(router ? [router] : []), createVuetifyPlugin()], directives: { tooltip: () => {} } }
}
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 50)); await flushPromises()
}
it('presents literal state and named peerings, keeps requested/reported prefixes separate and discloses provider/metadata', async () => {
  const network = { metadata: { namespace: 'lab', name: 'blue', uid: 'uid', labels: { technical: 'value' }, finalizers: ['cleanup'] }, spec: { providerID: 'provider-only', peerings: [{ name: 'peer', networkRef: { name: 'green', namespace: 'other' }, prefixes: [{ name: 'wanted', prefix: '10.0.0.0/24' }] }], incomingPeerings: [{ name: 'incoming', uid: 'claim-uid' }] }, status: { state: 'FutureState', peerings: [{ name: 'peer', state: 'Pending', prefixes: [{ name: 'actual', prefix: '192.0.2.0/24' }] }, { name: 'status-only', state: 'Error' }] } }
  const before = JSON.stringify(network)
  const wrapper = mount(INetworkDetails, { props: { network }, global: plugins() })
  for (const text of ['FutureState', 'other/green', 'Requested exposed prefixes10.0.0.0/24', 'Reported exposed prefixes192.0.2.0/24', 'Pending', 'status-only', 'lab/incoming']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toMatch(/Healthy|Ready|provider-only|technical|claim-uid/)
  expect(wrapper.find('a[href*="networks"]').exists()).toBe(false)
  await wrapper.find('[data-test="advanced-network-details"] button').trigger('click'); await flushPromises()
  for (const text of ['provider-only', 'technical: value', 'cleanup', 'claim-uid']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(JSON.stringify(network)).toBe(before)
  wrapper.unmount()
})
it('keeps absent Network state neutral', () => {
  const wrapper = mount(INetworkDetails, { props: { network: {} }, global: plugins() })
  expect(wrapper.text()).toContain('Reported stateNot reported')
  expect(wrapper.text()).not.toMatch(/Healthy|Ready|Available/)
  wrapper.unmount()
})
it('follows the NIC reference with namespace, supports direct URL, tabs, missing resources and back/forward', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/lab/networkinterfaces/machine-001-nic?fixture=populated')
  const global = plugins(router)
  const nic = createMachineRelatedResources('lab').networkInterfaces[0]
  const networkName = nic.spec.networkRef.name
  const nicWrapper = mount(INetworkInterfaceDetails, { props: { networkInterface: nic }, global })
  const link = nicWrapper.find('a[href*="/networks/"]')
  expect(link.attributes('href')).toBe('/namespace/lab/networks/' + networkName + '?fixture=populated')
  await link.trigger('click'); await settle()
  const wrapper = mount(INetworkItem, { global }); await settle()
  expect(wrapper.text()).toContain('Namespacelab')
  const route = router.currentRoute.value
  expect(networkItemTabs(route)[1].to).toMatchObject({ name: 'NetworkItemYaml', params: { namespace: 'lab', name: networkName } })
  expect(route.meta.breadcrumbs(route)[0].to.params.namespace).toBe('lab')
  await router.push('/namespace/default/networks/missing'); await settle()
  expect(wrapper.text()).toContain('Not Found')
  router.back(); await settle(); expect(wrapper.text()).toContain('Namespacelab')
  router.forward(); await settle(); expect(wrapper.text()).toContain('Not Found')
  await router.push('/namespace/default/networks/' + networkName); await settle()
  expect(wrapper.text()).toContain('Namespacedefault')
  wrapper.unmount(); nicWrapper.unmount()
})
it('serializes the full Network with unknown and managed fields using read-only Gardener YAML', async () => {
  setActivePinia(createPinia())
  const instance = { destroy: vi.fn(), setDocValue: vi.fn(), dispatchWhitespaceEffect: vi.fn() }
  cm.useCodemirror.mockReturnValue(instance)
  const network = ref({ ...createMachineRelatedResources('lab').networks[0], unknown: { kept: true }, metadata: { name: 'blue', managedFields: [{ manager: 'actual' }] } })
  const scope = effectScope()
  const editor = scope.run(() => useMachineYaml(network, { resourceKind: 'network', theme: { global: { current: ref({ dark: false }) } }, logger: { error: vi.fn() }, localStorageStore: reactive({ renderEditorWhitespaces: false }) }))
  await editor.loadEditor(document.createElement('div'))
  const options = cm.useCodemirror.mock.calls.at(-1)[1]
  expect(yamlLoad(options.doc)).toEqual(network.value)
  expect(options.readOnly).toBe(true)
  expect(editor.filename.value).toBe('network--blue.yaml')
  network.value = { metadata: { namespace: 'other', name: 'other' }, status: { state: 'Error' } }; await nextTick()
  expect(yamlLoad(instance.setDocValue.mock.calls.at(-1)[0])).toEqual(network.value)
  editor.destroyEditor(); scope.stop()
})
