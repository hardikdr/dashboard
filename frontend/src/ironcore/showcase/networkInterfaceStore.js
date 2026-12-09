// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { defineStore } from 'pinia'
import {
  ref,
  shallowRef,
  watch,
} from 'vue'

import { createMachineRelatedResources } from './fixtures'
import { isLocal } from './mode'
import { localApi } from './localApi'
import { localTarget } from './target'

export const useNetworkInterfaceStore = defineStore('ironcore-networkinterfaces', () => {
  const items = shallowRef([])
  const namespace = ref(null)
  const loading = ref(false)
  const error = ref(null)
  const errorCode = ref(500)
  const sortBy = ref([{ key: 'name', order: 'asc' }])
  const selectedColumns = ref({})
  let requestId = 0
  watch(localTarget, () => {
    if (isLocal) {
      cancel()
      error.value = null
    }
  }, { flush: 'sync' })

  async function load (nextNamespace, scenario = 'populated') {
    const id = ++requestId
    namespace.value = nextNamespace
    items.value = []
    error.value = null
    errorCode.value = 500
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.listNetworkInterfaces(nextNamespace)
        if (id === requestId) {
          items.value = data.items.map(item => ({ apiVersion: data.apiVersion, kind: 'NetworkInterface', ...item }))
        }
        return
      }
      await new Promise(resolve => setTimeout(resolve, scenario === 'delayed' ? 800 : 30))
      if (id !== requestId) {
        return
      }
      if (scenario === 'error') {
        throw new Error('The local NetworkInterface fixture could not be loaded.')
      }
      items.value = scenario === 'empty' ? [] : createMachineRelatedResources(nextNamespace).networkInterfaces
    } catch (cause) {
      if (id === requestId) {
        error.value = cause.response?.data?.message ?? cause.message
        errorCode.value = isLocal ? cause.statusCode ?? 503 : 500
      }
    } finally {
      if (id === requestId) {
        loading.value = false
      }
    }
  }

  function cancel () {
    requestId++
    items.value = []
    loading.value = false
  }

  function resetTableSettings () {
    selectedColumns.value = {}
    sortBy.value = [{ key: 'name', order: 'asc' }]
  }

  return { items, namespace, loading, error, errorCode, sortBy, selectedColumns, load, cancel, resetTableSettings }
})
