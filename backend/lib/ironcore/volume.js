// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import {
  authorizeZoneRead,
  readZoneMachines,
  zoneReadLimit,
} from './zone.js'

const version = 'storage.ironcore.dev/v1alpha1'
const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
const explicitNames = machine => [
  ...(machine.spec?.volumes ?? []),
  // An active ephemeral slot uses the controller's canonical name. A provider
  // may report just the slot name (root) in status; keep that raw data intact.
  ...(machine.status?.volumes ?? []).filter(slot => !(machine.spec?.volumes ?? []).some(desired => desired.name === slot.name && desired.ephemeral && !desired.volumeRef)),
].map(slot => slot.volumeRef?.name).filter(Boolean)
// Pinned compute/v1alpha1/util.go and machine_ephemeralvolume_controller.go:
// an ephemeral slot creates <machine name>-<slot name>, with a Machine owner.
// These are GET candidates only; a template never substitutes for an API object.
const ephemeralNames = machine => (machine.spec?.volumes ?? []).filter(slot => slot.ephemeral?.volumeTemplate && !slot.volumeRef).map(slot => {
  if (!validName(slot.name)) {
    throw new httpErrors.ServiceUnavailable('Volume discovery returned an invalid ephemeral slot')
  }
  return machine.metadata.name + '-' + slot.name
})
const references = (machine, volume) => {
  if (explicitNames(machine).includes(volume.metadata.name)) {
    return true
  }
  return ephemeralNames(machine).includes(volume.metadata.name) &&
    volume.metadata.annotations?.['common.ironcore.dev/ephemeral-managed-by'] === 'ephemeral-manager' &&
    volume.metadata.ownerReferences?.some(owner => owner.controller === true && owner.apiVersion === 'compute.ironcore.dev/v1alpha1' && owner.kind === 'Machine' && owner.name === machine.metadata.name && owner.uid === machine.metadata.uid)
}
const matchesClaim = (volume, machine) => !volume.spec?.claimRef || (volume.spec.claimRef.name === machine.metadata.name && volume.spec.claimRef.uid === machine.metadata.uid)
const machineIdentity = (machine, namespace) => machine.apiVersion === 'compute.ironcore.dev/v1alpha1' && machine.kind === 'Machine' && machine.metadata?.namespace === namespace && validName(machine.metadata?.name) && !!machine.metadata?.uid

async function observeMachines (client, scope, read) {
  if (scope.zone) {
    const observation = await readZoneMachines(client, scope, read)
    return { items: observation.list.items, recheck: async () => (await observation.recheck()).list.items }
  }
  const load = async () => {
    await authorizeZoneRead(client, 'machines', 'list', scope.namespace)
    const list = await read('machines', 'list', () => client['compute.ironcore.dev'].machines.list(scope.namespace, { limit: zoneReadLimit }))
    if (list.apiVersion !== 'compute.ironcore.dev/v1alpha1' || list.kind !== 'MachineList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(machine => machineIdentity(machine, scope.namespace)) || new Set(list.items.map(machine => machine.metadata.name)).size !== list.items.length) {
      throw new httpErrors.ServiceUnavailable('Volume Machine discovery is unavailable or exceeds the read limit')
    }
    return list.items
  }
  return { items: await load(), recheck: load }
}

// Resolve actual objects from authorized explicit references or verified
// controller-owned ephemeral slots. Embedded disks never become Volume rows.
export async function readVolumes (client, { namespace, name, zone }, read) {
  const observation = await observeMachines(client, { namespace, zone }, read)
  return resolveVolumes(client, { namespace, name }, read, observation)
}

