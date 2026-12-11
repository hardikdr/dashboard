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
import { nextTick } from 'vue'

import GTableSearch from '@/components/GTableSearch.vue'
import GTableColumnSelection from '@/components/GTableColumnSelection.vue'
import GDataTableFooter from '@/components/GDataTableFooter.vue'

import IMachineList from '@/ironcore/showcase/IMachineList.vue'
import IMachineListRow from '@/ironcore/showcase/IMachineListRow.vue'
import { createMachineList } from '@/ironcore/showcase/fixtures'
import {
  machineFields,
  machineHeaders,
  observedState,
  searchMachines,
  sortMachines,
} from '@/ironcore/showcase/machines'
import { useMachineFixtureStore } from '@/ironcore/showcase/store'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))
const { createVuetifyPlugin } = global.fixtures.helper

describe('Machine domain/search adapter', () => {
  const items = createMachineList('default').items
  it('keeps Kubernetes metadata and desired versus observed facts intact', () => {
    const list = createMachineList('default')
    expect(list.kind).toBe('MachineList')
    expect(list.apiVersion).toBe('compute.ironcore.dev/v1alpha1')
    expect(items[0].metadata).toMatchObject({ namespace: 'default', generation: 2, uid: 'default-machine-001', resourceVersion: '42' })
    expect(machineFields(items[0])).toMatchObject({ power: 'Off', state: 'Running' })
    expect(machineFields(items[2])).toMatchObject({ power: 'On', state: 'Shutdown' })
    expect(items[0].status.observedGeneration).toBe(1)
    expect(items.every(item => !item.spec.kubernetes && !item.spec.provider && !item.status.lastOperation)).toBe(true)
    expect(createMachineList('lab').items).toHaveLength(8)
    expect(() => createMachineList('unknown')).toThrow('Unknown fixture namespace')
  })

  it.each([
    ['STATE:RUNNING power:Off', ['machine-001', 'machine-008']],
    ['name:"machine-001"', ['machine-001']],
    ['"machine"', []],
    ['machine -state:Running -state:Pending', ['machine-003', 'machine-004', 'machine-005', 'machine-006', 'machine-007', 'machine-011', 'machine-012']],
    ['pool:', ['machine-002']],
    ['state:""', ['machine-006']],
    ['state:FutureState', []],
    ['name:machine-001 -pool:"pool-west"', []],
    ['project:default', []],
    ['"machine-001" "default"', ['machine-001']],
    ['class:small power:On', ['machine-002', 'machine-006', 'machine-010']],
  ])('uses original AND/exact/exclusion/qualifier semantics for %s', (query, names) => {
    expect(items.filter(searchMachines(query)).map(item => item.metadata.name)).toEqual(names)
  })

  it('matches escaped quotes and whole multiword values, without mutating the object', () => {
    const item = { metadata: { name: 'Machine "blue" pool' }, spec: {}, status: {} }
    expect(searchMachines('name:"machine ""blue"" pool"')(item)).toBe(true)
    expect(searchMachines('"blue"')(item)).toBe(false)
    expect(item.metadata.name).toBe('Machine "blue" pool')
  })

  it('retains unknown/missing states instead of inferring success', () => {
    expect(observedState(undefined)).toMatchObject({ text: 'Not reported', color: 'unknown' })
    expect(observedState('FutureState')).toMatchObject({ text: 'FutureState', color: 'unknown' })
    expect(searchMachines('state:FutureState')({ metadata: {}, status: { state: 'FutureState' } })).toBe(true)
    expect(observedState('Running').color).toBe('info')
  })

  it('sorts actual domain values, missing values and stable ties with the upstream comparator', () => {
    const original = items.map(item => item.metadata.uid)
    expect(sortMachines(items, [{ key: 'name', order: 'desc' }])[0].metadata.name).toBe('machine-012')
    expect(sortMachines(items, [{ key: 'pool', order: 'asc' }]).at(-1).metadata.name).toBe('machine-002')
    const sorted = sortMachines(items, [{ key: 'power', order: 'asc' }, { key: 'name', order: 'desc' }])
    expect(sorted[0].metadata.name).toBe('machine-012')
    expect(items.map(item => item.metadata.uid)).toEqual(original)
  })
})

