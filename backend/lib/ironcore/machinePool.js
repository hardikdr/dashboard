// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import {
  authorizeZoneRead,
  readZoneMachines,
  zoneReadLimit,
  poolInZone,
} from './zone.js'

const version = 'compute.ironcore.dev/v1alpha1'
const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
const validPool = (item, name = item.metadata?.name) => item.apiVersion === version && item.kind === 'MachinePool' && !item.metadata?.namespace && validName(name) && item.metadata?.name === name

async function getPool (client, name, read, zone) {
  await authorizeZoneRead(client, 'machinepools', 'get', undefined, name)
  const item = await read('machinepools', 'get', () => client['compute.ironcore.dev'].machinepools.get(name))
  if (!validPool(item, name)) {
    throw new httpErrors.ServiceUnavailable('The API returned a different MachinePool identity')
  }
  if (zone && !poolInZone(item, zone, name)) {
    throw new httpErrors.NotFound('MachinePool is outside the configured zone')
  }
  return item
}

// Cluster resources use relationships across the configured namespace allowlist.
// Neither a pool name nor Kubernetes LIST permission establishes zone scope.
export async function readMachinePools (client, { namespaces, zone, name }, read) {
  if (!zone) {
    if (name) {
      return getPool(client, name, read)
    }
    await authorizeZoneRead(client, 'machinepools', 'list')
    const list = await read('machinepools', 'list', () => client['compute.ironcore.dev'].machinepools.list({ limit: zoneReadLimit }))
    if (list.apiVersion !== version || list.kind !== 'MachinePoolList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(item => validPool(item)) || new Set(list.items.map(item => item.metadata.name)).size !== list.items.length) {
      throw new httpErrors.ServiceUnavailable('MachinePool discovery is invalid or exceeds the read limit')
    }
    return list
  }
  const discoveries = []
  const references = new Map()
  for (const namespace of namespaces) {
    const discovery = await readZoneMachines(client, { namespace, zone }, read)
    discoveries.push({ namespace, discovery })
    for (const machine of discovery.list.items) {
      const reference = machine.spec?.machinePoolRef?.name
      if (!reference) {
        continue
      }
      if (!validName(reference) || !machine.metadata?.uid) {
        throw new httpErrors.ServiceUnavailable('MachinePool reference discovery returned an invalid identity')
      }
      if (!references.has(reference)) {
        references.set(reference, [])
      }
      references.get(reference).push({ namespace, machine })
    }
  }
  if (references.size > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('MachinePool reference discovery exceeds the read limit')
  }
  if (name && !references.has(name)) {
    throw new httpErrors.NotFound('MachinePool is not referenced by visible Machines')
  }
  const names = name ? [name] : [...references.keys()]
  const limit = pLimit(2)
  const results = await Promise.allSettled(names.map(name => limit(() => getPool(client, name, read, zone))))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) {
    throw failure.reason
  }
  if (names.length) {
    const fresh = new Map()
    for (const { namespace, discovery } of discoveries) {
      const current = await discovery.recheck()
      for (const machine of current.list.items) {
        fresh.set(namespace + '/' + machine.metadata.name, machine)
      }
    }
    for (const poolName of names) {
      if (!references.get(poolName).some(({ namespace, machine }) => {
        const current = fresh.get(namespace + '/' + machine.metadata.name)
        return current?.metadata.uid === machine.metadata.uid && current.spec?.machinePoolRef?.name === poolName
      })) {
        throw new httpErrors.ServiceUnavailable('MachinePool references changed during discovery; retry')
      }
    }
  }
  return name ? results[0].value : { apiVersion: version, kind: 'MachinePoolList', items: results.map(result => result.value) }
}
