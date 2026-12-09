// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'
import pLimit from 'p-limit'
import {
  authorizeZoneRead,
  zoneReadLimit,
} from './zone.js'
import { readVolumes } from './volume.js'

const version = 'storage.ironcore.dev/v1alpha1'
const validName = name => typeof name === 'string' && name.length <= 253 && /^[a-z0-9.-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
const validPool = (item, name = item.metadata?.name) => item.apiVersion === version && item.kind === 'VolumePool' && !item.metadata?.namespace && !!item.metadata?.uid && validName(name) && item.metadata?.name === name

async function getPool (client, name, read, zone) {
  await authorizeZoneRead(client, 'volumepools', 'get', undefined, name)
  const item = await read('volumepools', 'get', () => client['storage.ironcore.dev'].volumepools.get(name))
  if (!validPool(item, name)) {
    throw new httpErrors.ServiceUnavailable('The API returned a different VolumePool identity')
  }
  const reportedZone = item.metadata.labels?.['topology.ironcore.dev/zone']
  if (zone && reportedZone && reportedZone !== zone) {
    throw new httpErrors.NotFound('VolumePool topology conflicts with the configured scope')
  }
  return item
}

// Cluster resources use relationships across the configured namespace allowlist.
// Neither a pool label nor Kubernetes LIST permission establishes zone scope.
export async function readVolumePools (client, { namespaces, zone, name }, read) {
  if (!zone) {
    if (name) {
      return getPool(client, name, read)
    }
    await authorizeZoneRead(client, 'volumepools', 'list')
    const list = await read('volumepools', 'list', () => client['storage.ironcore.dev'].volumepools.list({ limit: zoneReadLimit }))
    if (list.apiVersion !== version || list.kind !== 'VolumePoolList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(item => validPool(item)) || new Set(list.items.map(item => item.metadata.name)).size !== list.items.length) {
      throw new httpErrors.ServiceUnavailable('VolumePool discovery is invalid or exceeds the read limit')
    }
    return list
  }
  const discover = async () => {
    const references = new Map()
    for (const namespace of namespaces) {
      const list = await readVolumes(client, { namespace, zone }, read)
      for (const volume of list.items) {
        const reference = volume.spec?.volumePoolRef?.name
        if (!reference) {
          continue
        }
        if (!validName(reference)) {
          throw new httpErrors.ServiceUnavailable('VolumePool reference is invalid')
        }
        if (!references.has(reference)) {
          references.set(reference, [])
        }
        references.get(reference).push(volume)
      }
    }
    if (references.size > zoneReadLimit) {
      throw new httpErrors.ServiceUnavailable('VolumePool discovery exceeds the read limit')
    }
    return references
  }
  const references = await discover()
  if (name && !references.has(name)) {
    throw new httpErrors.NotFound('VolumePool is not referenced by visible Volumes')
  }
  const names = name ? [name] : [...references.keys()]
  const limit = pLimit(2)
  const results = await Promise.allSettled(names.map(name => limit(() => getPool(client, name, read, zone))))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) {
    throw failure.reason
  }
  if (names.length) {
    const fresh = await discover()
    for (const poolName of names) {
      if (!references.get(poolName).some(volume => fresh.get(poolName)?.some(current =>
        current.metadata.namespace === volume.metadata.namespace && current.metadata.name === volume.metadata.name && current.metadata.uid === volume.metadata.uid,
      ))) {
        throw new httpErrors.ServiceUnavailable('VolumePool references changed during discovery; retry')
      }
      const current = await getPool(client, poolName, read, zone)
      const result = results[names.indexOf(poolName)]
      if (current.metadata.uid !== result.value.metadata.uid) {
        throw new httpErrors.ServiceUnavailable('VolumePool identity changed during discovery; retry')
      }
      result.value = current
    }
  }
  return name ? results[0].value : { apiVersion: version, kind: 'VolumePoolList', items: results.map(result => result.value) }
}
