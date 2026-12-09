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
import {
  dump,
  load,
} from 'js-yaml'

import IMachineCreate from '@/ironcore/showcase/IMachineCreate.vue'
import IMachineDelete from '@/ironcore/showcase/IMachineDelete.vue'
import { localTarget } from '@/ironcore/showcase/target'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const api = vi.hoisted(() => ({ getMachineProposal: vi.fn(), validateMachineCreation: vi.fn(), createMachine: vi.fn(), getTarget: vi.fn(), observeMachineLifecycle: vi.fn(), deleteMachine: vi.fn() }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: api }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('@/components/dialogs/GConfirmDialog.vue', () => ({ default: { template: '<div />', methods: { waitForConfirmation: confirm } } }))
const { createVuetifyPlugin } = global.fixtures.helper
let wrapper, router, doc, onChange, proposal, machine
async function setup (component = IMachineCreate) {
  router = createRouter({ history: createMemoryHistory(),
    routes: [
      { path: '/namespace/:namespace/machine-proposal', name: 'MachineCreate', component: { template: '<div />' } },
      { path: '/namespace/:namespace/machines', name: 'MachineList', component: { template: '<div />' } },
      { path: '/namespace/:namespace/machines/:name', name: 'MachineItem', component: { template: '<div />' } },
    ] })
  await router.push({ name: component === IMachineCreate ? 'MachineCreate' : 'MachineItem', params: { namespace: 'default', name: 'disposable' } })
  wrapper = mount(component, { props: component === IMachineDelete ? { machine } : {}, global: { plugins: [createVuetifyPlugin(), createPinia(), router], provide: { logger: { error: vi.fn() } } } })
  await flushPromises()
}
function button (text) {
  return wrapper.findAll('button').find(button => button.text().includes(text))
}
function enable () {
  localTarget.value = { id: 'local', title: 'Local · IronCore-in-a-Box', machineLifecycle: { enabled: true, machine: { namespace: 'default', name: 'disposable' }, created: { namespace: 'default', name: 'disposable', uid: 'created-uid' } } }
}
beforeEach(() => {
  setActivePinia(createPinia())
  localTarget.value = { id: 'local', title: 'Local · IronCore-in-a-Box', machineLifecycle: { enabled: false } }
  proposal = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { namespace: 'default', name: 'disposable' }, spec: { machineClassRef: { name: 't3-small' }, machinePoolRef: { name: 'ironcore-in-a-box-control-plane' }, power: 'On', volumes: [{ name: 'rootdisk', localDisk: { image: 'ghcr.io/ironcore-dev/gardenlinux/gardener@sha256:a01156110b74b86b77bc84a8eb1edda5ceb9fdd76f5436576be94308bea04631' } }] } }
  machine = { ...proposal, metadata: { ...proposal.metadata, uid: 'created-uid', resourceVersion: '42' }, status: { state: 'Pending' } }
  cm.useCodemirror.mockImplementation((element, options) => {
    doc = options.doc
    onChange = options.onDocChanged
    return { getDocValue: () => doc,
      setDocValue: value => {
        doc = value
      },
      updateDocValue: value => {
        doc = value
        onChange({ modified: true, undoDepth: 1, redoDepth: 0 })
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
  api.getMachineProposal.mockReset().mockResolvedValue({ data: proposal })
  api.validateMachineCreation.mockReset().mockResolvedValue({ data: { validated: true, admissionValidated: false } })
  api.createMachine.mockReset().mockResolvedValue({ data: { accepted: true, machine } })
  api.getTarget.mockReset().mockResolvedValue({ data: localTarget.value })
  api.observeMachineLifecycle.mockReset().mockResolvedValue({ data: { phase: 'present', machine, runtimeCleanupVerified: false } })
  api.deleteMachine.mockReset().mockResolvedValue({ data: { phase: 'deletion-requested', runtimeCleanupVerified: false } })
  confirm.mockReset().mockResolvedValue(true)
})
afterEach(() => wrapper?.unmount())
it('uses the original editor with proposal identity, offline validation and no create capability', async () => {
  await setup()
  expect(load(doc)).toEqual(proposal)
  expect(cm.useCodemirror.mock.calls.at(-1)[1].readOnly).toBe(false)
  expect(wrapper.text()).toContain('Namespace: default')
  expect(wrapper.text()).toContain('Creation is disabled')
  expect(button('Create')).toBeUndefined()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(api.validateMachineCreation).toHaveBeenCalledExactlyOnceWith('default', doc)
  expect(wrapper.text()).toContain('API admission and runtime are unverified')
  expect(api.createMachine).not.toHaveBeenCalled()
})
it('cancels review and proposal without validation or mutation', async () => {
  await setup()
  confirm.mockResolvedValue(false)
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(api.validateMachineCreation).not.toHaveBeenCalled()
  await button('Cancel').trigger('click'); await flushPromises()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('MachineList'))
  expect(api.createMachine).not.toHaveBeenCalled()
})
it('preserves the proposal HTTP status and backend error message', async () => {
  api.getMachineProposal.mockRejectedValue({ message: 'Request failed with status code 404', statusCode: 404, response: { status: 404, data: { message: 'Not Found' } } })
  await setup()
  expect(wrapper.findComponent({ name: 'GError' }).props()).toMatchObject({ code: 404, message: 'Not Found' })
  expect(wrapper.text()).not.toContain('503')
  expect(api.validateMachineCreation).not.toHaveBeenCalled()
  expect(api.createMachine).not.toHaveBeenCalled()
})
it.each(['invalid YAML', 'wrong identity'])('rejects %s before API validation', async mode => {
  await setup()
  doc = mode === 'invalid YAML' ? 'spec: [' : dump({ ...proposal, kind: 'Volume' })
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Machine proposal validation failed')
  expect(api.validateMachineCreation).not.toHaveBeenCalled()
})
it('requires admission and final typed-name confirmation, then navigates to actual Machine', async () => {
  enable()
  api.validateMachineCreation.mockResolvedValue({ data: { admissionValidated: true } })
  await setup()
  expect(button('Create').attributes('disabled')).toBeDefined()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(button('Create').attributes('disabled')).toBeUndefined()
  await button('Create').trigger('click'); await flushPromises()
  expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ captionText: 'Create disposable Local Machine?', confirmValue: 'disposable', messageHtml: expect.stringContaining('default') }))
  expect(api.createMachine).toHaveBeenCalledExactlyOnceWith('default', dump(proposal))
  await vi.waitFor(() => expect(router.currentRoute.value).toMatchObject({ name: 'MachineItem', params: { namespace: 'default', name: 'disposable' } }))
})
it('final creation cancellation never submits', async () => {
  enable()
  api.validateMachineCreation.mockResolvedValue({ data: { admissionValidated: true } })
  await setup()
  await button('Review & validate').trigger('click'); await flushPromises()
  confirm.mockResolvedValue(false)
  await button('Create').trigger('click'); await flushPromises()
  expect(api.createMachine).not.toHaveBeenCalled()
})
it('document editing invalidates admission and pending final confirmation', async () => {
  enable()
  api.validateMachineCreation.mockResolvedValue({ data: { admissionValidated: true } })
  await setup()
  await button('Review & validate').trigger('click'); await flushPromises()
  let finish
  confirm.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  await button('Create').trigger('click')
  doc = dump({ ...proposal, metadata: { namespace: 'default', name: 'other' } })
  onChange({ modified: true, undoDepth: 1, redoDepth: 0 }); await nextTick()
  finish(true); await flushPromises()
  expect(api.createMachine).not.toHaveBeenCalled()
  expect(button('Create').attributes('disabled')).toBeDefined()
})
it('target switch/unmount invalidate late review and hide Dev creation', async () => {
  enable()
  await setup()
  let finish
  confirm.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  await button('Review & validate').trigger('click')
  localTarget.value = { id: 'dev', title: 'Dev · Remote Zone' }; await nextTick()
  finish(true); await flushPromises()
  expect(api.validateMachineCreation).not.toHaveBeenCalled()
  expect(button('Create')).toBeUndefined()
  wrapper.unmount()
})
it('reports API errors/transport uncertainty without retry or creation success', async () => {
  enable()
  api.validateMachineCreation.mockResolvedValue({ data: { admissionValidated: true } })
  api.createMachine.mockRejectedValue(new Error('CREATE outcome is unknown'))
  await setup()
  await button('Review & validate').trigger('click'); await flushPromises()
  await button('Create').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Observe the actual resource')
  expect(api.createMachine).toHaveBeenCalledTimes(1)
  expect(router.currentRoute.value.name).toBe('MachineCreate')
})
it('no delete affordance for disabled gates, unrelated UID or Dev', async () => {
  await setup(IMachineDelete)
  expect(button('Delete')).toBeUndefined()
  enable(); await nextTick()
  expect(button('Delete')).toBeDefined()
  await wrapper.setProps({ machine: { ...machine, metadata: { ...machine.metadata, uid: 'pre-existing' } } })
  expect(button('Delete')).toBeUndefined()
  localTarget.value = { id: 'dev', machineLifecycle: { enabled: true } }; await nextTick()
  expect(button('Delete')).toBeUndefined()
})
it('loads fresh deletion identity and requires explicit UID/name/environment confirmation', async () => {
  enable()
  await setup(IMachineDelete)
  await button('Delete').trigger('click'); await flushPromises()
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmValue: 'disposable', messageHtml: expect.stringContaining('UID: created-uid') }))
  expect(confirm.mock.calls.at(-1)[0].messageHtml).toContain('Local · IronCore-in-a-Box')
  expect(api.deleteMachine).toHaveBeenCalledExactlyOnceWith('default', 'disposable', 'created-uid', '42')
  expect(wrapper.text()).toContain('cleanup is unverified')
})
it('cancels deletion without side effects', async () => {
  enable()
  confirm.mockResolvedValue(false)
  await setup(IMachineDelete)
  await button('Delete').trigger('click'); await flushPromises()
  expect(api.deleteMachine).not.toHaveBeenCalled()
})
it('displays actual finalizers and API absence without claiming VM cleanup', async () => {
  enable()
  api.observeMachineLifecycle.mockResolvedValue({ data: { phase: 'deleting', machine: { ...machine, metadata: { ...machine.metadata, deletionTimestamp: '2026-11-07', finalizers: ['actual-finalizer'] } } } })
  await setup(IMachineDelete)
  await button('Refresh').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('actual-finalizer')
  expect(button('Delete').attributes('disabled')).toBeDefined()
  api.observeMachineLifecycle.mockResolvedValue({ data: { phase: 'api-absent', runtimeCleanupVerified: false } })
  await button('Refresh').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Actual VM and dependent-resource cleanup still require verification')
  expect(api.deleteMachine).not.toHaveBeenCalled()
})
it('displays conflict details and invalidates target change during deletion confirmation', async () => {
  enable()
  await setup(IMachineDelete)
  api.deleteMachine.mockRejectedValue({ response: { status: 409, data: { message: 'Machine changed since review' } } })
  await button('Delete').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Lifecycle request failed')
  await button('Details').trigger('click'); await nextTick()
  expect(wrapper.text()).toContain('Machine changed since review')
  api.deleteMachine.mockClear()
  let finish
  confirm.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  await button('Delete').trigger('click'); await flushPromises()
  localTarget.value = { id: 'dev' }; await nextTick()
  finish(true); await flushPromises()
  expect(api.deleteMachine).not.toHaveBeenCalled()
})

