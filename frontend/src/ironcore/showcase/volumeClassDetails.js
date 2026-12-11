// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { createVolumeClassFixtures } from './fixtures'
import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'

// Explicit source selection. Cluster identity is target + name.
export function useVolumeClassDetails (route) {
  const volumeClass = shallowRef(null)
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  async function load (scenario = route.query.fixture) {
    const id = ++requestId
    if (!['VolumeClassItem', 'VolumeClassItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { name } = route.params
    volumeClass.value = null
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getVolumeClass(name)
        if (id === requestId) {
          volumeClass.value = data
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local VolumeClass fixture could not be loaded.')
      }
      const item = createVolumeClassFixtures().find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'VolumeClass ' + name + ' does not exist in these fixtures.' }
      } else {
        volumeClass.value = item
      }
    } catch (cause) {
      if (id === requestId) {
        error.value = { code: cause.statusCode ?? (isLocal ? 503 : 500), text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load VolumeClass', message: cause.response?.data?.message ?? cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => ['VolumeClassItem', 'VolumeClassItemYaml'].includes(route.name),
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { volumeClass, loading, error, retry: () => load('populated') }
}
