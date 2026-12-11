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

import GDetailTooltip from '@/components/GDetailTooltip.vue'

import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import INamespaceSelection from '@/ironcore/showcase/INamespaceSelection.vue'
import { setLocalTarget } from '@/ironcore/showcase/target'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/config', () => ({ namespaceContexts: [{ name: 'dev-namespace', title: 'Dev · dev-zone' }] }))
const { createVuetifyPlugin } = global.fixtures.helper
function plugins (router) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return { plugins: [pinia, ...(router ? [router] : []), createVuetifyPlugin()], directives: { tooltip: () => {} } }
}

// Generic dev target fixture — no landscape-specific values.
const devTarget = { id: 'dev', title: 'Dev · dev-zone', zone: 'dev-zone', context: 'garden-example--dev-cluster-external' }
beforeEach(() => setLocalTarget(devTarget))

it('separates Dev, zone, namespace and the per-Machine pool and discloses the technical context', async () => {
  const machine = { metadata: { name: 'actual', namespace: 'dev-namespace' }, spec: { machinePoolRef: { name: 'actual-pool' }, power: 'On' }, status: { state: 'Running' } }
  const wrapper = mount(IMachineDetails, { props: { machine }, global: plugins() })
  for (const text of ['Environment / API targetDev', 'Zonedev-zone', 'Namespacedev-namespace', 'MachinePoolactual-pool', 'Observed stateRunning', 'Desired powerOn']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toContain('garden-example--dev-cluster-external')
  expect(wrapper.text()).not.toMatch(/Ready|Healthy|Project/)
  await wrapper.find('[data-test="advanced-machine-details"] button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Kubeconfig contextgarden-example--dev-cluster-external')
  wrapper.unmount()
})

it('keeps conditions literal and exposes reason, message and transition through the original tooltip on keyboard focus', async () => {
  const machine = { status: { conditions: [{ type: 'Reconciled', status: 'False', reason: 'APIReason', message: 'API message', lastTransitionTime: '2026-11-05T12:00:00Z' }, { type: 'FutureCondition', status: 'Unfamiliar' }, { type: 'MissingStatus' }] } }
  const before = JSON.stringify(machine)
  const wrapper = mount(IMachineDetails, { props: { machine }, global: plugins(), attachTo: document.body })
  for (const text of ['Reconciled: False', 'FutureCondition: Unfamiliar', 'MissingStatus: Not reported']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toMatch(/Ready|Healthy|APIReason|API message|Last transition/)
  const chip = wrapper.findComponent(GDetailTooltip).find('.v-chip')
  await chip.trigger('focus')
  await new Promise(resolve => setTimeout(resolve, 250))
  await flushPromises()
  const tooltip = document.querySelector('[role="tooltip"]')
  expect(tooltip?.textContent).toContain('APIReason')
  expect(tooltip?.textContent).toContain('API message')
  expect(tooltip?.textContent).toContain('Last transition')
  expect(JSON.stringify(machine)).toBe(before)
  wrapper.unmount()
})

it('shows the literal namespace name in the Gardener-derived sidebar selector and menu', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/namespace/:namespace/machines', name: 'MachineList', component: { template: '<div />' } }] })
  await router.push('/namespace/dev-namespace/machines')
  const wrapper = mount(INamespaceSelection, { global: plugins(router), attachTo: document.body })
  const selector = wrapper.find('[aria-label="Select namespace"]')
  expect(selector.text()).toContain('dev-namespace')
  expect(selector.text()).toContain('Namespace')
  expect(selector.find('.text-left > div').classes()).toContain('text-none')
  expect(selector.text()).not.toMatch(/FE-DEV|Project|Zone F/)
  await selector.trigger('click')
  await flushPromises()
  expect(document.querySelector('.v-list-item-title')?.textContent).toBe('dev-namespace')
  expect(document.querySelector('.v-list-item-title')?.classList.contains('text-none')).toBe(true)
  expect(document.querySelector('.v-list-item-subtitle')?.textContent).toBe('Kubernetes namespace')
  expect(router.currentRoute.value.params.namespace).toBe('dev-namespace')
  wrapper.unmount()
})
