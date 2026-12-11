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

import IMachineYaml from '@/ironcore/showcase/IMachineYaml.vue'
import { localTarget } from '@/ironcore/showcase/target'

vi.mock('@/ironcore/showcase/mode', () => ({ isLocal: true, isShowcase: true }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const api = vi.hoisted(() => ({ getMachineEdit: vi.fn(), validateMachine: vi.fn(), saveMachine: vi.fn(), getMachine: vi.fn() }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: api }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('@/components/dialogs/GConfirmDialog.vue', () => ({ default: { template: '<div />', methods: { waitForConfirmation: confirm } } }))
const { createVuetifyPlugin } = global.fixtures.helper
let wrapper, doc, onChange, instance, baseline, machine
async function setup (props = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
  await router.push('/')
  wrapper = mount(IMachineYaml, { props: { machine, ...props }, global: { plugins: [createVuetifyPlugin(), createPinia(), router], provide: { logger: { error: vi.fn() } } } })
  await flushPromises()
}
function button (text) {
  return wrapper.findAll('button').find(button => button.text().includes(text))
}
function modify (change = value => {
  value.spec.power = 'On'
}) {
  const value = load(doc)
  change(value)
  doc = dump(value)
  onChange({ modified: true, undoDepth: 1, redoDepth: 0 })
}
beforeEach(() => {
  setActivePinia(createPinia())
  localTarget.value = { id: 'local' }
  baseline = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { name: 'real', namespace: 'default', uid: 'uid', resourceVersion: '42' }, spec: { power: 'Off', machineClassRef: { name: 'small' } } }
  machine = { ...baseline, metadata: { ...baseline.metadata, managedFields: [{ manager: 'controller' }] }, status: { state: 'Running' } }
  instance = { getDocValue: () => doc,
    setDocValue: value => {
      doc = value
    },
    destroy: vi.fn(),
    focus: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    clearDocHistory: vi.fn(),
    dispatchReadOnlyEffect: vi.fn(),
    dispatchWhitespaceEffect: vi.fn(),
    dispatchThemeEffect: vi.fn() }
  cm.useCodemirror.mockImplementation((element, options) => {
    doc = options.doc; onChange = options.onDocChanged; return instance
  })
  api.getMachineEdit.mockReset().mockResolvedValue({ data: baseline })
  api.validateMachine.mockReset().mockResolvedValue({ data: { persisted: false, validated: true } })
  api.saveMachine.mockReset().mockResolvedValue({ data: { persisted: true } })
  api.getMachine.mockReset().mockResolvedValue({ data: { ...machine, metadata: { ...machine.metadata, resourceVersion: '43' }, spec: { ...machine.spec, power: 'On' } } })
  confirm.mockReset().mockResolvedValue(true)
})
afterEach(() => wrapper?.unmount())
it('reuses Gardener editor, loads authorized configuration and cancels to the complete original YAML', async () => {
  await setup()
  expect(load(doc)).toEqual(machine)
  expect(cm.useCodemirror.mock.calls.at(-1)[1].readOnly).toBe(true)
  await button('Edit YAML').trigger('click'); await flushPromises()
  expect(api.getMachineEdit).toHaveBeenCalledWith('default', 'real')
  expect(load(doc)).toEqual(baseline)
  expect(instance.dispatchReadOnlyEffect).toHaveBeenCalledWith(false)
  modify(); await nextTick()
  await button('Cancel').trigger('click'); await nextTick()
  expect(load(doc)).toEqual(machine)
  expect(instance.dispatchReadOnlyEffect).toHaveBeenLastCalledWith(true)
  expect(instance.clearDocHistory).toHaveBeenCalled()
  expect(api.validateMachine).not.toHaveBeenCalled()
})
it('reviews the exact permitted change before validation and clears success after further editing', async () => {
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ captionText: 'Review Machine power', messageHtml: expect.stringContaining('Off</b> → <b>On') }))
  expect(api.validateMachine).toHaveBeenCalledWith('default', 'real', doc)
  expect(wrapper.text()).toContain('Server-side dry-run passed. No changes were saved.')
  expect(machine.spec.power).toBe('Off')
  modify(value => {
    value.spec.power = 'Off'
  }); await nextTick()
  expect(wrapper.text()).not.toContain('Server-side dry-run passed')
})
it('does not validate if the review is cancelled', async () => {
  confirm.mockResolvedValue(false)
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(api.validateMachine).not.toHaveBeenCalled()
})
it('uses Gardener discard/reload to restore the editing baseline and cancels to full YAML', async () => {
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  const reload = wrapper.findAll('button').find(button => button.find('.mdi-reload').exists())
  await reload.trigger('click'); await nextTick()
  expect(load(doc)).toEqual(baseline)
  expect(button('Review & validate').attributes('disabled')).toBeDefined()
  await button('Cancel').trigger('click'); await nextTick()
  expect(load(doc)).toEqual(machine)
})
it('invalidates pending review when the document changes or the component unmounts', async () => {
  let complete
  confirm.mockImplementation(() => new Promise(resolve => {
    complete = resolve
  }))
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  await button('Review & validate').trigger('click')
  modify(value => {
    value.spec.power = 'Off'
  }); await nextTick()
  complete(true); await flushPromises()
  expect(api.validateMachine).not.toHaveBeenCalled()
  modify(); await nextTick()
  await button('Review & validate').trigger('click')
  wrapper.unmount()
  complete(true); await flushPromises()
  expect(api.validateMachine).not.toHaveBeenCalled()
})
it.each(['invalid', 'field'])('presents %s editing errors without a validation request', async mode => {
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  if (mode === 'invalid') {
    doc = 'spec: ['; onChange({ modified: true, undoDepth: 1, redoDepth: 0 })
  } else {
    modify(value => {
      value.spec.machineClassRef.name = 'large'
    })
  }
  await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Machine validation failed')
  expect(api.validateMachine).not.toHaveBeenCalled()
})
it('presents API conflicts and restores YAML on cancellation', async () => {
  api.validateMachine.mockRejectedValue({ response: { status: 409, data: { message: 'Machine changed' } } })
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Machine validation failed')
  await button('Details').trigger('click'); await nextTick()
  expect(wrapper.text()).toContain('Machine changed')
  await button('Cancel').trigger('click'); await nextTick()
  expect(load(doc)).toEqual(machine)
})
it('keeps Dev and other resource kinds read-only', async () => {
  localTarget.value = { id: 'dev' }
  await setup()
  expect(button('Edit YAML')).toBeUndefined()
  wrapper.unmount()
  localTarget.value = { id: 'local' }
  await setup({ resourceKind: 'volume' })
  expect(button('Edit YAML')).toBeUndefined()
  expect(api.getMachineEdit).not.toHaveBeenCalled()
})
it('ignores late edit loading after target changes', async () => {
  let complete
  api.getMachineEdit.mockImplementation(() => new Promise(resolve => {
    complete = resolve
  }))
  await setup()
  await button('Edit YAML').trigger('click')
  localTarget.value = { id: 'dev' }; await nextTick()
  complete({ data: baseline }); await flushPromises()
  expect(button('Cancel')).toBeUndefined()
  expect(load(doc)).toEqual(machine)
  expect(api.validateMachine).not.toHaveBeenCalled()
})

