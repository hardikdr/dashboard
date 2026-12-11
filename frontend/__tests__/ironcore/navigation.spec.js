// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import {
  createMemoryHistory,
  createRouter,
} from 'vue-router'

import GMainNavigation from '@/components/GMainNavigation.vue'

import { createShowcaseRoutes } from '@/ironcore/showcase/router'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))

it('renders non-clickable categories with only functional routes and preserves namespace selection', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/default/machines')
  const slot = { template: '<div><slot /></div>' }
  const wrapper = shallowMount(GMainNavigation, {
    global: {
      plugins: [createPinia(), router, global.fixtures.helper.createVuetifyPlugin()],
      stubs: { VNavigationDrawer: slot, VList: slot, VListSubheader: { name: 'VListSubheader', ...slot } },
    },
  })
  const headers = wrapper.findAllComponents({ name: 'VListSubheader' })
  expect(headers.map(header => header.text())).toEqual(['Compute', 'Networking', 'Storage'])
  expect(headers.every(header => !header.attributes('to') && !header.attributes('tabindex'))).toBe(true)
  const entries = () => wrapper.findAllComponents({ name: 'VListItem' }).map(item => item.props('to'))
  expect(entries()).toEqual([{ name: 'Overview', params: { namespace: 'default' } }, { name: 'MachineList', params: { namespace: 'default' } }, { name: 'MachineClassList' }, { name: 'MachinePoolList' }, { name: 'NetworkInterfaceList', params: { namespace: 'default' } }, { name: 'NetworkList', params: { namespace: 'default' } }, { name: 'VolumeList', params: { namespace: 'default' } }, { name: 'VolumeClassList' }, { name: 'VolumePoolList' }])
  expect(wrapper.findComponent({ name: 'INamespaceSelection' }).exists()).toBe(true)
  await router.push('/namespace/lab/networkinterfaces')
  expect(entries().every(entry => ['MachineClassList', 'MachinePoolList', 'VolumeClassList', 'VolumePoolList'].includes(entry.name) || entry.params.namespace === 'lab')).toBe(true)
  wrapper.unmount()
})
