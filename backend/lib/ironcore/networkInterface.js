// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import {
  authorizeZoneRead,
  readZoneMachines,
  zoneReadLimit,
} from './zone.js'

const references = (machine, name) => [...(machine.spec?.networkInterfaces ?? []), ...(machine.status?.networkInterfaces ?? [])].some(slot => slot.networkInterfaceRef?.name === name)
const matchesClaim = (nic, machine) => !nic.spec?.machineRef || (nic.spec.machineRef.name === machine.metadata.name && nic.spec.machineRef.uid === machine.metadata.uid)
const version = 'networking.ironcore.dev/v1alpha1'
const identity = (nic, namespace) => nic.apiVersion === version && nic.kind === 'NetworkInterface' && nic.metadata?.namespace === namespace && typeof nic.metadata?.name === 'string'

// One bounded NIC collection read, never a GET for each row. Dev membership is
// rechecked in scoped batches using the existing authoritative topology reader.
export async function listNetworkInterfaces (client, { namespace, zone }, read) {
  const observation = zone ? await readZoneMachines(client, { namespace, zone }, read) : null
  const before = observation?.list.items
  await authorizeZoneRead(client, 'networkinterfaces', 'list', namespace)
  if (before && !before.some(machine => [...(machine.spec?.networkInterfaces ?? []), ...(machine.status?.networkInterfaces ?? [])].some(slot => slot.networkInterfaceRef?.name))) {
    return { apiVersion: version, kind: 'NetworkInterfaceList', items: [] }
  }
  const list = await read('networkinterfaces', 'list', () => client['networking.ironcore.dev'].networkinterfaces.list(namespace, { limit: zoneReadLimit }))
  if (list.apiVersion !== version || list.kind !== 'NetworkInterfaceList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(nic => identity(nic, namespace)) || new Set(list.items.map(nic => nic.metadata.name)).size !== list.items.length) {
    throw new httpErrors.ServiceUnavailable('NetworkInterface discovery is unavailable or exceeds the read limit')
  }
  if (!zone) {
    return list
  }
  const after = (await observation.recheck()).list.items
  const current = new Map(after.map(machine => [machine.metadata.name, machine]))
  const items = list.items.filter(nic => before.some(machine => {
    const fresh = current.get(machine.metadata.name)
    return fresh && machine.metadata.uid && fresh.metadata.uid === machine.metadata.uid && references(machine, nic.metadata.name) && references(fresh, nic.metadata.name) && matchesClaim(nic, machine) && matchesClaim(nic, fresh)
  }))
  // Membership is an intersection of observations, not a synthetic collection RV.
  return { apiVersion: version, kind: 'NetworkInterfaceList', items }
}

// Direct URLs use current topology/references, never caller-supplied Machine names.
export async function readNetworkInterface (client, { namespace, name, zone }, read) {
  let candidates
  if (zone) {
    const { list } = await readZoneMachines(client, { namespace, zone }, read)
    candidates = list.items.filter(machine => references(machine, name))
    if (!candidates.length) {
      throw new httpErrors.NotFound('NetworkInterface is outside the configured zone or is not referenced')
    }
  }
  await authorizeZoneRead(client, 'networkinterfaces', 'get', namespace, name)
  const nic = await read('networkinterfaces', 'get', () => client['networking.ironcore.dev'].networkinterfaces.get(namespace, name))
  if (nic.apiVersion !== 'networking.ironcore.dev/v1alpha1' || nic.kind !== 'NetworkInterface' || nic.metadata?.namespace !== namespace || nic.metadata?.name !== name) {
    throw new httpErrors.ServiceUnavailable('The API returned a different NetworkInterface identity')
  }
  if (zone) {
    const candidate = candidates.find(machine => matchesClaim(nic, machine))
    if (!candidate) {
      throw new httpErrors.NotFound('NetworkInterface claim is outside the configured zone')
    }
    // Recheck Machine, UID and pool after the NIC read; never cache membership.
    const { machine } = await readZoneMachines(client, { namespace, name: candidate.metadata.name, zone }, read)
    if (machine.metadata.uid !== candidate.metadata.uid || !references(machine, name) || !matchesClaim(nic, machine)) {
      throw new httpErrors.NotFound('NetworkInterface reference changed; retry')
    }
  }
  return nic
}