describe('Machine fixture store concurrency', () => {
  beforeEach(() => {
    setActivePinia(createPinia()); vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('loads delayed, empty, error and recovered fixtures without service calls', async () => {
    const store = useMachineFixtureStore()
    const pending = store.load('default', 'delayed')
    expect(store.loading).toBe(true)
    expect(store.items).toEqual([])
    await vi.advanceTimersByTimeAsync(800)
    await pending
    expect(store.loading).toBe(false)
    expect(store.items).toHaveLength(12)
    for (const scenario of ['empty', 'error', 'populated']) {
      const pending = store.load('lab', scenario)
      await vi.advanceTimersByTimeAsync(30)
      await pending
      expect(store.loading).toBe(false)
      expect(store.items).toHaveLength(scenario === 'populated' ? 8 : 0)
      expect(Boolean(store.error)).toBe(scenario === 'error')
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('ignores stale async responses after namespace changes and canceled views', async () => {
    const store = useMachineFixtureStore()
    const first = store.load('default', 'delayed')
    const second = store.load('lab')
    await vi.advanceTimersByTimeAsync(30)
    await second
    expect(store.items.every(item => item.metadata.namespace === 'lab')).toBe(true)
    await vi.advanceTimersByTimeAsync(770)
    await first
    expect(store.namespace).toBe('lab')
    expect(store.items).toHaveLength(8)
    const third = store.load('default', 'delayed')
    store.cancel()
    await vi.advanceTimersByTimeAsync(800)
    await third
    expect(store.items).toEqual([])
    expect(store.loading).toBe(false)
  })
})

describe('real Machine virtual-table composition', () => {
  let wrapper, pinia, router
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/namespace/:namespace/machines', name: 'MachineList', component: IMachineList }, { path: '/namespace/:namespace/machines/:name', name: 'MachineItem', component: { template: '<div />' } }] })
  })
  afterEach(() => {
    wrapper?.unmount(); vi.useRealTimers()
  })
  async function settle (ms) {
    await new Promise(resolve => setTimeout(resolve, ms + 30))
    await nextTick()
    await flushPromises()
  }
  async function render (query = '') {
    await router.push('/namespace/default/machines' + query)
    wrapper = mount(IMachineList, {
      attachTo: document.body,
      global: { plugins: [pinia, router, createVuetifyPlugin()], directives: { tooltip: () => {} } },
    })
    await nextTick()
    await settle(40)
    await flushPromises()
    return wrapper
  }

  it('renders actual rows/footer/search/column controls with namespace-aware detail links', async () => {
    await render()
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(12)
    expect(wrapper.findComponent(IMachineListRow).exists()).toBe(true)
    expect(wrapper.findComponent(GTableSearch).exists()).toBe(true)
    expect(wrapper.findComponent(GTableColumnSelection).exists()).toBe(true)
    expect(wrapper.findComponent(GDataTableFooter).text()).toContain('12 Machines')
    expect(wrapper.find('tr[data-machine] a').attributes('href')).toBe('/namespace/default/machines/machine-001')
    expect(wrapper.findAll('tr[data-machine] button')).toEqual([])
    expect(wrapper.find('tr[data-machine]').text()).toContain('Off')
    expect(wrapper.find('tr[data-machine]').text()).toContain('Running')
    expect(wrapper.findAll('tr[data-machine]')[5].text()).toContain('Not reported')
    expect([...pinia._s.keys()]).toEqual(['ironcore-machine-fixtures'])
    const field = wrapper.find('input')
    await field.setValue('state:Running power:Off')
    await settle(300)
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(2)
    expect(wrapper.findComponent(GDataTableFooter).text()).toContain('2 Machines')
    expect(router.resolve(router.options.history.location).query.q).toBe('state:Running power:Off')
    await field.trigger('keyup', { key: 'Escape' })
    await settle(300)
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(12)
  })

  it('renders inherited loading/empty/error feedback and retries real local loading', async () => {
    await render('?fixture=delayed')
    expect(wrapper.text()).toContain('Loading Machines ...')
    await settle(800)
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(12)
    await router.push('/namespace/default/machines?fixture=empty')
    await settle(40)
    expect(wrapper.text()).toContain('No Machines to show')
    await router.push('/namespace/default/machines?fixture=error')
    await settle(40)
    expect(wrapper.find('h2').text()).toBe('Unable to load Machines')
    const retry = wrapper.findAll('button').find(button => button.text().includes('Retry fixtures'))
    await retry.trigger('click')
    await settle(40)
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(12)
  })

  it('keeps raw fields and columns independent of external sorting and namespace selection', async () => {
    await render()
    const store = useMachineFixtureStore()
    store.sortBy = [{ key: 'name', order: 'desc' }]
    await nextTick()
    expect(wrapper.find('tr[data-machine]').attributes('data-machine')).toBe('default-machine-012')
    store.selectedColumns = { namespace: true, pool: false }
    await nextTick()
    expect(wrapper.findAll('thead th').map(th => th.text())).toContain('NAMESPACE')
    expect(wrapper.findAll('thead th').map(th => th.text())).not.toContain('POOL')
    await router.push('/namespace/lab/machines?q=name:machine-001')
    await settle(40)
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(1)
    expect(wrapper.find('tr[data-machine]').text()).toContain('lab')
    store.resetTableSettings()
    await nextTick()
    expect(wrapper.findAll('thead th').map(th => th.text())).toContain('POOL')
    expect(machineHeaders.find(header => header.key === 'namespace').defaultSelected).toBe(false)
  })
})
