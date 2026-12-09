// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { shallowMount } from '@vue/test-utils'
import {
  createPinia,
  setActivePinia,
} from 'pinia'
import {
  createMemoryHistory,
  createRouter,
} from 'vue-router'

import { useAppStore } from '@/store/app'

import GDefault from '@/layouts/GDefault.vue'

import IEnvironmentSelection from '@/ironcore/showcase/IEnvironmentSelection.vue'
import ILocalLogin from '@/ironcore/showcase/ILocalLogin.vue'
import {
  currentEnvironment,
  selectEnvironment,
  verifyEnvironment,
  loginRedirect,
} from '@/ironcore/showcase/environments'
import { localApi } from '@/ironcore/showcase/localApi'
import {
  createShowcaseRoutes,
  createShowcaseBeforeGuards,
} from '@/ironcore/showcase/router'
import { namespaceContexts } from '@/ironcore/showcase/config'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { getTarget: vi.fn(), login: vi.fn() } }))
vi.mock('@/ironcore/showcase/environments', async importOriginal => ({
  ...await importOriginal(),
  currentEnvironment: vi.fn(() => ({ id: 'dev', title: 'Dev · Remote Zone' })),
}))
beforeEach(() => setActivePinia(createPinia()))

it.each([
  ['local', 'http://127.0.0.1:8447', 'http://127.0.0.1:8446/'],
  ['dev', 'http://127.0.0.1:8446', 'http://127.0.0.1:8447/'],
])('replaces the document for %s with no resource, namespace, search or fragment transfer', (id, origin, destination) => {
  const location = { origin, pathname: '/machinepools/old/yaml', search: '?search=private', hash: '#old', replace: vi.fn() }
  selectEnvironment(id, location)
  expect(location.replace).toHaveBeenCalledExactlyOnceWith(destination)
})
it.each(['dev-zone', 'https://example.org', '../dev', 'dev?token=secret', '3032', undefined])('rejects unconfigured client target %s', id => {
  const location = { origin: 'http://127.0.0.1:8446', replace: vi.fn() }
  expect(() => selectEnvironment(id, location)).toThrow('not configured')
  expect(location.replace).not.toHaveBeenCalled()
})
it('does not reload the selected environment and rejects unknown application origins and mismatched backend identity', () => {
  const location = { origin: 'http://127.0.0.1:8446', replace: vi.fn() }
  selectEnvironment('local', location)
  expect(location.replace).not.toHaveBeenCalled()
  expect(() => selectEnvironment('dev', { ...location, origin: 'http://localhost:8446' })).toThrow()
  expect(() => verifyEnvironment({ id: 'dev' }, location.origin)).toThrow('disagree')
  expect(() => verifyEnvironment({ id: 'local' }, location.origin)).not.toThrow()
})
it.each([['local', 'default'], ['dev', 'dev-namespace']])('authenticates and discovers the %s namespace on fresh navigation', async (id, namespace) => {
  localApi.getTarget.mockResolvedValue({ data: { id, title: id, namespaces: [namespace] } })
  const [guard] = createShowcaseBeforeGuards()
  expect(await guard({ name: 'EnvironmentHome', meta: { namespaced: false } })).toEqual({ name: 'Overview', params: { namespace } })
  expect(namespaceContexts.map(context => context.name)).toEqual([namespace])
  expect(await guard({ name: 'MachinePoolList', meta: { namespaced: false } })).toBeUndefined()
  expect(useAppStore().routerError).toBeNull()
  await guard({ name: 'MachineList', params: { namespace: 'previous-target' }, meta: { namespaced: true } })
  expect(useAppStore().routerError).toBeTruthy()
})
it('keeps authentication failures and unavailable targets behind the destination boundary', async () => {
  const [guard] = createShowcaseBeforeGuards()
  localApi.getTarget.mockRejectedValue({ statusCode: 401 })
  expect(await guard({ name: 'EnvironmentHome', fullPath: '/' })).toEqual({ name: 'LocalLogin', query: { redirect: '/' } })
  localApi.getTarget.mockRejectedValue({ statusCode: 503, message: 'Unavailable' })
  await guard({ name: 'MachinePoolList', fullPath: '/machinepools', meta: { namespaced: false } })
  expect(useAppStore().routerError).toBeTruthy()
})
it('preserves recognized namespace and cluster detail/YAML deep links after independent login', () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  for (const path of ['/namespace/dev-namespace/machines/real/yaml', '/namespace/default/networks/blue', '/machineclasses/small/yaml', '/machinepools/pool/yaml']) {
    expect(loginRedirect(path, router)).toBe(path)
  }
  for (const path of ['https://example.org', '//example.org', '/local-login', '/api/user/kubeconfig', '/unconfigured', undefined]) {
    expect(loginRedirect(path, router)).toBe('/')
  }
})
it('uses the active Gardener menu pattern and keeps selection separate from namespace', () => {
  const slot = { template: '<div><slot /></div>' }
  const wrapper = shallowMount(IEnvironmentSelection, {
    global: {
      plugins: [global.fixtures.helper.createVuetifyPlugin()],
      stubs: { VBtn: slot, VMenu: slot, VCard: slot, VList: slot, VListItem: { name: 'VListItem', props: ['active', 'appendIcon'], ...slot }, VListItemTitle: slot },
    },
  })
  expect(wrapper.text()).toContain('Dev · Remote Zone')
  expect(wrapper.findAllComponents({ name: 'VListItem' }).map(item => item.props('active'))).toEqual([false, true])
  expect(wrapper.findAllComponents({ name: 'VListItem' })[1].props('appendIcon')).toBe('mdi-check')
  expect(wrapper.text()).not.toContain('Namespace')
  wrapper.unmount()
})
it('retains the environment selector and reports a failed login without redirecting', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/local-login')
  const slot = { template: '<div><slot /></div>' }
  const wrapper = shallowMount(ILocalLogin, { global: {
    plugins: [router, global.fixtures.helper.createVuetifyPlugin()],
    stubs: { VApp: slot, VMain: slot, VSheet: slot, VForm: { name: 'VForm', ...slot } },
  } })
  const replace = vi.spyOn(router, 'replace')
  localApi.login.mockRejectedValue({ statusCode: 401, response: { data: { message: 'Invalid login key' } } })
  await wrapper.findComponent({ name: 'VForm' }).vm.$emit('submit', { preventDefault () {} })
  await Promise.resolve()
  expect(replace).not.toHaveBeenCalled()
  expect(wrapper.findComponent({ name: 'VTextField' }).props('errorMessages')).toBe('Invalid login key')
  expect(wrapper.findComponent(IEnvironmentSelection).exists()).toBe(true)
  expect(currentEnvironment).toHaveBeenCalled()
  wrapper.unmount()
})

it('keeps switching available when the destination backend cannot bootstrap', () => {
  useAppStore().setRouterError({ status: 503, message: 'Unavailable' })
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  const wrapper = shallowMount(GDefault, { global: {
    plugins: [router, global.fixtures.helper.createVuetifyPlugin()],
    stubs: { VApp: { template: '<div><slot /></div>' }, VMain: { template: '<div><slot /></div>' } },
  } })
  expect(wrapper.findComponent(IEnvironmentSelection).exists()).toBe(true)
  expect(wrapper.findComponent({ name: 'GMainContent' }).exists()).toBe(false)
  wrapper.unmount()
})
