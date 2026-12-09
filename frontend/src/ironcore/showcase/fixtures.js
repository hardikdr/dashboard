// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { namespaceContexts } from './config'

export function createMachineList (namespace, scenario = 'populated') {
  if (!namespaceContexts.some(context => context.name === namespace)) {
    throw new Error('Unknown fixture namespace')
  }
  let count = namespace === 'default' ? 12 : 8
  if (scenario === 'empty') {
    count = 0
  }
  if (scenario === 'many') {
    count = 160
  }
  const states = ['Running', 'Pending', 'Shutdown', 'Terminating', 'Terminated', undefined, 'Shutdown', 'Running']
  return {
    apiVersion: 'compute.ironcore.dev/v1alpha1',
    kind: 'MachineList',
    metadata: { resourceVersion: '42' },
    items: Array.from({ length: count }, (_, index) => {
      const name = `machine-${String(index + 1).padStart(3, '0')}`
      const state = states[index % states.length]
      const machine = {
        apiVersion: 'compute.ironcore.dev/v1alpha1',
        kind: 'Machine',
        metadata: {
          namespace,
          name,
          uid: `${namespace}-${name}`,
          resourceVersion: String(42 + index),
          generation: 2,
          creationTimestamp: new Date(Date.UTC(2026, 10, 1, 12, 0, index * 60)).toISOString(),
          labels: { 'showcase.ironcore.dev/fixture': 'true' },
          annotations: { 'showcase.ironcore.dev/note': 'Read-only Machine fixture' },
          managedFields: [{ manager: 'fixture-provider', operation: 'Update', apiVersion: 'compute.ironcore.dev/v1alpha1', fieldsType: 'FieldsV1', fieldsV1: { 'f:status': {} }, subresource: 'status' }],
        },
        spec: {
          machineClassRef: { name: index % 2 ? 'standard-small' : 'standard-medium' },
          ...(index === 1 ? {} : { machinePoolRef: { name: index % 3 ? 'pool-blue' : 'pool-west' } }),
          power: index === 0 || index % 4 === 3 ? 'Off' : 'On',
          networkInterfaces: [{ name: 'primary', networkInterfaceRef: { name: `${name}-nic` } }],
          volumes: [{ name: 'boot', device: 'oda', volumeRef: { name: `${name}-boot` } }, ...(index === 2 ? [{ name: 'local-os', device: 'odb', localDisk: { sizeLimit: '20Gi', image: 'https://images.example.test/linux.raw' } }] : [])],
        },
        status: {
          ...(state ? { state } : {}),
          observedGeneration: index === 0 ? 1 : 2,
          conditions: index === 0 ? [{ type: 'Ready', status: 'True', reason: 'FixtureReported', message: 'Provider reported this condition in the local fixture.', lastTransitionTime: '2026-11-01T12:00:00Z' }] : [],
          networkInterfaces: [{ name: 'primary', state: index === 1 ? 'Pending' : 'Attached', networkInterfaceRef: { name: `${name}-nic` } }],
          volumes: [{ name: 'boot', state: index === 1 ? 'Pending' : 'Attached', volumeRef: { name: `${name}-boot` } }],
        },
      }
      if (index === 5) {
        delete machine.spec.networkInterfaces
        delete machine.spec.volumes
        delete machine.status.networkInterfaces
        delete machine.status.volumes
      }
      return machine
    }),
  }
}

// Explicit related Kubernetes fixtures, not facts inferred from a Machine's state/ref.
// Other references deliberately remain unresolved in this bounded showcase.
export function createMachineRelatedResources (namespace) {
  return {
    networks: [{
      apiVersion: 'networking.ironcore.dev/v1alpha1',
      kind: 'Network',
      metadata: { name: 'showcase-network', namespace, uid: 'fixture-network', creationTimestamp: '2026-01-15T08:00:00Z' },
      spec: { providerID: 'fixture://network' },
      status: { state: 'Available' },
    }],
    networkInterfaces: [{
      apiVersion: 'networking.ironcore.dev/v1alpha1',
      kind: 'NetworkInterface',
      metadata: { namespace, name: 'machine-001-nic' },
      spec: { networkRef: { name: 'showcase-network' }, ipFamilies: ['IPv4', 'IPv6'], ips: [{ value: '192.0.2.10' }, { value: '2001:db8::10' }] },
      status: { state: 'Available', ips: ['192.0.2.10', '2001:db8::10'] },
    }, {
      apiVersion: 'networking.ironcore.dev/v1alpha1',
      kind: 'NetworkInterface',
      metadata: { namespace, name: 'machine-002-nic' },
      spec: { networkRef: { name: 'showcase-network' }, ipFamilies: ['IPv4'], ips: [] },
      status: { state: 'Available' },
    }],
    volumes: [{
      apiVersion: 'storage.ironcore.dev/v1alpha1',
      kind: 'Volume',
      metadata: { namespace, name: 'machine-001-boot' },
      spec: { volumeClassRef: { name: 'showcase-block' }, resources: { storage: '32Gi' } },
      status: { state: 'Available', resources: { storage: '32Gi' } },
    }, {
      apiVersion: 'storage.ironcore.dev/v1alpha1',
      kind: 'Volume',
      metadata: { namespace, name: 'machine-002-boot' },
      spec: { volumeClassRef: { name: 'showcase-block' }, resources: { storage: '64Gi' } },
      status: { state: 'Pending' },
    }],
  }
}

// Explicit cluster-scoped capability fixtures for the read-only class catalog.
export function createMachineClassFixtures () {
  return ['standard-small', 'standard-medium'].map((name, index) => ({
    apiVersion: 'compute.ironcore.dev/v1alpha1',
    kind: 'MachineClass',
    metadata: { name, uid: 'fixture-' + name, creationTimestamp: '2026-01-15T08:00:00Z' },
    capabilities: { cpu: index ? 4 : 2, memory: index ? '8Gi' : '4Gi' },
  }))
}

// Explicit MachinePool fixtures; no capacities inferred from Machines.
export function createMachinePoolFixtures () {
  return ['pool-blue', 'pool-west'].map(name => ({
    apiVersion: 'compute.ironcore.dev/v1alpha1',
    kind: 'MachinePool',
    metadata: { name, uid: 'fixture-' + name, creationTimestamp: '2026-01-15T08:00:00Z' },
    spec: { providerID: 'fixture://' + name },
    status: { state: 'Ready', capacity: { cpu: '8', memory: '16Gi' }, allocatable: { cpu: '6', memory: '12Gi' }, availableMachineClasses: [{ name: 'standard-small' }, { name: 'standard-medium' }] },
  }))
}

export function createVolumeClassFixtures () {
  return [{ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumeClass', metadata: { name: 'general-purpose', uid: 'fixture-volumeclass', creationTimestamp: '2026-11-01T10:00:00Z' }, capabilities: { storage: '1Ti' }, resizePolicy: 'ExpandOnly' }]
}

export function createVolumePoolFixtures () {
  return [{ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'VolumePool', metadata: { name: 'local-storage', uid: 'fixture-volumepool', labels: { 'topology.ironcore.dev/zone': 'local' } }, spec: { providerID: 'fixture://storage' }, status: { state: 'Available', capacity: { storage: '1Ti', 'class/volume.general-purpose': '100' }, allocatable: { storage: '800Gi' }, availableVolumeClasses: [{ name: 'general-purpose' }] } }]
}
