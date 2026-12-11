// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { createMachineClassFixtures } from './fixtures'
import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'

// Explicit source selection. Cluster identity is target + name.
export function useMachineClassDetails (route) {
  const machineClass = shallowRef(null)
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  async function load (scenario = route.query.fixture) {
    const id = ++requestId
    if (!['MachineClassItem', 'MachineClassItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { name } = route.params
    machineClass.value = null
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getMachineClass(name)
        if (id === requestId) {
          machineClass.value = data
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local MachineClass fixture could not be loaded.')
      }
      const item = createMachineClassFixtures().find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'MachineClass ' + name + ' does not exist in these fixtures.' }
      } else {
        machineClass.value = item
      }
    } catch (cause) {
      if (id === requestId) {
        error.value = { code: cause.statusCode ?? (isLocal ? 503 : 500), text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load MachineClass', message: cause.response?.data?.message ?? cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => ['MachineClassItem', 'MachineClassItemYaml'].includes(route.name),
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { machineClass, loading, error, retry: () => load('populated') }
}
