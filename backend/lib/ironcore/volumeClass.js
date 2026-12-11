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
const validClass = (item, name = item.metadata?.name) => item.apiVersion === version && item.kind === 'VolumeClass' && !item.metadata?.namespace && !!item.metadata?.uid && validName(name) && item.metadata?.name === name

async function getClass (client, name, read) {
  await authorizeZoneRead(client, 'volumeclasses', 'get', undefined, name)
  const item = await read('volumeclasses', 'get', () => client['storage.ironcore.dev'].volumeclasses.get(name))
  if (!validClass(item, name)) {
    throw new httpErrors.ServiceUnavailable('The API returned a different VolumeClass identity')
  }
  return item
}

// Cluster resources use relationships across the configured namespace allowlist.
// Neither a class label nor Kubernetes LIST permission establishes zone scope.
export async function readVolumeClasses (client, { namespaces, zone, name }, read) {
  if (!zone) {
    if (name) {
      return getClass(client, name, read)
    }
    await authorizeZoneRead(client, 'volumeclasses', 'list')
    const list = await read('volumeclasses', 'list', () => client['storage.ironcore.dev'].volumeclasses.list({ limit: zoneReadLimit }))
    if (list.apiVersion !== version || list.kind !== 'VolumeClassList' || !Array.isArray(list.items) || list.metadata?.continue || list.items.length > zoneReadLimit || !list.items.every(item => validClass(item)) || new Set(list.items.map(item => item.metadata.name)).size !== list.items.length) {
      throw new httpErrors.ServiceUnavailable('VolumeClass discovery is invalid or exceeds the read limit')
    }
    return list
  }
  const discover = async () => {
    const references = new Map()
    for (const namespace of namespaces) {
      const list = await readVolumes(client, { namespace, zone }, read)
      for (const volume of list.items) {
        const reference = volume.spec?.volumeClassRef?.name
        if (!reference) {
          continue
        }
        if (!validName(reference)) {
          throw new httpErrors.ServiceUnavailable('VolumeClass reference is invalid')
        }
        if (!references.has(reference)) {
          references.set(reference, [])
        }
        references.get(reference).push(volume)
      }
    }
    if (references.size > zoneReadLimit) {
      throw new httpErrors.ServiceUnavailable('VolumeClass discovery exceeds the read limit')
    }
    return references
  }
  const references = await discover()
  if (name && !references.has(name)) {
    throw new httpErrors.NotFound('VolumeClass is not referenced by visible Volumes')
  }
  const names = name ? [name] : [...references.keys()]
  const limit = pLimit(2)
  const results = await Promise.allSettled(names.map(name => limit(() => getClass(client, name, read))))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) {
    throw failure.reason
  }
  if (names.length) {
    const fresh = await discover()
    for (const className of names) {
      if (!references.get(className).some(volume => fresh.get(className)?.some(current =>
        current.metadata.namespace === volume.metadata.namespace && current.metadata.name === volume.metadata.name && current.metadata.uid === volume.metadata.uid,
      ))) {
        throw new httpErrors.ServiceUnavailable('VolumeClass references changed during discovery; retry')
      }
      await authorizeZoneRead(client, 'volumeclasses', 'get', undefined, className)
    }
  }
  return name ? results[0].value : { apiVersion: version, kind: 'VolumeClassList', items: results.map(result => result.value) }
}
