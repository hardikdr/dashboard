// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { createMachineRelatedResources } from './fixtures'
import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'

// Explicit source selection. Identity is namespace + name, never name alone.
export function useVolumeDetails (route) {
  const volume = shallowRef(null)
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  async function load (scenario = route.query.fixture, retain = false) {
    const id = ++requestId
    if (!['VolumeItem', 'VolumeItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { namespace, name } = route.params
    if (!isLocal || !retain || volume.value?.metadata?.namespace !== namespace || volume.value?.metadata?.name !== name) {
      volume.value = null
    }
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getVolume(namespace, name)
        if (id === requestId) {
          volume.value = data
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local Volume fixture could not be loaded.')
      }
      const item = createMachineRelatedResources(namespace).volumes.find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'Volume ' + namespace + '/' + name + ' does not exist in these fixtures.' }
      } else {
        volume.value = item
      }
    } catch (cause) {
      if (id === requestId) {
        volume.value = null
        error.value = { code: cause.statusCode ?? (isLocal ? 503 : 500), text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load Volume', message: cause.response?.data?.message ?? cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => ['VolumeItem', 'VolumeItemYaml'].includes(route.name),
    () => route.params.namespace,
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { volume, loading, error, retry: () => load('populated', true) }
}
