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
import { load } from 'js-yaml'
import { effectScope } from 'vue'

import GMessage from '@/components/GMessage.vue'

import IResourceEditor from '@/ironcore/showcase/IResourceEditor.vue'
import IResourceActions from '@/ironcore/showcase/IResourceActions.vue'
import ILocalReauthentication from '@/ironcore/showcase/ILocalReauthentication.vue'
import { localTarget } from '@/ironcore/showcase/target'
import { useNetworkInterfaceDetails } from '@/ironcore/showcase/networkInterfaceDetails'
import { useVolumeDetails } from '@/ironcore/showcase/volumeDetails'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const api = vi.hoisted(() => ({ resourceLifecycle: vi.fn(), getTarget: vi.fn(), getMachine: vi.fn(), login: vi.fn(), getNetworkInterface: vi.fn(), getVolume: vi.fn() }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: api }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('@/components/dialogs/GConfirmDialog.vue', () => ({ default: { template: '<div />', methods: { waitForConfirmation: confirm } } }))
const { createVuetifyPlugin } = global.fixtures.helper
let wrapper, router, doc, onChange, kind, value
const machineName = 'dashboard-dev-e2e-unit-1'
const nameFor = kind => machineName + (kind === 'Volume' ? '-volume' : '-nic')
async function setup (nextKind = 'NetworkInterface', editing = false, actions = false) {
  kind = nextKind
  value = { apiVersion: (kind === 'Volume' ? 'storage' : 'networking') + '.ironcore.dev/v1alpha1', kind, metadata: { name: nameFor(kind), namespace: 'default', uid: 'resource-uid', resourceVersion: '1' }, spec: kind === 'Volume' ? { volumeClassRef: { name: 'class' }, volumePoolRef: { name: 'pool' }, resources: { storage: '1Gi' } } : { networkRef: { name: 'network' }, ipFamilies: ['IPv4'], ips: [{ value: '192.0.2.10' }] }, status: { state: 'Available' } }
  if (editing || actions) {
    localTarget.value.machineLifecycle.resources.push({ kind, name: nameFor(kind), receipt: { namespace: 'default', name: nameFor(kind), uid: 'resource-uid' } })
  }
  router = createRouter({ history: createMemoryHistory(),
    routes: [
      ...['NetworkInterface', 'Volume'].flatMap(kind => [
        { path: '/namespace/:namespace/' + kind + '/new', name: kind + 'Create', component: { template: '<div />' } },
        { path: '/namespace/:namespace/' + kind + '/:name/edit', name: kind + 'Edit', component: { template: '<div />' } },
        { path: '/namespace/:namespace/' + kind + '/:name', name: kind + 'Item', component: { template: '<div />' } },
        { path: '/namespace/:namespace/' + kind, name: kind + 'List', component: { template: '<div />' } },
      ]),
      { path: '/namespace/:namespace/machines/:name', name: 'MachineItem', component: { template: '<div />' } },
    ] })
  let page = editing ? 'Edit' : 'Create'
  if (actions) {
    page = 'Item'
  }
  await router.push({ name: kind + page, params: { namespace: 'default', ...(editing || actions ? { name: nameFor(kind) } : {}) } })
  wrapper = mount(actions ? IResourceActions : IResourceEditor, { props: actions ? { kind, resource: value } : { kind }, global: { plugins: [createVuetifyPlugin(), createPinia(), router], provide: { logger: { error: vi.fn() } } } })
  await flushPromises()
}
function button (text) {
  return wrapper.findAll('button').find(button => button.text().includes(text))
}
beforeEach(() => {
  setActivePinia(createPinia())
  localTarget.value = { id: 'local', title: 'Local · IronCore-in-a-Box', machineLifecycle: { enabled: true, development: true, resources: [{ kind: 'Machine', name: machineName, receipt: { namespace: 'default', name: machineName, uid: 'machine-uid' } }] } }
  cm.useCodemirror.mockImplementation((element, options) => {
    doc = options.doc; onChange = options.onDocChanged
    return { getDocValue: () => doc,
      setDocValue: value => {
        doc = value
      },
      updateDocValue: value => {
        doc = value; onChange({ modified: true, undoDepth: 1, redoDepth: 0 })
      },
      destroy: vi.fn(),
      focus: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      clearDocHistory: vi.fn(),
      dispatchReadOnlyEffect: vi.fn(),
      dispatchWhitespaceEffect: vi.fn(),
      dispatchThemeEffect: vi.fn() }
  })
  confirm.mockReset().mockResolvedValue(true)
  api.getTarget.mockReset().mockResolvedValue({ data: localTarget.value })
  api.login.mockReset().mockResolvedValue({ data: { target: 'local' } })
  api.getMachine.mockReset().mockResolvedValue({ data: { metadata: { namespace: 'default', name: machineName, uid: 'machine-uid', resourceVersion: '7' } } })
  api.resourceLifecycle.mockReset().mockImplementation(async (namespace, resource, suffix) => {
    if (suffix === 'configuration') {
      return { data: { names: [nameFor(kind)], networkNames: ['network'], volumeClassNames: ['class'], volumePoolNames: ['pool'] } }
    }
    if (suffix.endsWith('/observe')) {
      return { data: { phase: 'present', resource: value } }
    }
    if (suffix === 'validate' || suffix.endsWith('/validate-edit')) {
      return { data: { admissionValidated: true } }
    }
    if (suffix === 'create' || suffix.endsWith('/save')) {
      return { data: { accepted: true, resource: value } }
    }
    if (suffix.endsWith('/delete')) {
      return { data: { phase: 'deletion-requested', runtimeCleanupVerified: false } }
    }
    return { data: { accepted: true, runtimeVerified: false } }
  })
})
afterEach(() => wrapper?.unmount())
it.each(['NetworkInterface', 'Volume'])('retains %s lifecycle controls through Local refresh and clears stale data on failure', async kind => {
  await setup(kind, false, true)
  const get = kind === 'Volume' ? api.getVolume : api.getNetworkInterface
  get.mockReset().mockResolvedValue({ data: value })
  const scope = effectScope()
  try {
    const details = scope.run(() => (kind === 'Volume' ? useVolumeDetails : useNetworkInterfaceDetails)({ name: kind + 'Item', params: value.metadata, query: {} }))
    const resource = kind === 'Volume' ? details.volume : details.networkInterface
    await flushPromises()
    let finish
    get.mockImplementationOnce(() => new Promise(resolve => {
      finish = resolve
    }))
    const pending = details.retry()
    expect(resource.value.metadata.uid).toBe('resource-uid')
    expect(details.loading.value).toBe(true)
    finish({ data: { ...value, status: { state: 'Pending' } } }); await pending
    expect(resource.value.status.state).toBe('Pending')
    get.mockRejectedValueOnce({ statusCode: 404, message: 'NotFound' })
    await details.retry()
    expect(resource.value).toBeNull()
    expect(details.error.value.code).toBe(404)
  } finally {
    scope.stop()
  }
})
it.each(['NetworkInterface', 'Volume'])('renders Gardener Overview/YAML and validates before typed confirmation for %s', async kind => {
  await setup(kind)
  expect(load(doc).kind).toBe(kind)
  expect(wrapper.text()).toContain('Overview')
  expect(wrapper.text()).toContain('YAML')
  expect(button('Create').attributes('disabled')).toBeDefined()
  await button('Review & validate').trigger('click'); await flushPromises()
  await button('Create').trigger('click'); await flushPromises()
  expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ confirmValue: nameFor(kind) }))
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(kind + 'Item'))
})
it.each(['NetworkInterface', 'Volume'])('retains complete edit YAML and validates current version for %s', async kind => {
  await setup(kind, true)
  expect(load(doc).metadata.resourceVersion).toBe('1')
  await button('Review & validate').trigger('click'); await flushPromises()
  await button('Save').trigger('click'); await flushPromises()
  expect(api.resourceLifecycle).toHaveBeenCalledWith('default', kind === 'Volume' ? 'volumes' : 'networkinterfaces', nameFor(kind) + '/save', { yaml: doc })
})
it('synchronizes literal IP form changes with YAML, retaining invalid YAML and invalidating validation', async () => {
  await setup()
  const field = wrapper.findAllComponents({ name: 'VTextField' }).find(field => field.props('label') === 'IPv4 address')
  field.vm.$emit('update:modelValue', '192.0.2.22'); await flushPromises()
  expect(load(doc).spec.ips[0].value).toBe('192.0.2.22')
  doc = 'spec: ['; onChange({ modified: true, undoDepth: 2, redoDepth: 0 }); await flushPromises()
  expect(wrapper.text()).toContain('Correct the retained document in YAML')
  expect(button('Create').attributes('disabled')).toBeDefined()
})
it('preserves an unpersisted draft on session failure and never retries', async () => {
  await setup('Volume')
  api.resourceLifecycle.mockRejectedValue({ statusCode: 401, response: { data: { message: 'Sign in to the local dashboard' } } })
  const before = doc
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(doc).toBe(before)
  expect(wrapper.findComponent(GMessage).props('detailedMessage')).toContain('Sign in to the local dashboard')
  expect(wrapper.findComponent(ILocalReauthentication).props('modelValue')).toBe(true)
  expect(api.resourceLifecycle.mock.calls.filter(call => call[2] === 'validate')).toHaveLength(1)
})
it('blocks Dev workflows before acquiring proposal or mutation data', async () => {
  localTarget.value = { id: 'dev', machineLifecycle: { development: true } }
  await setup()
  expect(wrapper.text()).toContain('requires explicitly enabled Local development mode')
  expect(api.resourceLifecycle).not.toHaveBeenCalled()
})
it('cancels final creation when the target changes during confirmation', async () => {
  await setup()
  await button('Review & validate').trigger('click'); await flushPromises()
  let finish
  confirm.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  const pending = button('Create').trigger('click')
  await flushPromises()
  localTarget.value = { id: 'dev', machineLifecycle: { development: true } }
  finish(true); await pending; await flushPromises()
  expect(api.resourceLifecycle.mock.calls.some(call => call[2] === 'create')).toBe(false)
})
it('reauthenticates in place without replaying validation or creation', async () => {
  await setup()
  api.resourceLifecycle.mockRejectedValue({ statusCode: 401, message: 'Session expired' })
  const before = doc
  await button('Review & validate').trigger('click'); await flushPromises()
  const calls = api.resourceLifecycle.mock.calls.length
  const dialog = wrapper.findComponent(ILocalReauthentication)
  dialog.findComponent({ name: 'VTextField' }).vm.$emit('update:modelValue', 'fixture-login-key')
  await flushPromises()
  await dialog.findComponent({ name: 'VForm' }).trigger('submit'); await flushPromises()
  expect(api.login).toHaveBeenCalledExactlyOnceWith('fixture-login-key')
  expect(dialog.props('modelValue')).toBe(false)
  expect(doc).toBe(before)
  expect(api.resourceLifecycle).toHaveBeenCalledTimes(calls)
  expect(button('Create').attributes('disabled')).toBeDefined()
})
it.each(['NetworkInterface', 'Volume'])('attaches and detaches %s through reviewed resource and Machine identities', async kind => {
  await setup(kind, false, true)
  wrapper.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', machineName); await flushPromises()
  await button('Attach').trigger('click'); await flushPromises()
  expect(api.resourceLifecycle).toHaveBeenLastCalledWith('default', kind === 'Volume' ? 'volumes' : 'networkinterfaces', nameFor(kind) + '/attachment', expect.objectContaining({ action: 'attach', uid: 'resource-uid', resourceVersion: '1', machine: { name: machineName, uid: 'machine-uid', resourceVersion: '7' } }))
  await button('Detach').trigger('click'); await flushPromises()
  expect(api.resourceLifecycle.mock.calls.at(-1)[3].action).toBe('detach')
  expect(api.resourceLifecycle.mock.calls.some(call => call[2].endsWith('/delete'))).toBe(false)
})
it('cancels deletion and shows normal pending cleanup separately from runtime', async () => {
  await setup('Volume', false, true)
  confirm.mockResolvedValue(false)
  await button('Delete').trigger('click'); await flushPromises()
  expect(api.resourceLifecycle.mock.calls.some(call => call[2].endsWith('/delete'))).toBe(false)
  confirm.mockResolvedValue(true)
  await button('Delete').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Deletion is in progress')
  expect(button('Delete').attributes('disabled')).toBeDefined()
})
