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
  createMemoryHistory,
  createRouter,
} from 'vue-router'
import {
  effectScope,
  reactive,
  nextTick,
  ref,
} from 'vue'
import { load as yamlLoad } from 'js-yaml'

import GLoading from '@/components/GLoading.vue'
import GCopyBtn from '@/components/GCopyBtn.vue'
import GListItem from '@/components/GListItem.vue'

import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import IMachineItem from '@/ironcore/showcase/IMachineItem.vue'
import IMachineList from '@/ironcore/showcase/IMachineList.vue'
import { createMachineList } from '@/ironcore/showcase/fixtures'
import {
  machineAttachments,
  machineClassSummary,
  useMachineDetails,
} from '@/ironcore/showcase/machineDetails'
import {
  createShowcaseRoutes,
  machineItemTabs,
} from '@/ironcore/showcase/router'
import { useMachineYaml } from '@/ironcore/showcase/useMachineYaml'

vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: false }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const { createVuetifyPlugin } = global.fixtures.helper

function plugins (router) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return { plugins: [pinia, ...(router ? [router] : []), createVuetifyPlugin()], directives: { tooltip: () => {} } }
}

describe('Machine overview and references', () => {
  it('renders primary facts through original lists and discloses technical metadata on demand', async () => {
    const machine = createMachineList('default').items[0]
    const wrapper = mount(IMachineDetails, { props: { machine }, global: plugins() })
    expect(wrapper.findComponent(GListItem).exists()).toBe(true)
    for (const text of ['MachineClass', 'standard-medium', 'pool-west', 'Off', 'Running', 'Ready: True', 'default/machine-001-nic', 'default/machine-001-boot', 'Attachment state: Attached']) {
      expect(wrapper.text()).toContain(text)
    }
    expect(wrapper.text()).not.toContain('FixtureReported')
    expect(wrapper.text()).not.toContain('Resource version')
    expect(wrapper.text()).not.toContain('Observed generation')
    expect(wrapper.text()).not.toContain('showcase.ironcore.dev/fixture: true')
    const toggle = wrapper.find('[data-test="advanced-machine-details"] button')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-expanded')).toBe('true')
    for (const text of ['UID', 'Resource version', 'Observed generation', 'showcase.ironcore.dev/fixture: true', 'Owner references', 'Finalizers']) {
      expect(wrapper.text()).toContain(text)
    }
    expect(wrapper.findAllComponents(GCopyBtn)).toHaveLength(2) // Name + namespace copy; no operations.
    wrapper.unmount()
  })

  it('handles omitted metadata/spec/status and optional empty attachments without inventing facts', () => {
    const wrapper = mount(IMachineDetails, { props: { machine: { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', futureField: { enabled: true } } }, global: plugins() })
    expect(wrapper.text()).toContain('Not reported')
    expect(wrapper.text()).toContain('No conditions reported')
    expect(wrapper.text()).toContain('No NetworkInterface attachments reported')
    expect(wrapper.text()).toContain('No Volume attachments reported')
    expect(wrapper.text()).not.toContain('undefined')
    expect(wrapper.text()).not.toContain('Healthy')
    wrapper.unmount()
  })

  it('joins slots by name while preserving reordered, pending and status-only references', () => {
    const machine = { spec: { volumes: [{ name: 'first', volumeRef: { name: 'desired' }, device: 'oda' }, { name: 'local', localDisk: { image: 'https://images.example.test/linux.raw', sizeLimit: '20Gi' } }] }, status: { volumes: [{ name: 'removed', volumeRef: { name: 'old' }, state: 'FutureAttachment' }, { name: 'first', volumeRef: { name: 'observed' }, state: 'Pending' }] } }
    const before = JSON.stringify(machine)
    expect(machineAttachments(machine, 'volumes', 'volumeRef')).toMatchObject([
      { name: 'first', desiredRef: 'desired', observedRef: 'observed', state: 'Pending', device: 'oda' },
      { name: 'local', image: 'https://images.example.test/linux.raw', size: '20Gi', state: undefined, source: 'Local disk' },
      { name: 'removed', observedRef: 'old', state: 'FutureAttachment', source: 'Status only' },
    ])
    expect(JSON.stringify(machine)).toBe(before)
  })

  it('reads embedded ephemeral templates without guessing referenced object data', () => {
    const machine = { spec: { networkInterfaces: [{ name: 'nic', ephemeral: { networkInterfaceTemplate: { spec: { networkRef: { name: 'blue' } } } } }], volumes: [{ name: 'os', ephemeral: { volumeTemplate: { spec: { dataSource: { osImage: { image: 'example-image' } } } } } }] } }
    expect(machineAttachments(machine, 'networkInterfaces', 'networkInterfaceRef')[0]).toMatchObject({ network: 'blue', source: 'Ephemeral', state: undefined })
    expect(machineAttachments(machine, 'volumes', 'volumeRef')[0].image).toBe('example-image')
  })
})

describe('Machine fixture loading identity and concurrency', () => {
  let scope, route, details
  beforeEach(() => {
    vi.useFakeTimers()
    route = reactive({ name: 'MachineItem', params: { namespace: 'default', name: 'machine-001' }, query: {} })
    scope = effectScope()
    details = scope.run(() => useMachineDetails(route))
  })
  afterEach(() => {
    scope.stop(); vi.useRealTimers()
  })

  it('loads by namespace and name, clears old data and rejects late loads after navigation/disposal', async () => {
    expect(details.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(30)
    expect(details.machine.value.metadata.uid).toBe('default-machine-001')
    expect(details.relatedResources.value.volumes[0].metadata.namespace).toBe('default')
    route.query.fixture = 'delayed'
    await nextTick()
    expect(details.machine.value).toBeNull()
    expect(details.relatedResources.value).toEqual({})
    route.params.namespace = 'lab'; route.query.fixture = undefined
    await nextTick(); await vi.advanceTimersByTimeAsync(30)
    expect(details.machine.value.metadata.uid).toBe('lab-machine-001')
    expect(details.relatedResources.value.networkInterfaces[0].metadata.namespace).toBe('lab')
    await vi.advanceTimersByTimeAsync(800)
    expect(details.machine.value.metadata.uid).toBe('lab-machine-001')
    route.params.name = 'machine-002'; route.query.fixture = 'delayed'
    await nextTick(); scope.stop(); await vi.advanceTimersByTimeAsync(800)
    expect(details.machine.value).toBeNull()
  })

  it('reports missing/empty fixtures and supports error retry', async () => {
    route.params.name = 'missing'
    await nextTick(); await vi.advanceTimersByTimeAsync(30)
    expect(details.error.value).toMatchObject({ code: 404, message: expect.stringContaining('default/missing') })
    route.params.name = 'machine-001'; route.query.fixture = 'empty'
    await nextTick(); await vi.advanceTimersByTimeAsync(30)
    expect(details.error.value.code).toBe(404)
    route.query.fixture = 'error'
    await nextTick(); await vi.advanceTimersByTimeAsync(30)
    expect(details.error.value.code).toBe(500)
    const retry = details.retry()
    expect(details.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(30); await retry
    expect(details.error.value).toBeNull()
    expect(details.machine.value.metadata.name).toBe('machine-001')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('actual list/detail route composition', () => {
  let wrapper, router
  beforeEach(async () => {
    // Use actual route definitions, keeping the shell in browser tests.
    const children = createShowcaseRoutes()[1].children.filter(route => route.name?.startsWith('Machine') || route.name?.startsWith('NetworkInterface'))
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/namespace/:namespace/networks/:name', name: 'NetworkItem', component: { template: '<div />' } }, { path: '/namespace/:namespace/volumes/:name', name: 'VolumeItem', component: { template: '<div />' } }, { path: '/machinepools/:name', name: 'MachinePoolItem', component: { template: '<div />' } }, { path: '/machineclasses/:name', name: 'MachineClassItem', component: { template: '<div />' } }, ...children.map(route => ({ ...route, path: '/namespace/:namespace/' + route.path, ...(route.name.startsWith('Machine') ? { component: route.name === 'MachineList' ? IMachineList : IMachineItem } : {}) }))] })
  })
  afterEach(() => wrapper?.unmount())
  async function settle () {
    await new Promise(resolve => setTimeout(resolve, 70)); await flushPromises()
  }
  async function render (path) {
    await router.push(path)
    wrapper = mount({ template: '<router-view />' }, { global: plugins(router), attachTo: document.body })
    await settle()
  }
  it('navigates from a Machine link and browser history returns to the list and identity', async () => {
    await render('/namespace/lab/machines')
    await wrapper.find('tr[data-machine] a').trigger('click'); await settle()
    expect(router.currentRoute.value.fullPath).toBe('/namespace/lab/machines/machine-001')
    expect(wrapper.text()).toContain('lab/machine-001-boot')
    router.back(); await settle()
    expect(wrapper.findAll('tr[data-machine]')).toHaveLength(8)
    router.forward(); await settle()
    expect(wrapper.text()).toContain('lab/machine-001-nic')
  })
  it('keeps the many-fixture identity available in direct details', async () => {
    await render('/namespace/default/machines/machine-160?fixture=many')
    expect(wrapper.text()).toContain('machine-160')
    expect(wrapper.text()).toContain('default/machine-160-boot')
  })
  it('supports direct detail identity, Gardener tab/breadcrumb contracts, missing and retry states', async () => {
    await render('/namespace/default/machines/machine-002')
    expect(wrapper.text()).toContain('Attachment state: Pending')
    const current = router.currentRoute.value
    expect(machineItemTabs(current)[1].to).toMatchObject({ name: 'MachineItemYaml', params: { namespace: 'default', name: 'machine-002' } })
    expect(current.meta.breadcrumbs(current)[0].to).toMatchObject({ name: 'MachineList', params: { namespace: 'default' } })
    await router.push('/namespace/default/machines/missing'); await settle()
    expect(wrapper.find('h2').text()).toBe('Not Found')
    await wrapper.find('button').trigger('click'); await settle()
    expect(router.currentRoute.value.name).toBe('MachineList')
    await router.push('/namespace/default/machines/machine-001?fixture=delayed'); await nextTick()
    expect(wrapper.findComponent(GLoading).props('modelValue')).toBe(true)
    await router.push('/namespace/default/machines/machine-001?fixture=error'); await settle()
    await wrapper.find('button').trigger('click'); await settle()
    expect(wrapper.text()).toContain('default/machine-001-boot')
  })
})

describe('Gardener YAML editor adapter', () => {
  let scope, editor, machine, instance
  beforeEach(() => {
    setActivePinia(createPinia())
    instance = { destroy: vi.fn(), getDocValue: vi.fn(), setDocValue: vi.fn(), focus: vi.fn(), undo: vi.fn(), redo: vi.fn(), dispatchThemeEffect: vi.fn(), dispatchWhitespaceEffect: vi.fn() }
    cm.useCodemirror.mockReset().mockReturnValue(instance)
    machine = ref({ ...createMachineList('default').items[0], unknownTopLevel: { list: [1, false, 'a: b'] } })
    scope = effectScope()
    editor = scope.run(() => useMachineYaml(machine, { theme: { global: { current: ref({ dark: false }) } }, logger: { error: vi.fn() }, localStorageStore: reactive({ renderEditorWhitespaces: false }) }))
  })
  afterEach(() => {
    editor.destroyEditor(); scope.stop()
  })
  it('serializes the whole object with managed/unknown fields through original CodeMirror as read-only', async () => {
    await editor.loadEditor(document.createElement('div'))
    const options = cm.useCodemirror.mock.calls[0][1]
    expect(yamlLoad(options.doc)).toEqual(machine.value)
    expect(options.readOnly).toBe(true)
    expect(options.schemaDefinition.value).toBeNull()
    expect(editor.filename.value).toBe('machine--machine-001.yaml')
    expect(editor.ready.value).toBe(true)
    options.onDocChanged({ modified: false, undoDepth: 0, redoDepth: 0 })
    expect(editor.clean.value).toBe(true)
    machine.value = createMachineList('lab').items[1]
    await nextTick()
    expect(yamlLoad(instance.setDocValue.mock.calls[0][0])).toEqual(machine.value)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('preserves a complete cluster-scoped MachineClass through the unchanged YAML editor', async () => {
    machine.value = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 'shared', managedFields: [{ manager: 'api' }] }, capabilities: { cpu: '2', memory: '16Gi', 'example.dev/gpu': '1' }, unknown: { retained: true } }
    await editor.loadEditor(document.createElement('div'))
    const options = cm.useCodemirror.mock.calls[0][1]
    expect(yamlLoad(options.doc)).toEqual(machine.value)
    expect(options.readOnly).toBe(true)
    expect(yamlLoad(options.doc).metadata.namespace).toBeUndefined()
  })
  it('preserves a complete cluster-scoped MachinePool through the unchanged YAML editor', async () => {
    machine.value = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: 'shared', managedFields: [{ manager: 'api' }] }, status: { capacity: { 'class/small': '3' }, allocatable: { 'class/small': '2' }, availableMachineClasses: [{ name: 'reported' }] }, unknown: { retained: true } }
    await editor.loadEditor(document.createElement('div'))
    const options = cm.useCodemirror.mock.calls[0][1]
    expect(yamlLoad(options.doc)).toEqual(machine.value)
    expect(options.readOnly).toBe(true)
    expect(yamlLoad(options.doc).metadata.namespace).toBeUndefined()
  })
  it('provides recoverable editor initialization errors and avoids mounting after disposal', async () => {
    cm.useCodemirror.mockImplementationOnce(() => {
      throw new Error('import failed')
    })
    await editor.loadEditor(document.createElement('div'))
    expect(editor.error.value).toContain('could not be loaded')
    await editor.loadEditor(document.createElement('div'))
    expect(editor.error.value).toBeNull()
    expect(editor.ready.value).toBe(true)
    const pending = editor.loadEditor(document.createElement('div'))
    editor.destroyEditor()
    const calls = cm.useCodemirror.mock.calls.length
    await pending
    expect(cm.useCodemirror).toHaveBeenCalledTimes(calls)
  })
})

describe('MachineClass presentation', () => {
  it.each([
    [{ cpu: '2', memory: '2Gi' }, '2 vCPU · 2 GiB'],
    [{ cpu: '1500m', memory: '512Mi' }, '1.5 vCPU · 0.5 GiB'],
    [{ cpu: 2, memory: '2048Mi' }, '2 vCPU · 2 GiB'],
    [{ cpu: '0', memory: '0Gi' }, '0 vCPU · 0 GiB'],
    [{ memory: '2147483648' }, 'Memory: 2147483648'], // Unitless Kubernetes memory is bytes, not Gardener's GB default.
    [{ cpu: 'future-quantity', memory: '2G' }, 'CPU: future-quantity · Memory: 2G'],
    [{ cpu: '1.2.3', memory: '1.2.3Gi' }, 'CPU: 1.2.3 · Memory: 1.2.3Gi'],
    [undefined, 'CPU and memory not reported'],
    [null, 'CPU and memory not reported'],
  ])('formats API capabilities %s without fabricated or rounded fallback values', (capabilities, expected) => {
    expect(machineClassSummary(capabilities)).toBe(expected)
  })
  it('shows actual Machine image and compact class resources while preserving all API data', () => {
    const machine = { ...createMachineList('default').items[0], spec: { image: 'ghcr.io/example/os:tag', machineClassRef: { name: 'small' }, machinePoolRef: { name: 'pool' }, power: 'Off' } }
    const related = { machineClasses: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 'small' }, capabilities: { cpu: '2', memory: '2Gi', 'example.dev/accelerator': '1' } }], machinePools: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: 'pool' }, status: { state: 'Ready', allocatable: { 'class/machine.small': '3' } } }] }
    const before = JSON.stringify({ machine, related })
    const wrapper = mount(IMachineDetails, { props: { machine, relatedResources: related }, global: plugins() })
    for (const text of ['ghcr.io/example/os:tag', 'small', 'pool', '2 vCPU · 2 GiB', 'Desired power', 'Off', 'Running']) {
      expect(wrapper.text()).toContain(text)
    }
    expect(wrapper.text()).not.toMatch(/Class capabilities|Pool state|Pool allocatable|example.dev\/accelerator/)
    expect(JSON.stringify({ machine, related })).toBe(before)
    wrapper.unmount()
  })
  it('does not infer an image or class size from references or Machine state', () => {
    const wrapper = mount(IMachineDetails, { props: { machine: createMachineList('default').items[0] }, global: plugins() })
    expect(wrapper.text()).not.toContain('Image')
    expect(wrapper.text()).not.toMatch(/vCPU|GiB/)
    wrapper.unmount()
  })
})

describe('authorized related-resource navigation', () => {
  const machine = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'dev-namespace', name: 'm', uid: 'm-uid' }, spec: { machineClassRef: { name: 'small' }, machinePoolRef: { name: 'pool' }, volumes: [{ name: 'root', ephemeral: { volumeTemplate: { spec: {} } } }], networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'nic' } }] }, status: { volumes: [{ name: 'root', volumeRef: { name: 'root' }, state: 'Attached' }] } }
  const volume = { apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'Volume', metadata: { namespace: 'dev-namespace', name: 'm-root', uid: 'v-uid', annotations: { 'common.ironcore.dev/ephemeral-managed-by': 'ephemeral-manager' }, ownerReferences: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', controller: true, name: 'm', uid: 'm-uid' }] }, spec: { claimRef: { name: 'm', uid: 'm-uid' }, volumeClassRef: { name: 'storage-class' }, volumePoolRef: { name: 'storage-pool' } } }
  const related = () => ({ volumes: [structuredClone(volume)], networkInterfaces: [{ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkInterface', metadata: { namespace: 'dev-namespace', name: 'nic' }, spec: { machineRef: { name: 'm', uid: 'm-uid' }, networkRef: { name: 'network' } } }], networks: [{ apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'Network', metadata: { namespace: 'dev-namespace', name: 'network' } }], machineClasses: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 'small' } }], machinePools: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: 'pool' } }] })
  async function render (resources) {
    const router = createRouter({ history: createMemoryHistory(),
      routes: [
        { path: '/machineclasses/:name', name: 'MachineClassItem', component: { template: '<div />' } },
        { path: '/machinepools/:name', name: 'MachinePoolItem', component: { template: '<div />' } },
        ...['Volume', 'NetworkInterface', 'Network'].map(kind => ({ path: '/namespace/:namespace/' + kind.toLowerCase() + 's/:name', name: kind + 'Item', component: { template: '<div />' } })),
        { path: '/', component: { template: '<div />' } },
      ] })
    await router.push('/?fixture=populated')
    const wrapper = mount(IMachineDetails, { props: { machine, relatedResources: resources }, global: plugins(router) })
    return { wrapper, router }
  }
  it('links verified MachineClass, MachinePool, NIC, Network and actual owned Volume routes', async () => {
    const { wrapper, router } = await render(related())
    const links = wrapper.findAll('a').map(link => link.attributes('href'))
    expect(links).toEqual(expect.arrayContaining(['/machineclasses/small', '/machinepools/pool', '/namespace/dev-namespace/networkinterfaces/nic?fixture=populated', '/namespace/dev-namespace/networks/network?fixture=populated', '/namespace/dev-namespace/volumes/m-root?fixture=populated']))
    expect(links).not.toContain('/namespace/dev-namespace/volumes/root?fixture=populated')
    await wrapper.find('a[href*="volumes/m-root"]').trigger('click'); await flushPromises()
    expect(router.currentRoute.value).toMatchObject({ name: 'VolumeItem', params: { namespace: 'dev-namespace', name: 'm-root' } })
    wrapper.unmount()
  })
  it.each(['missing', 'namespace', 'owner-uid', 'claim-uid', 'provenance'])('keeps %s Volume relationships non-clickable', async mode => {
    const resources = related()
    if (mode === 'missing') {
      resources.volumes = []
    }
    if (mode === 'namespace') {
      resources.volumes[0].metadata.namespace = 'other'
    }
    if (mode === 'owner-uid') {
      resources.volumes[0].metadata.ownerReferences[0].uid = 'replacement'
    }
    if (mode === 'claim-uid') {
      resources.volumes[0].spec.claimRef.uid = 'replacement'
    }
    if (mode === 'provenance') {
      resources.volumes[0].metadata.annotations = {}
    }
    const { wrapper } = await render(resources)
    expect(wrapper.find('a[href*="volumes/"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('suppresses denied/missing catalogs and conflicting NIC/Network links while retaining references', async () => {
    const resources = related()
    resources.machineClasses = []; resources.machinePools = []; resources.volumes = []
    resources.errors = { volumes: { code: 403, message: 'Access denied' } }
    resources.networkInterfaces[0].spec.machineRef.uid = 'other'
    const { wrapper } = await render(resources)
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(wrapper.text()).toContain('Access denied')
    expect(wrapper.text()).toContain('claim does not match')
    wrapper.unmount()
  })
  it('checks explicit Volume claim identity and uses the observed reference without substituting desired facts', () => {
    const value = { ...machine, spec: { volumes: [{ name: 'root', volumeRef: { name: 'desired-volume' } }] }, status: { volumes: [{ name: 'root', volumeRef: { name: 'actual-volume' } }] } }
    const actual = { ...volume, metadata: { namespace: 'dev-namespace', name: 'actual-volume' } }
    expect(machineAttachments(value, 'volumes', 'volumeRef', [actual])[0]).toMatchObject({ reference: 'actual-volume', desiredRef: 'desired-volume', resource: actual })
    actual.spec = { claimRef: { name: 'm', uid: 'other' } }
    expect(machineAttachments(value, 'volumes', 'volumeRef', [actual])[0]).toMatchObject({ identityConflict: true, resource: undefined })
  })
})
