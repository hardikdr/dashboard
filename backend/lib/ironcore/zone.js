// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import { timeIroncore } from './timing.js'
import { hasAuthorization } from '../services/authorization.js'

const version = 'compute.ironcore.dev/v1alpha1'
const zoneLabel = 'topology.ironcore.dev/zone'
export const zoneReadLimit = 200
const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
export const poolInZone = (pool, zone, name = pool.metadata?.name) => pool.apiVersion === version && pool.kind === 'MachinePool' && !pool.metadata?.namespace && validName(name) && pool.metadata?.name === name && pool.metadata?.labels?.['topology.ironcore.dev/zone'] === zone
const machineIdentity = (machine, namespace, name = machine.metadata?.name) => machine.apiVersion === version && machine.kind === 'Machine' && machine.metadata?.namespace === namespace && validName(name) && machine.metadata?.name === name

function complete (list, kind) {
  if (list.apiVersion !== version || list.kind !== kind + 'List' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('Zone resource discovery is unavailable or exceeds the read limit')
  }
  return list.items
}

// Gardener's SSAR infrastructure checks this same viewer before every read.
// No cached authorization or substituted service user.
export async function authorizeZoneRead (client, resource, verb, namespace, name) {
  let allowed
  try {
    let group = 'compute.ironcore.dev'
    if (resource === 'networkinterfaces' || resource === 'networks') {
      group = 'networking.ironcore.dev'
    } else if (['volumes', 'volumeclasses', 'volumepools'].includes(resource)) {
      group = 'storage.ironcore.dev'
    }
    allowed = await timeIroncore('authorization.' + resource + '.' + verb, () => hasAuthorization({ client }, { resourceAttributes: { group, resource, verb, namespace, name } }))
  } catch {
    throw new httpErrors.ServiceUnavailable('Viewer authorization is unavailable')
  }
  if (!allowed) {
    throw new httpErrors.Forbidden('Viewer access denied')
  }
}

export function readZoneMachines (client, scope, read) {
  return timeIroncore('membership', () => readZoneMachinesInternal(client, scope, read))
}

async function readZoneMachinesInternal (client, { namespace, name, zone }, read) {
  const compute = client['compute.ironcore.dev']
  const getPool = async poolName => {
    if (!validName(poolName)) {
      throw new httpErrors.NotFound('Machine is outside the configured zone')
    }
    await authorizeZoneRead(client, 'machinepools', 'get', undefined, poolName)
    const pool = await read('machinepools', 'get', () => compute.machinepools.get(poolName))
    if (!poolInZone(pool, zone, poolName)) {
      throw new httpErrors.NotFound('Machine is outside the configured zone')
    }
    return pool
  }
  await authorizeZoneRead(client, 'machines', name ? 'get' : 'list', namespace, name)
  if (name) {
    const machine = await read('machines', 'get', () => compute.machines.get(namespace, name))
    if (!machineIdentity(machine, namespace, name)) {
      throw new httpErrors.ServiceUnavailable('The API returned a different Machine identity')
    }
    const pool = await getPool(machine.spec?.machinePoolRef?.name)
    return { machine, pools: [pool] }
  }
  await authorizeZoneRead(client, 'machinepools', 'list')
  const poolList = await read('machinepools', 'list', () => compute.machinepools.list({ labelSelector: zoneLabel + '=' + zone, limit: zoneReadLimit }))
  const pools = complete(poolList, 'MachinePool').filter(pool => poolInZone(pool, zone))
  // The closure retains candidate names only for this request/client/scope. A
  // NIC intersection cannot gain members from newly discovered pools. Each
  // pass still reads Machines and revalidates live pool topology after them.
  const poolNames = pools.map(pool => pool.metadata.name)
  const readPools = async () => {
    // Gardener's pooled HTTP/2 transport can overlap independent pool queries.
    // Each pool is still freshly authorized/read after its own Machine LIST;
    // no response is returned until every candidate has passed verification.
    const limit = pLimit(2)
    const batches = await Promise.allSettled(poolNames.map(poolName => limit(async () => {
      const list = await read('machines', 'list', () => compute.machines.list(namespace, { fieldSelector: 'spec.machinePoolRef.name=' + poolName, limit: zoneReadLimit }))
      const machines = complete(list, 'Machine')
      if (!machines.every(machine => machineIdentity(machine, namespace) && machine.spec?.machinePoolRef?.name === poolName)) {
        throw new httpErrors.ServiceUnavailable('The API did not honor the scoped Machine query')
      }
      // Revalidate live topology after the Machine read; never cache membership.
      await getPool(poolName)
      return machines
    })))
    const failed = batches.find(batch => batch.status === 'rejected')
    if (failed) {
      throw failed.reason
    }
    const items = batches.flatMap(batch => batch.value)
    if (new Set(items.map(machine => machine.metadata.name)).size !== items.length) {
      throw new httpErrors.ServiceUnavailable('Zone membership changed during the read; retry')
    }
    // Several pool queries do not share a Kubernetes collection resourceVersion.
    return { apiVersion: version, kind: 'MachineList', items }
  }
  return {
    list: await readPools(),
    pools,
    async recheck () {
      await authorizeZoneRead(client, 'machines', 'list', namespace)
      return { list: await readPools() }
    },
  }
}
