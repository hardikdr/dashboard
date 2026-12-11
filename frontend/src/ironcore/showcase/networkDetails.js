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
export function useNetworkDetails (route) {
  const network = shallowRef(null)
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  async function load (scenario = route.query.fixture) {
    const id = ++requestId
    if (!['NetworkItem', 'NetworkItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { namespace, name } = route.params
    network.value = null
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getNetwork(namespace, name)
        if (id === requestId) {
          network.value = data
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local Network fixture could not be loaded.')
      }
      const item = createMachineRelatedResources(namespace).networks.find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'Network ' + namespace + '/' + name + ' does not exist in these fixtures.' }
      } else {
        network.value = item
      }
    } catch (cause) {
      if (id === requestId) {
        error.value = { code: cause.statusCode ?? (isLocal ? 503 : 500), text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load Network', message: cause.response?.data?.message ?? cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => ['NetworkItem', 'NetworkItemYaml'].includes(route.name),
    () => route.params.namespace,
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { network, loading, error, retry: () => load('populated') }
}
