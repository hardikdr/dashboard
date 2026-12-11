// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { convertToGibibyte } from '@/utils'

import {
  createMachineList,
  createMachineRelatedResources,
} from './fixtures'
import { isLocal } from './mode'
import { localTarget } from './target'
import {
  localApi,
  machineError,
} from './localApi'

// Explicit source selection. Identity is namespace + name, never name alone.
export function useMachineDetails (route) {
  const machine = shallowRef(null)
  const relatedResources = shallowRef({})
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  async function load (scenario = route.query.fixture) {
    const id = ++requestId
    if (!['MachineItem', 'MachineItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { namespace, name } = route.params
    machine.value = null
    relatedResources.value = {}
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getMachineDetails(namespace, name)
        if (id === requestId) {
          machine.value = data.machine
          relatedResources.value = data.relatedResources
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local Machine fixture could not be loaded.')
      }
      const item = createMachineList(namespace, scenario).items.find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'Machine ' + namespace + '/' + name + ' does not exist in these fixtures.' }
      } else {
        relatedResources.value = createMachineRelatedResources(namespace)
        machine.value = item
      }
    } catch (cause) {
      if (id === requestId) {
        error.value = isLocal ? machineError(cause) : { code: 500, text: 'Unable to load Machine', message: cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => ['MachineItem', 'MachineItemYaml'].includes(route.name),
    () => route.params.namespace,
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { machine, relatedResources, loading, error, retry: () => load('populated') }
}

// Join by attachment slot name, retaining desired and observed references separately.
// Include status-only slots: removal from spec does not imply completed detachment.
export function machineAttachments (machine, field, refField, resources = [], related = {}) {
  const desired = machine.spec?.[field] ?? [] // eslint-disable-line security/detect-object-injection -- two fixed attachment fields
  const observed = machine.status?.[field] ?? [] // eslint-disable-line security/detect-object-injection -- two fixed attachment fields
  const names = [...new Set([...desired, ...observed].map(item => item.name))]
  return names.map(name => {
    const spec = desired.find(item => item.name === name)
    const status = observed.find(item => item.name === name)
    const desiredRef = spec?.[refField]?.name // eslint-disable-line security/detect-object-injection -- two fixed reference fields
    const observedRef = status?.[refField]?.name // eslint-disable-line security/detect-object-injection -- two fixed reference fields
    // Pinned compute/v1alpha1/util.go: match a canonical ephemeral Volume only
    // among actual authorized objects, with exact controller UID and provenance.
    // A status attachment slot name alone never establishes resource identity.
    const ephemeralVolume = field === 'volumes' && spec?.ephemeral?.volumeTemplate && !desiredRef
      ? resources.find(item => item.apiVersion === 'storage.ironcore.dev/v1alpha1' && item.kind === 'Volume' && item.metadata?.namespace === machine.metadata?.namespace && item.metadata?.name === machine.metadata?.name + '-' + name && item.metadata?.annotations?.['common.ironcore.dev/ephemeral-managed-by'] === 'ephemeral-manager' && item.metadata?.ownerReferences?.some(owner => owner.controller === true && owner.apiVersion === 'compute.ironcore.dev/v1alpha1' && owner.kind === 'Machine' && owner.name === machine.metadata?.name && owner.uid === machine.metadata?.uid))
      : undefined
    const reference = ephemeralVolume?.metadata.name || observedRef || desiredRef
    const kind = field === 'networkInterfaces' ? 'NetworkInterface' : 'Volume'
    // On a discrepancy, resolve the observed object; never substitute desired facts.
    const group = kind === 'NetworkInterface' ? 'networking' : 'storage'
    const candidate = field === 'volumes' && spec?.ephemeral?.volumeTemplate && !desiredRef
      ? ephemeralVolume
      : reference && resources.find(item => item.apiVersion === group + '.ironcore.dev/v1alpha1' && item.kind === kind && item.metadata?.namespace === machine.metadata?.namespace && item.metadata?.name === reference)
    const claim = kind === 'NetworkInterface' ? candidate?.spec?.machineRef : candidate?.spec?.claimRef
    const identityConflict = !!claim && (claim.name !== machine.metadata?.name || claim.uid !== machine.metadata?.uid)
    const resource = identityConflict ? undefined : candidate
    const network = resource?.spec?.networkRef?.name ?? (!reference ? spec?.ephemeral?.networkInterfaceTemplate?.spec?.networkRef?.name : undefined)
    const networkResource = related.networks?.find(item => item.apiVersion === 'networking.ironcore.dev/v1alpha1' && item.kind === 'Network' && item.metadata?.namespace === machine.metadata?.namespace && item.metadata?.name === network)
    return {
      name,
      desiredRef,
      observedRef,
      reference,
      resource,
      identityConflict,
      claim,
      state: status?.state,
      resourceState: resource?.status?.state,
      device: spec?.device,
      transition: status?.lastStateTransitionTime,
      source: attachmentSource(spec),
      image: resource?.spec?.dataSource?.osImage?.image ?? spec?.localDisk?.image ?? spec?.ephemeral?.volumeTemplate?.spec?.dataSource?.osImage?.image,
      size: spec?.localDisk?.sizeLimit ?? spec?.emptyDisk?.sizeLimit,
      network,
      networkResource,
      ips: resource?.status?.ips ?? [],
      requestedIPs: (resource?.spec?.ips ?? []).flatMap(ip => ip.value ? [ip.value] : []),
      volumeClass: resource?.spec?.volumeClassRef?.name,
      volumePool: resource?.spec?.volumePoolRef?.name,
      capacity: resource?.status?.resources?.storage,
      requestedCapacity: resource?.spec?.resources?.storage,
    }
  })
}

export function machineComputeResources (machine, related) {
  const machineClass = related.machineClasses?.find(item => item.apiVersion === 'compute.ironcore.dev/v1alpha1' && item.kind === 'MachineClass' && !item.metadata?.namespace && item.metadata?.name === machine.spec?.machineClassRef?.name)
  const machinePool = related.machinePools?.find(item => item.apiVersion === 'compute.ironcore.dev/v1alpha1' && item.kind === 'MachinePool' && !item.metadata?.namespace && item.metadata?.name === machine.spec?.machinePoolRef?.name)
  return { machineClass, machinePool }
}

// Compact display only. Keep the complete capabilities and Machine untouched.
export function machineClassSummary (capabilities) {
  capabilities = capabilities ?? {}
  const parts = []
  if (capabilities.cpu != null) {
    const cpu = String(capabilities.cpu)
    const match = /^([\d.]+)(m)?$/.exec(cpu)
    const cores = match ? Number(match[1]) / (match[2] ? 1000 : 1) : NaN
    parts.push(Number.isFinite(cores) && Number(match[1]) <= Number.MAX_SAFE_INTEGER ? cores + ' vCPU' : 'CPU: ' + cpu)
  }
  if (capabilities.memory != null) {
    const memory = String(capabilities.memory)
    // Gardener's unitless conversion assumes GB; Kubernetes unitless quantities
    // are bytes. Reuse its binary-unit conversion only where semantics agree.
    if (/^[\d.]+[KMGTPE]i$/.test(memory) && Number.isFinite(Number(memory.slice(0, -2)))) {
      const gib = convertToGibibyte(memory)
      parts.push(Number.isFinite(gib) ? gib + ' GiB' : 'Memory: ' + memory)
    } else {
      parts.push('Memory: ' + memory)
    }
  }
  return parts.join(' · ') || 'CPU and memory not reported'
}

export const resourceQuantities = resources => Object.entries(resources ?? {}).map(([name, quantity]) => name + ': ' + quantity).join(', ') || 'Not reported'

function attachmentSource (spec) {
  if (!spec) {
    return 'Status only'
  }
  if (spec.ephemeral) {
    return 'Ephemeral'
  }
  if (spec.localDisk) {
    return 'Local disk'
  }
  if (spec.emptyDisk) {
    return 'Empty disk (deprecated)'
  }
  return 'Reference'
}
