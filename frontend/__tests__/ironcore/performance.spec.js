// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
// Diagnostic component timing, not a browser paint benchmark.
import { writeFileSync } from 'node:fs'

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
import { nextTick } from 'vue'

import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import INetworkInterfaceItem from '@/ironcore/showcase/INetworkInterfaceItem.vue'
import { namespaceContexts } from '@/ironcore/showcase/config'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
import {
  createMachineList,
  createMachineRelatedResources,
} from '@/ironcore/showcase/fixtures'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: false, isLocal: true }))
const api = vi.hoisted(() => ({ getNetworkInterface: vi.fn() }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: api }))
it('measures route commit and rendering with resolved API data and retains one NIC read', async () => {
  namespaceContexts.splice(0, namespaceContexts.length, { name: 'default', title: 'Local' })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/default/machines/machine-001')
  const pinia = createPinia(); setActivePinia(pinia)
  const mountOptions = { plugins: [pinia, router, global.fixtures.helper.createVuetifyPlugin()], directives: { tooltip: () => {} } }
  api.getNetworkInterface.mockResolvedValue({ data: createMachineRelatedResources('default').networkInterfaces[0] })
  const machine = mount(IMachineDetails, { props: { machine: createMachineList('default').items[0] }, global: mountOptions })
  const committed = new Promise(resolve => {
    const dispose = router.afterEach(() => {
      dispose(); resolve()
    })
  })
  const start = performance.now()
  await machine.find('a[href*="networkinterfaces"]').trigger('click')
  await committed
  expect(router.currentRoute.value.name).toBe('NetworkInterfaceItem')
  const routeMs = performance.now() - start
  const renderStart = performance.now()
  const nic = mount(INetworkInterfaceItem, { global: mountOptions })
  await flushPromises(); await nextTick()
  expect(nic.text()).toContain('Namespacedefault')
  expect(api.getNetworkInterface).toHaveBeenCalledExactlyOnceWith('default', 'machine-001-nic')
  const renderMs = performance.now() - renderStart
  if (process.env.IRONCORE_TIMING_RECEIPT) {
    // Fixed development receipt path, no browser/request-controlled filename.
    writeFileSync('../docs/evidence/milestone-4d/frontend-component.json', JSON.stringify({ environment: 'Vitest jsdom; resolved mocked API; no browser paint', routeMs, renderMs, nicReads: 1 }, null, 2) + '\n')
  }
  nic.unmount(); machine.unmount()
})
