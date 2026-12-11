// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import {
  mount,
  flushPromises,
} from '@vue/test-utils'
import {
  createRouter,
  createMemoryHistory,
} from 'vue-router'
import {
  createPinia,
  setActivePinia,
} from 'pinia'

import IOverview from '@/ironcore/showcase/IOverview.vue'
import { createShowcaseRoutes } from '@/ironcore/showcase/router'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { listMachines: vi.fn(), listVolumes: vi.fn() } }))
const { createVuetifyPlugin } = global.fixtures.helper
async function page () {
  setActivePinia(createPinia())
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/dev-namespace/overview')
  return { router, wrapper: mount(IOverview, { global: { plugins: [router, createVuetifyPlugin()] } }) }
}
beforeEach(() => {
  setLocalTarget({ id: 'dev', title: 'Dev · Remote Zone', zone: 'dev-zone' })
  localApi.listMachines.mockResolvedValue({ data: { kind: 'MachineList', items: [{}, {}, {}] } })
  localApi.listVolumes.mockResolvedValue({ data: { kind: 'VolumeList', items: [{}, {}, {}] } })
})
it('shows target, namespace and all resource routes with explicitly scoped counts', async () => {
  const { wrapper } = await page(); await flushPromises()
  expect(wrapper.text()).toContain('Dev · Remote Zone'); expect(wrapper.text()).toContain('Namespacedev-namespace')
  expect(wrapper.find('[data-test=machines-count]').text()).toBe('3')
  expect(wrapper.find('[data-test=volumes-count]').text()).toBe('3')
  expect(wrapper.text()).toContain('not a complete storage inventory')
  expect(wrapper.text()).toContain('Authorized Machines in this namespace (dev-zone)')
  expect(wrapper.findAll('a').map(link => link.attributes('href'))).toEqual(['/namespace/dev-namespace/machines', '/machineclasses', '/machinepools', '/namespace/dev-namespace/networkinterfaces', '/namespace/dev-namespace/networks', '/namespace/dev-namespace/volumes', '/volumeclasses', '/volumepools'])
  expect(localApi.listMachines).toHaveBeenCalledExactlyOnceWith('dev-namespace')
  expect(localApi.listVolumes).toHaveBeenCalledExactlyOnceWith('dev-namespace')
  wrapper.unmount()
})
it('shows failures and incomplete data neutrally while preserving real zero counts', async () => {
  localApi.listMachines.mockRejectedValueOnce({ statusCode: 403 })
  localApi.listVolumes.mockResolvedValueOnce({ data: { kind: 'VolumeList', items: [] } })
  const { wrapper, router } = await page(); await flushPromises()
  expect(wrapper.find('[data-test=machines-count]').text()).toBe('Unavailable')
  expect(wrapper.find('[data-test=volumes-count]').text()).toBe('0')
  localApi.listVolumes.mockResolvedValueOnce({ data: { kind: 'VolumeList', items: [], metadata: { continue: 'next' } } })
  await router.push('/namespace/default/overview'); await flushPromises()
  expect(wrapper.find('[data-test=volumes-count]').text()).toBe('Unavailable')
  wrapper.unmount()
})
it('clears counts on target changes and ignores old target replies', async () => {
  let resolveOld
  localApi.listMachines.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  const { wrapper } = await page(); await flushPromises()
  localApi.listMachines.mockResolvedValueOnce({ data: { kind: 'MachineList', items: [] } })
  localApi.listVolumes.mockResolvedValueOnce({ data: { kind: 'VolumeList', items: [] } })
  setLocalTarget({ id: 'local', title: 'Local' }); await flushPromises()
  resolveOld({ data: { kind: 'MachineList', items: [{}, {}, {}] } }); await flushPromises()
  expect(wrapper.text()).toContain('EnvironmentLocal')
  expect(wrapper.find('[data-test=machines-count]').text()).toBe('0')
  expect(wrapper.find('[data-test=volumes-count]').text()).toBe('0')
  wrapper.unmount()
})
