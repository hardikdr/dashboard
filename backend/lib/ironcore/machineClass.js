// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import {
  authorizeZoneRead,
  readZoneMachines,
  zoneReadLimit,
} from './zone.js'

const version = 'compute.ironcore.dev/v1alpha1'
const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
const validClass = (item, name = item.metadata?.name) => item.apiVersion === version && item.kind === 'MachineClass' && !item.metadata?.namespace && validName(name) && item.metadata?.name === name

async function getClass (client, name, read) {
  await authorizeZoneRead(client, 'machineclasses', 'get', undefined, name)
  const item = await read('machineclasses', 'get', () => client['compute.ironcore.dev'].machineclasses.get(name))
  if (!validClass(item, name)) {
    throw new httpErrors.ServiceUnavailable('The API returned a different MachineClass identity')
  }
  return item
}

// Cluster resources use relationships across the configured namespace allowlist.
// Neither a class label nor Kubernetes LIST permission establishes zone scope.
export async function readMachineClasses (client, { namespaces, zone, name }, read) {
  if (!zone) {
    if (name) {
      return getClass(client, name, read)
    }
    await authorizeZoneRead(client, 'machineclasses', 'list')
    const list = await read('machineclasses', 'list', () => client['compute.ironcore.dev'].machineclasses.list({ limit: zoneReadLimit }))
    if (list.apiVersion !== version || list.kind !== 'MachineClassList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(item => validClass(item)) || new Set(list.items.map(item => item.metadata.name)).size !== list.items.length) {
      throw new httpErrors.ServiceUnavailable('MachineClass discovery is invalid or exceeds the read limit')
    }
    return list
  }
  const discoveries = []
  const references = new Map()
  for (const namespace of namespaces) {
    const discovery = await readZoneMachines(client, { namespace, zone }, read)
    discoveries.push({ namespace, discovery })
    for (const machine of discovery.list.items) {
      const reference = machine.spec?.machineClassRef?.name
      if (!reference) {
        continue
      }
      if (!validName(reference) || !machine.metadata?.uid) {
        throw new httpErrors.ServiceUnavailable('MachineClass reference discovery returned an invalid identity')
      }
      if (!references.has(reference)) {
        references.set(reference, [])
      }
      references.get(reference).push({ namespace, machine })
    }
  }
  if (references.size > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('MachineClass reference discovery exceeds the read limit')
  }
  if (name && !references.has(name)) {
    throw new httpErrors.NotFound('MachineClass is not referenced by visible Machines')
  }
  const names = name ? [name] : [...references.keys()]
  const limit = pLimit(2)
  const results = await Promise.allSettled(names.map(name => limit(() => getClass(client, name, read))))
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
    for (const className of names) {
      if (!references.get(className).some(({ namespace, machine }) => {
        const current = fresh.get(namespace + '/' + machine.metadata.name)
        return current?.metadata.uid === machine.metadata.uid && current.spec?.machineClassRef?.name === className
      })) {
        throw new httpErrors.ServiceUnavailable('MachineClass references changed during discovery; retry')
      }
    }
  }
  return name ? results[0].value : { apiVersion: version, kind: 'MachineClassList', items: results.map(result => result.value) }
}
