// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'

import {
  createMachinePoolFixtures,
  createMachineClassFixtures,
} from './fixtures'
import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'

// Explicit source selection. Cluster identity is target + name.
export function useMachinePoolDetails (route) {
  const machinePool = shallowRef(null)
  const navigableClasses = shallowRef([])
  const classLookupFailed = ref(false)
  const loading = ref(false)
  const error = shallowRef(null)
  let requestId = 0
  function navigationFailed (id) {
    if (id === requestId) {
      classLookupFailed.value = true
    }
  }
  async function authorizeLocalClass (name, id) {
    try {
      await localApi.getMachineClass(name)
      if (id === requestId) {
        navigableClasses.value = [...navigableClasses.value, name]
      }
    } catch {
      navigationFailed(id)
    }
  }
  async function loadClassNavigation (pool, id) {
    try {
      const result = await localApi.listMachineClasses()
      if (id !== requestId) {
        return
      }
      const names = result.data.items.map(item => item.metadata.name)
      if (localTarget.value.zone) {
        navigableClasses.value = names
        return
      }
      // Local LIST permission alone does not establish exact GET access.
      const reported = pool.status.availableMachineClasses.filter(reference => names.includes(reference.name))
      for (const reference of reported) {
        if (id !== requestId) {
          return
        }
        await authorizeLocalClass(reference.name, id)
      }
    } catch {
      navigationFailed(id)
    }
  }
  async function load (scenario = route.query.fixture) {
    const id = ++requestId
    if (!['MachinePoolItem', 'MachinePoolItemYaml'].includes(route.name)) {
      loading.value = false
      return
    }
    const { name } = route.params
    navigableClasses.value = []
    classLookupFailed.value = false
    machinePool.value = null
    error.value = null
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.getMachinePool(name)
        if (id === requestId) {
          machinePool.value = data
        }
        if (id === requestId && route.name === 'MachinePoolItem' && data.status?.availableMachineClasses?.length) {
          await loadClassNavigation(data, id)
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local MachinePool fixture could not be loaded.')
      }
      const item = createMachinePoolFixtures().find(item => item.metadata.name === name)
      if (!item) {
        error.value = { code: 404, text: 'Not Found', message: 'MachinePool ' + name + ' does not exist in these fixtures.' }
      } else {
        machinePool.value = item
        navigableClasses.value = createMachineClassFixtures().map(item => item.metadata.name)
      }
    } catch (cause) {
      if (id === requestId) {
        error.value = { code: cause.statusCode ?? (isLocal ? 503 : 500), text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load MachinePool', message: cause.response?.data?.message ?? cause.message }
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }
  watch([
    () => route.name,
    () => route.params.name,
    () => route.query.fixture,
    () => isLocal ? localTarget.value : null,
  ], () => load(), { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    requestId++
  })
  return { machinePool, navigableClasses, classLookupFailed, loading, error, retry: () => load('populated') }
}