it('presents an editor loading failure with a retry and no validation/mutation', async () => {
  cm.useCodemirror.mockImplementation(() => {
    throw new Error('editor unavailable')
  })
  await setup()
  expect(wrapper.text()).toContain('The YAML viewer could not be loaded')
  expect(button('Retry')).toBeDefined()
  expect(api.validateMachineCreation).not.toHaveBeenCalled()
  expect(api.createMachine).not.toHaveBeenCalled()
})

it('starts in Overview and synchronizes name edits through one complete YAML document', async () => {
  await setup()
  expect(wrapper.find('[role="tab"][aria-selected="true"]').text()).toBe('Overview')
  const image = 'ghcr.io/ironcore-dev/gardenlinux/gardener@sha256:a01156110b74b86b77bc84a8eb1edda5ceb9fdd76f5436576be94308bea04631'
  expect(wrapper.findAll('input').some(input => input.element.value === image)).toBe(true)
  expect(load(doc).spec.volumes[0].localDisk.image).toBe(image)
  await wrapper.find('input').setValue('new-proposal')
  expect(load(doc).metadata.name).toBe('new-proposal')
  expect(load(doc).spec).toEqual(proposal.spec)
  await button('YAML').trigger('click')
  await button('Overview').trigger('click')
  expect(wrapper.find('input').element.value).toBe('new-proposal')
  expect(cm.useCodemirror).toHaveBeenCalledTimes(1)
  confirm.mockResolvedValue(false)
  await button('Cancel').trigger('click'); await flushPromises()
  expect(router.currentRoute.value.name).toBe('MachineCreate')
  expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ captionText: 'Leave Create Machine page?' }))
})
it('preserves unknown YAML fields and reports invalid YAML without replacing user edits', async () => {
  await setup()
  doc = dump({ ...proposal, future: { retained: true }, spec: { ...proposal.spec, future: [1, 2] }, metadata: { ...proposal.metadata, name: 'from-yaml' } })
  onChange({ modified: true, undoDepth: 1, redoDepth: 0 }); await nextTick()
  expect(wrapper.find('input').element.value).toBe('from-yaml')
  await wrapper.find('input').setValue('from-overview')
  expect(load(doc)).toMatchObject({ future: { retained: true }, spec: { future: [1, 2] }, metadata: { name: 'from-overview' } })
  doc = 'spec: ['
  onChange({ modified: true, undoDepth: 2, redoDepth: 0 }); await nextTick()
  expect(wrapper.text()).toContain('Your YAML changes are retained')
  expect(wrapper.find('input').attributes('disabled')).toBeDefined()
  await button('YAML').trigger('click'); await button('Overview').trigger('click')
  expect(doc).toBe('spec: [')
  expect(api.createMachine).not.toHaveBeenCalled()
})
it('shows name validation and fixed profile values without misleading selections', async () => {
  await setup()
  await wrapper.find('input').setValue('Invalid_Name')
  await wrapper.find('input').trigger('blur'); await nextTick()
  expect(wrapper.find('.v-messages').text()).not.toBe('')
  expect(wrapper.findAll('input[readonly]')).toHaveLength(5)
  expect(wrapper.text()).toContain('Supported Local profile: t3-small')
  expect(wrapper.findAll('.v-select')).toHaveLength(0)
})