// Detail reads reuse the same ownership/claim resolver, bounded to this already
// authorized Machine. Recheck its live UID/references and zone topology.
export async function readMachineVolumes (client, { machine, zone }, read) {
  const { namespace, name } = machine.metadata
  if (!machineIdentity(machine, namespace)) {
    throw new httpErrors.ServiceUnavailable('Invalid Machine identity for Volume resolution')
  }
  const observation = {
    items: [machine],
    recheck: async () => {
      if (zone) {
        return [(await readZoneMachines(client, { namespace, name, zone }, read)).machine]
      }
      await authorizeZoneRead(client, 'machines', 'get', namespace, name)
      const fresh = await read('machines', 'get', () => client['compute.ironcore.dev'].machines.get(namespace, name))
      if (!machineIdentity(fresh, namespace) || fresh.metadata.name !== name) {
        throw new httpErrors.ServiceUnavailable('Machine identity changed during Volume resolution')
      }
      return [fresh]
    },
  }
  return (await resolveVolumes(client, { namespace }, read, observation)).items
}

async function resolveVolumes (client, { namespace, name }, read, observation) {
  if (observation.items.length > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('Volume Machine discovery exceeds the read limit')
  }
  const candidates = new Map()
  for (const machine of observation.items) {
    if (!machineIdentity(machine, namespace)) {
      throw new httpErrors.ServiceUnavailable('Volume reference discovery returned an invalid identity')
    }
    const names = [...explicitNames(machine), ...ephemeralNames(machine)]
    if (!names.every(validName)) {
      throw new httpErrors.ServiceUnavailable('Volume reference discovery returned an invalid identity')
    }
    if (!names.length) {
      continue
    }
    await authorizeZoneRead(client, 'machines', 'get', namespace, machine.metadata.name)
    for (const reference of names) {
      if (name && reference !== name) {
        continue
      }
      if (!candidates.has(reference)) {
        candidates.set(reference, [])
      }
      if (!candidates.get(reference).includes(machine)) {
        candidates.get(reference).push(machine)
      }
    }
  }
  if (candidates.size > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('Volume discovery exceeds the read limit')
  }
  if (name && !candidates.has(name)) {
    throw new httpErrors.NotFound('Volume is outside the configured scope or is not referenced')
  }
  const limit = pLimit(2)
  const results = await Promise.allSettled([...candidates.keys()].map(reference => limit(async () => {
    await authorizeZoneRead(client, 'volumes', 'get', namespace, reference)
    let volume
    try {
      volume = await read('volumes', 'get', () => client['storage.ironcore.dev'].volumes.get(namespace, reference))
    } catch (cause) {
      if (!name && cause.statusCode === 404) {
        return null
      }
      throw cause
    }
    if (volume.apiVersion !== version || volume.kind !== 'Volume' || volume.metadata?.namespace !== namespace || volume.metadata?.name !== reference || !volume.metadata?.uid) {
      throw new httpErrors.ServiceUnavailable('The API returned a different Volume identity')
    }
    if (!candidates.get(reference).some(machine => references(machine, volume) && matchesClaim(volume, machine))) {
      if (name) {
        throw new httpErrors.NotFound('Volume claim is outside the configured scope')
      }
      return null
    }
    return volume
  })))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) {
    throw failure.reason
  }
  const items = results.map(result => result.value).filter(Boolean)
  if (candidates.size) {
    const after = await observation.recheck()
    if (after.length > zoneReadLimit) {
      throw new httpErrors.ServiceUnavailable('Volume Machine discovery exceeds the read limit')
    }
    const current = new Map(after.map(machine => [machine.metadata.name, machine]))
    for (const volume of items) {
      const original = candidates.get(volume.metadata.name)
      const retained = original.filter(machine => {
        const fresh = current.get(machine.metadata.name)
        return fresh && fresh.metadata.uid === machine.metadata.uid && references(machine, volume) && references(fresh, volume) && matchesClaim(volume, machine) && matchesClaim(volume, fresh)
      })
      if (!retained.length) {
        throw new httpErrors.ServiceUnavailable('Volume references changed during discovery; retry')
      }
      for (const machine of retained) {
        await authorizeZoneRead(client, 'machines', 'get', namespace, machine.metadata.name)
      }
      await authorizeZoneRead(client, 'volumes', 'get', namespace, volume.metadata.name)
    }
  }
  return name ? items[0] : { apiVersion: version, kind: 'VolumeList', items }
}
