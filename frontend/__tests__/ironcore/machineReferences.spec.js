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

import IMachineDetails from '@/ironcore/showcase/IMachineDetails.vue'
import IMachineReferences from '@/ironcore/showcase/IMachineReferences.vue'
import {
  createMachineList,
  createMachineRelatedResources,
} from '@/ironcore/showcase/fixtures'
import { machineAttachments } from '@/ironcore/showcase/machineDetails'
import { observedState } from '@/ironcore/showcase/machines'

const { createVuetifyPlugin } = global.fixtures.helper

function render (machine, relatedResources = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(IMachineDetails, { props: { machine, relatedResources }, global: { plugins: [pinia, createVuetifyPlugin()], directives: { tooltip: () => {} } } })
}
async function expandAttachments (wrapper) {
  for (const toggle of wrapper.findAll('[data-test="attachment-details"] button')) {
    await toggle.trigger('click')
  }
  await flushPromises()
}
function object (kind, name, spec = {}, status = {}, namespace = 'default') {
  return { apiVersion: (kind === 'Volume' ? 'storage' : 'networking') + '.ironcore.dev/v1alpha1', kind, metadata: { namespace, name }, spec, status }
}

describe('API state boundaries and concise Machine references', () => {
  it('keeps normal fixtures within pinned API states and preserves unfamiliar values only in robustness cases', () => {
    const machineStates = ['Pending', 'Running', 'Shutdown', 'Terminating', 'Terminated']
    for (const scenario of ['populated', 'many']) {
      for (const machine of createMachineList('default', scenario).items) {
        expect([...machineStates, undefined]).toContain(machine.status.state)
        expect(['On', 'Off']).toContain(machine.spec.power)
        for (const attachment of [...(machine.status.networkInterfaces ?? []), ...(machine.status.volumes ?? [])]) {
          expect(['Pending', 'Attached']).toContain(attachment.state)
        }
      }
    }
    for (const resource of Object.values(createMachineRelatedResources('default')).flat()) {
      expect(['Pending', 'Available', 'Error']).toContain(resource.status.state)
    }
    for (const state of machineStates) {
      expect(observedState(state).text).toBe(state)
    }
    expect(observedState('Unfamiliar')).toMatchObject({ text: 'Unfamiliar', color: 'unknown' })
    expect(observedState('')).toMatchObject({ text: 'Not reported', color: 'unknown' })
  })

  it.each(['Attached', 'Pending'])('reports %s independently of NIC/Volume resource state and Machine conditions/power', state => {
    const machine = createMachineList('default').items[0]
    machine.status.networkInterfaces[0].state = state
    machine.status.volumes[0].state = state
    const resources = createMachineRelatedResources('default')
    resources.networkInterfaces[0].status.state = 'Error'
    resources.volumes[0].status.state = 'Pending'
    const wrapper = render(machine, resources)
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(network.text()).toContain('Attachment state: ' + state)
    expect(network.text()).toContain('NetworkInterface state: Error')
    expect(storage.text()).toContain('Attachment state: ' + state)
    expect(storage.text()).toContain('Volume state: Pending')
    expect(wrapper.text()).toContain('Ready: True')
    expect(wrapper.text()).toContain('Off')
    expect(wrapper.text()).toContain('Running')
    expect(wrapper.text()).not.toMatch(/Healthy|Unhealthy|Succeeded|Detached/)
    wrapper.unmount()
  })

  it('shows matching references once with available network/IP and Volume facts', async () => {
    const wrapper = render(createMachineList('default').items[0], createMachineRelatedResources('default'))
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(network.text().split('default/machine-001-nic')).toHaveLength(2)
    expect(storage.text().split('default/machine-001-boot')).toHaveLength(2)
    expect(network.text()).not.toContain('Desired')
    expect(network.text()).not.toContain('Source: Reference')
    expect(network.text()).toContain('primary')
    expect(network.text()).toContain('Network: showcase-network')
    expect(network.text()).toContain('IP addresses192.0.2.10, 2001:db8::10')
    expect(storage.text()).not.toContain('VolumeClass')
    await expandAttachments(wrapper)
    expect(storage.text()).toContain('boot')
    expect(storage.text()).toContain('Device: oda')
    expect(storage.text()).toContain('VolumeClass: showcase-block')
    expect(storage.text()).toContain('Capacity: 32Gi')
    expect(storage.text()).not.toContain('Requested capacity')
    wrapper.unmount()
  })

  it('uses neutral missing-state feedback without synthesizing attachment or resource states', async () => {
    const machine = createMachineList('default').items[0]
    delete machine.status.state
    delete machine.status.networkInterfaces
    machine.status.volumes[0].state = 'UnfamiliarAttachment'
    const resources = createMachineRelatedResources('default')
    delete resources.networkInterfaces[0].status
    resources.volumes[0].status.state = 'UnfamiliarVolume'
    const wrapper = render(machine, resources)
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(wrapper.text()).toContain('Observed stateNot reported')
    expect(network.text()).toContain('Desired NetworkInterfacedefault/machine-001-nic')
    expect(network.text()).toContain('Attachment state: Not reported')
    expect(network.text()).toContain('NetworkInterface state: Not reported')
    expect(network.text()).toContain('IP addressesNot reported')
    expect(network.text()).not.toContain('Requested IP addresses')
    await expandAttachments(wrapper)
    expect(network.text()).toContain('Requested IP addresses: 192.0.2.10, 2001:db8::10')
    expect(storage.text()).toContain('Attachment state: UnfamiliarAttachment')
    expect(storage.text()).toContain('Volume state: UnfamiliarVolume')
    expect(network.text()).not.toContain('Attached')
    wrapper.unmount()
  })

  it('makes desired/observed discrepancies explicit and resolves only the observed object', async () => {
    const machine = { metadata: { namespace: 'default' }, spec: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'desired-nic' } }], volumes: [{ name: 'boot', volumeRef: { name: 'desired-disk' } }] }, status: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'actual-nic' }, state: 'Pending' }], volumes: [{ name: 'boot', volumeRef: { name: 'actual-disk' }, state: 'Pending' }] } }
    const resources = { networkInterfaces: [object('NetworkInterface', 'desired-nic', { networkRef: { name: 'wrong-network' } }, { ips: ['192.0.2.1'] }), object('NetworkInterface', 'actual-nic', { networkRef: { name: 'actual-network' } }, { state: 'Error', ips: ['192.0.2.2'] })], volumes: [object('Volume', 'desired-disk', {}, { resources: { storage: '128Gi' } }), object('Volume', 'actual-disk', { volumeClassRef: { name: 'actual-class' }, resources: { storage: '16Gi' } }, { state: 'Available', resources: { storage: '8Gi' } })] }
    const wrapper = render(machine, resources)
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(network.text()).toContain('Desired NetworkInterface: default/desired-nic')
    expect(network.text()).toContain('Observed NetworkInterfacedefault/actual-nic')
    expect(network.text()).toContain('actual-network')
    expect(network.text()).toContain('192.0.2.2')
    expect(network.text()).not.toContain('wrong-network')
    expect(network.text()).not.toContain('192.0.2.1')
    expect(storage.text()).toContain('Desired Volume: default/desired-disk')
    expect(storage.text()).toContain('Observed Volumedefault/actual-disk')
    expect(storage.text()).toContain('Capacity: 8Gi')
    await expandAttachments(wrapper)
    expect(storage.text()).toContain('Requested capacity: 16Gi')
    expect(storage.text()).not.toContain('128Gi')
    resources.networkInterfaces.pop()
    expect(machineAttachments(machine, 'networkInterfaces', 'networkInterfaceRef', resources.networkInterfaces)[0].resource).toBeUndefined()
    wrapper.unmount()
  })

  it('does not substitute missing, wrong-kind or other-namespace resources or invent their fields', () => {
    const machine = createMachineList('lab').items[0]
    const resources = createMachineRelatedResources('default')
    resources.networkInterfaces.push(object('Volume', 'machine-001-nic', {}, { state: 'Available' }, 'lab'))
    const wrapper = render(machine, resources)
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(network.text()).toContain('lab/machine-001-nic')
    expect(network.text()).toContain('NetworkInterface not present in fixtures')
    expect(storage.text()).toContain('Volume not present in fixtures')
    expect(network.text()).not.toMatch(/IP addresses|Network:|NetworkInterface state:/)
    expect(storage.text()).not.toMatch(/Capacity:|VolumeClass:|Volume state:/)
    wrapper.unmount()
  })

  it('retains multiple reordered and status-only slots, missing statuses and local disk information', async () => {
    const machine = { metadata: { namespace: 'default' }, spec: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'nic-a' } }, { name: 'secondary', networkInterfaceRef: { name: 'nic-b' } }], volumes: [{ name: 'boot', device: 'oda', volumeRef: { name: 'disk-a' } }, { name: 'data', device: 'odb', volumeRef: { name: 'disk-b' } }, { name: 'local', localDisk: { image: 'fixture.raw', sizeLimit: '20Gi' } }] }, status: { networkInterfaces: [{ name: 'secondary', state: 'Pending', networkInterfaceRef: { name: 'nic-b' } }, { name: 'primary', state: 'Attached', networkInterfaceRef: { name: 'nic-a' } }], volumes: [{ name: 'retiring', state: 'Attached', volumeRef: { name: 'old-disk' } }, { name: 'boot', state: 'Attached', volumeRef: { name: 'disk-a' } }] } }
    const before = JSON.stringify(machine)
    const resources = { networkInterfaces: [object('NetworkInterface', 'nic-b', {}, { state: 'UnfamiliarNIC' })], volumes: [object('Volume', 'disk-b', { resources: { storage: '10Gi' } })] }
    const wrapper = render(machine, resources)
    const [network, storage] = wrapper.findAllComponents(IMachineReferences)
    expect(network.props('attachments')).toMatchObject([{ name: 'primary', state: 'Attached' }, { name: 'secondary', state: 'Pending' }])
    expect(network.text()).toContain('NetworkInterface state: UnfamiliarNIC')
    expect(storage.props('attachments')).toMatchObject([{ name: 'boot', state: 'Attached' }, { name: 'data', state: undefined }, { name: 'local', state: undefined }, { name: 'retiring', state: 'Attached' }])
    expect(storage.text()).toContain('Device: odb')
    await expandAttachments(wrapper)
    expect(storage.text()).toContain('Requested capacity: 10Gi')
    expect(storage.text()).not.toContain('Capacity: 10Gi')
    expect(storage.text()).toContain('Image: fixture.raw')
    expect(storage.text()).toContain('Size limit: 20Gi')
    expect(storage.text()).toContain('Observed Volumedefault/old-disk')
    expect(JSON.stringify(machine)).toBe(before)
    wrapper.unmount()
  })
})

