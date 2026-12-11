// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { defineStore } from 'pinia'
import {
  ref,
  shallowRef,
  watch,
} from 'vue'

import { createMachineClassFixtures } from './fixtures'
import { isLocal } from './mode'
import { localApi } from './localApi'
import { localTarget } from './target'

export const useMachineClassStore = defineStore('ironcore-machineclasses', () => {
  const items = shallowRef([])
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

  async function load (scenario = 'populated') {
    const id = ++requestId
    items.value = []
    error.value = null
    errorCode.value = 500
    loading.value = true
    try {
      if (isLocal) {
        const { data } = await localApi.listMachineClasses()
        if (id === requestId) {
          items.value = data.items.map(item => ({ apiVersion: data.apiVersion, kind: 'MachineClass', ...item }))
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
      items.value = scenario === 'empty' ? [] : createMachineClassFixtures()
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

  return { items, loading, error, errorCode, sortBy, selectedColumns, load, cancel, resetTableSettings }
})
