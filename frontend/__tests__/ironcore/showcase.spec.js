// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  createPinia,
  setActivePinia,
} from 'pinia'
import {
  createMemoryHistory,
  createRouter,
} from 'vue-router'
import { wcagContrast } from 'culori/fn'

import { useAppStore } from '@/store/app'
import { useLocalStorageStore } from '@/store/localStorage'

import { useApi } from '@/composables/useApi'
import { useCustomColors } from '@/composables/useCustomColors'

import vuetify from '@/plugins/vuetify'
import {
  showcaseConfiguration,
  namespaceContexts,
} from '@/ironcore/showcase/config'
import { useNetworkStore } from '@/ironcore/showcase/networkStore'
import { createMachineRelatedResources } from '@/ironcore/showcase/fixtures'
import { createRoutes } from '@/router/routes'
import {
  registerGlobalBeforeGuards,
  registerGlobalResolveGuards,
  registerGlobalAfterHooks,
} from '@/router'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))

describe('isolated IronCore showcase boundary', () => {
  let pinia
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
  })

  function router () {
    const instance = createRouter({ history: createMemoryHistory(), routes: createRoutes() })
    registerGlobalBeforeGuards(instance)
    registerGlobalResolveGuards(instance)
    registerGlobalAfterHooks(instance)
    return instance
  }

  it('selects only namespace routes and never initializes native domain/auth stores in guards', async () => {
    const instance = router()
    await instance.push('/namespace/lab/machines')
    expect(instance.currentRoute.value.name).toBe('MachineList')
    expect(instance.currentRoute.value.params.namespace).toBe('lab')
    useLocalStorageStore()
    expect([...pinia._s.keys()]).toEqual(['app', 'localStorage'])
    expect(useAppStore().loading).toBe(false)
    expect(useAppStore().ready).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
    expect(namespaceContexts.every(context => !context.spec && !context.metadata)).toBe(true)
  })

  it('clears a failed namespace on a later valid navigation', async () => {
    const instance = router()
    await instance.push('/namespace/unknown/machines')
    expect(useAppStore().routerError.status).toBe(404)
    expect(useAppStore().loading).toBe(false)
    await instance.push('/namespace/default/overview')
    expect(useAppStore().routerError).toBeNull()
    expect(useAppStore().loading).toBe(false)
  })

  it('finishes delayed loading and preserves the most recently committed namespace', async () => {
    vi.useFakeTimers()
    const instance = router()
    await instance.push('/namespace/default/overview')
    const delayed = instance.push('/namespace/lab/machines?bootstrap=delayed')
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore().loading).toBe(true)
    await instance.push('/namespace/default/machines')
    await vi.advanceTimersByTimeAsync(800)
    await delayed
    expect(instance.currentRoute.value.params.namespace).toBe('default')
    expect(useAppStore().loading).toBe(false)
    vi.useRealTimers()
  })

  it('serves local version/config only, with no authentication or Gardener API identity', async () => {
    const api = useApi()
    expect((await api.getInfo()).data).toEqual({ version: '1.86.3 · IronCore fixture showcase' })
    expect((await api.getConfiguration()).data).toBe(showcaseConfiguration)
    expect(api.getShoots).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps the existing brand palette through upstream accessible flat/tonal derivation', async () => {
    await useCustomColors(showcaseConfiguration.themes, vuetify.theme)
    for (const mode of ['light', 'dark']) {
      const colors = vuetify.theme.themes.value[mode].colors
      for (const name of ['primary', 'success', 'warning', 'error', 'info', 'unknown']) {
        expect(colors[name]).toBe(showcaseConfiguration.themes[mode][name])
        expect(wcagContrast(colors['flat-' + name], colors['on-flat-' + name])).toBeGreaterThanOrEqual(4.5)
        expect(colors['tonal-' + name]).toBeTruthy()
      }
      expect(new Set(['success', 'warning', 'error', 'info', 'unknown'].map(name => colors[name])).size).toBe(5)
    }
    expect(showcaseConfiguration.branding.productLogoUrl).toBe('/ironcore-logo.png')
    expect(showcaseConfiguration.branding.productName).toBe('IronCore')
  })
})

it('loads Network fixtures independently and retains delayed, empty and error states', async () => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  const store = useNetworkStore()
  const pending = store.load('lab', 'delayed')
  expect(store.loading).toBe(true)
  await vi.advanceTimersByTimeAsync(800)
  await pending
  expect(store.items).toEqual(createMachineRelatedResources('lab').networks)
  for (const scenario of ['empty', 'error']) {
    const load = store.load('default', scenario)
    await vi.advanceTimersByTimeAsync(30)
    await load
    expect(store.items).toEqual([])
    expect(store.loading).toBe(false)
    expect(!!store.error).toBe(scenario === 'error')
  }
  expect(fetch).not.toHaveBeenCalled()
  vi.useRealTimers()
})