it('displays real networking and compact compute details without pool-wide rows', async () => {
  const machine = { metadata: { namespace: 'default', name: 'real', uid: 'machine-uid' }, spec: { machineClassRef: { name: 'small' }, machinePoolRef: { name: 'pool' }, networkInterfaces: [{ name: 'primary', ephemeral: { networkInterfaceTemplate: { spec: { networkRef: { name: 'blue' } } } } }] }, status: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'actual' }, state: 'Attached' }] } }
  const nic = object('NetworkInterface', 'actual', { machineRef: { name: 'real', uid: 'machine-uid' }, networkRef: { name: 'blue' } }, { state: 'Available', ips: ['10.0.0.10'] })
  const related = { networkInterfaces: [nic], networks: [object('Network', 'blue', {}, { state: 'Available' })], machineClasses: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 'small' }, capabilities: { cpu: '2', memory: '2Gi' } }], machinePools: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: 'pool' }, status: { state: 'Ready', capacity: { 'class/machine.small': '3' }, allocatable: { 'class/machine.small': '2' }, availableMachineClasses: [{ name: 'small' }] } }], errors: {} }
  const before = JSON.stringify(machine)
  const wrapper = render(machine, related)
  for (const text of ['default/actual', 'NetworkInterface state: Available', 'IP addresses10.0.0.10', '2 vCPU · 2 GiB', 'No Volume attachments reported']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toContain('Network state')
  await expandAttachments(wrapper)
  expect(wrapper.text()).toContain('Network state: Available')
  expect(wrapper.text()).not.toContain('lookup deferred')
  expect(wrapper.text()).not.toMatch(/Pool state|Pool capacity|Pool allocatable|Pool available classes|class\/machine.small/)
  expect(wrapper.props('relatedResources')).toEqual(related)
  expect(JSON.stringify(machine)).toBe(before)
  wrapper.unmount()
})
it.each([{ name: 'real', uid: 'replaced-machine' }, { name: 'other', uid: 'machine-uid' }])('rejects NIC claim identity conflicts without borrowing state, network or IP facts', claim => {
  const machine = { metadata: { namespace: 'default', name: 'real', uid: 'machine-uid' }, spec: { networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: 'nic' } }] } }
  const nic = object('NetworkInterface', 'nic', { machineRef: claim, networkRef: { name: 'blue' } }, { state: 'Available', ips: ['10.0.0.99'] })
  const wrapper = render(machine, { networkInterfaces: [nic] })
  expect(wrapper.text()).toContain('claim does not match this Machine name and UID')
  expect(wrapper.text()).not.toContain('10.0.0.99')
  expect(wrapper.text()).not.toContain('NetworkInterface state: Available')
  wrapper.unmount()
})
it('reports denied related reads and never resolves a wrong API group or namespaced compute class', () => {
  const machine = createMachineList('default').items[0]
  const resources = createMachineRelatedResources('default')
  resources.networkInterfaces[0].apiVersion = 'networking.k8s.io/v1'
  const wrapper = render(machine, { networkInterfaces: resources.networkInterfaces, machineClasses: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { namespace: 'default', name: 'standard-medium' }, capabilities: { cpu: 'invented' } }], machinePools: [], errors: { networkInterfaces: { code: 403, message: 'Access denied' }, machineClasses: { code: 403, message: 'Access denied' }, machinePools: { code: 404, message: 'Not found' } } })
  expect(wrapper.text()).toContain('NetworkInterface lookup: Access denied')
  expect(wrapper.text()).toContain('MachineClass lookupAccess denied')
  expect(wrapper.text()).toContain('MachinePool lookupNot found')
  expect(wrapper.text()).not.toContain('invented')
  expect(wrapper.text()).not.toContain('192.0.2.10')
  wrapper.unmount()
})
