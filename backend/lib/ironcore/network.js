// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import {
  authorizeZoneRead,
  zoneReadLimit,
} from './zone.js'
import {
  listNetworkInterfaces,
  readNetworkInterface,
} from './networkInterface.js'

const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)

async function getNetwork (client, namespace, name, read) {
  await authorizeZoneRead(client, 'networks', 'get', namespace, name)
  const network = await read('networks', 'get', () => client['networking.ironcore.dev'].networks.get(namespace, name))
  if (network.apiVersion !== 'networking.ironcore.dev/v1alpha1' || network.kind !== 'Network' || network.metadata?.namespace !== namespace || network.metadata?.name !== name) {
    throw new httpErrors.ServiceUnavailable('The API returned a different Network identity')
  }
  return network
}

// Request-local relationship resolution, never a namespace-wide Network LIST.
// Local uses its allowed namespace NICs; only Dev invokes the F topology reader.
export async function listNetworks (client, { namespace, zone }, read) {
  const scope = { namespace, zone }
  const before = (await listNetworkInterfaces(client, scope, read)).items
  const references = new Map()
  for (const nic of before) {
    const name = nic.spec?.networkRef?.name
    if (!name) {
      continue
    }
    if (!validName(name) || !validName(nic.metadata.name) || !nic.metadata.uid) {
      throw new httpErrors.ServiceUnavailable('Network reference discovery returned an invalid identity')
    }
    if (!references.has(name)) {
      references.set(name, [])
    }
    references.get(name).push(nic)
  }
  if (references.size > zoneReadLimit) {
    throw new httpErrors.ServiceUnavailable('Network reference discovery exceeds the read limit')
  }
  const limit = pLimit(2)
  const names = [...references.keys()]
  const reads = await Promise.allSettled(names.map(name => limit(() => getNetwork(client, namespace, name, read))))
  const failure = reads.find(result => result.status === 'rejected')
  if (failure) {
    throw failure.reason
  }
  if (names.length) {
    // Revalidate all relationships in bounded batches, rather than repeating
    // Machine/pool discovery and NIC GET for each Network. No partial result.
    const after = (await listNetworkInterfaces(client, scope, read)).items
    const current = new Map(after.map(nic => [nic.metadata.name, nic]))
    for (const name of names) {
      if (!references.get(name).some(nic => {
        const fresh = current.get(nic.metadata.name)
        return fresh?.metadata.uid === nic.metadata.uid && fresh.spec?.networkRef?.name === name
      })) {
        throw new httpErrors.ServiceUnavailable('Network references changed during discovery; retry')
      }
    }
  }
  return { apiVersion: 'networking.ironcore.dev/v1alpha1', kind: 'NetworkList', items: reads.map(result => result.value) }
}

// Networks have no authoritative zone label. An authorized NIC attached to a
// verified F Machine must establish reachability before and after the read.
export async function readNetwork (client, { namespace, name, zone }, read) {
  let candidate
  if (zone) {
    const list = await listNetworkInterfaces(client, { namespace, zone }, read)
    candidate = list.items.find(nic => nic.spec?.networkRef?.name === name && nic.metadata?.uid)
    if (!candidate) {
      throw new httpErrors.NotFound('Network is outside the configured zone or is not referenced')
    }
    const nicName = candidate.metadata.name
    if (nicName.length > 253 || !/^[a-z0-9.-]+$/.test(nicName) || !/^[a-z0-9]/.test(nicName) || !/[a-z0-9]$/.test(nicName)) {
      throw new httpErrors.ServiceUnavailable('The API returned an invalid NetworkInterface identity')
    }
  }
  const network = await getNetwork(client, namespace, name, read)
  if (zone) {
    // Includes NIC GET authorization, Machine UID/claim/reference and pool topology.
    const fresh = await readNetworkInterface(client, { namespace, name: candidate.metadata.name, zone }, read)
    if (fresh.metadata?.uid !== candidate.metadata.uid || fresh.spec?.networkRef?.name !== name) {
      throw new httpErrors.NotFound('Network reference changed; retry')
    }
  }
  return network
}