function approveGate () {
  localTarget.value = { id: 'local', title: 'Local · IronCore-in-a-Box', machinePersistence: { enabled: true, machine: { namespace: 'default', name: 'real', uid: 'uid' } } }
}
async function validatedEdit () {
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  modify(); await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
}
it('hides Save when persistence is disabled or the exact Machine is not approved', async () => {
  await validatedEdit()
  expect(button('Save')).toBeUndefined()
  wrapper.unmount()
  approveGate()
  localTarget.value.machinePersistence.machine.uid = 'other'
  await validatedEdit()
  expect(button('Save')).toBeUndefined()
  expect(api.saveMachine).not.toHaveBeenCalled()
})
it('requires review, fresh dry-run and explicit final Save confirmation then reloads the actual object', async () => {
  approveGate()
  await setup()
  await button('Edit YAML').trigger('click'); await flushPromises()
  expect(button('Save').attributes('disabled')).toBeDefined()
  modify(); await nextTick()
  await button('Review & validate').trigger('click'); await flushPromises()
  const savedYaml = doc
  await button('Save').trigger('click'); await flushPromises()
  expect(api.validateMachine).toHaveBeenCalledTimes(2)
  expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ captionText: 'Save Local Machine power?', confirmButtonText: 'Save', messageHtml: expect.stringContaining('Local · IronCore-in-a-Box') }))
  const html = confirm.mock.calls.at(-1)[0].messageHtml
  expect(html).toContain('default/real')
  expect(html).toContain('UID: uid')
  expect(html).toContain('Off</b> → <b>On')
  expect(api.saveMachine).toHaveBeenCalledExactlyOnceWith('default', 'real', savedYaml)
  expect(api.getMachine).toHaveBeenCalledExactlyOnceWith('default', 'real')
  expect(load(doc)).toEqual((await api.getMachine.mock.results[0].value).data)
  expect(instance.dispatchReadOnlyEffect).toHaveBeenLastCalledWith(true)
  expect(wrapper.text()).toContain('Machine power saved. The actual resource was reloaded.')
  expect(wrapper.emitted('update:machine')[0][0].metadata.resourceVersion).toBe('43')
})
it('never saves when final confirmation is cancelled', async () => {
  approveGate()
  await validatedEdit()
  confirm.mockResolvedValue(false)
  await button('Save').trigger('click'); await flushPromises()
  expect(api.validateMachine).toHaveBeenCalledTimes(2)
  expect(api.saveMachine).not.toHaveBeenCalled()
  expect(api.getMachine).not.toHaveBeenCalled()
})
it('never saves when the fresh dry-run fails', async () => {
  approveGate()
  await validatedEdit()
  api.validateMachine.mockRejectedValue({ response: { status: 422, data: { message: 'Admission rejected' } } })
  await button('Save').trigger('click'); await flushPromises()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(api.saveMachine).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('Machine validation failed. No changes were saved.')
})
it.each(['edit', 'cancel', 'target', 'unmount'])('invalidates a pending final Save confirmation on %s', async action => {
  approveGate()
  await validatedEdit()
  let complete
  confirm.mockImplementation(() => new Promise(resolve => {
    complete = resolve
  }))
  await button('Save').trigger('click'); await flushPromises()
  if (action === 'edit') {
    modify(value => {
      value.spec.power = 'Off'
    })
  }
  if (action === 'cancel') {
    await button('Cancel').trigger('click')
  }
  if (action === 'target') {
    localTarget.value = { id: 'dev' }
  }
  if (action === 'unmount') {
    wrapper.unmount()
  }
  await nextTick()
  complete(true); await flushPromises()
  expect(api.saveMachine).not.toHaveBeenCalled()
})
it('clears Save eligibility after further edits and rejects no-op validation', async () => {
  approveGate()
  await validatedEdit()
  modify(value => {
    value.spec.power = 'Off'
  }); await nextTick()
  expect(button('Save').attributes('disabled')).toBeDefined()
  await button('Review & validate').trigger('click'); await flushPromises()
  expect(button('Save').attributes('disabled')).toBeDefined()
  expect(api.saveMachine).not.toHaveBeenCalled()
})
it('reports Save conflicts with Gardener details and never retries or reloads on rejection', async () => {
  approveGate()
  await validatedEdit()
  api.saveMachine.mockRejectedValue({ response: { status: 409, data: { message: 'Machine changed' } } })
  await button('Save').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Machine Save failed')
  await button('Details').trigger('click'); await nextTick()
  expect(wrapper.text()).toContain('Machine changed')
  expect(api.saveMachine).toHaveBeenCalledTimes(1)
  expect(api.getMachine).not.toHaveBeenCalled()
  expect(button('Save').attributes('disabled')).toBeDefined()
})
it('reports an acknowledged Save separately from a failed reload and disables another Save', async () => {
  approveGate()
  await validatedEdit()
  api.getMachine.mockRejectedValue(new Error('API unavailable'))
  await button('Save').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Machine power was saved, but reload failed')
  expect(api.saveMachine).toHaveBeenCalledTimes(1)
  expect(button('Save').attributes('disabled')).toBeDefined()
})
it('locks the editor and cancellation while an explicitly confirmed Save is in flight', async () => {
  approveGate()
  await validatedEdit()
  let complete
  api.saveMachine.mockImplementation(() => new Promise(resolve => {
    complete = resolve
  }))
  await button('Save').trigger('click'); await flushPromises()
  expect(button('Cancel').attributes('disabled')).toBeDefined()
  expect(instance.dispatchReadOnlyEffect).toHaveBeenLastCalledWith(true)
  complete({ data: { persisted: true } }); await flushPromises()
  expect(api.saveMachine).toHaveBeenCalledTimes(1)
})
