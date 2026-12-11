// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function machineClassFields (item) {
  return { name: item.metadata?.name, cpu: item.capabilities?.cpu, memory: item.capabilities?.memory, createdAt: item.metadata?.creationTimestamp }
}
const searchFields = ['name', 'cpu', 'memory']
export function searchMachineClasses (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = machineClassFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key] == null ? undefined : String(values[key]).toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed fields
    }])))
  }
}
export function sortMachineClasses (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = machineClassFields(a); const bFields = machineClassFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const machineClassHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'CPU', key: 'cpu' },
  { title: 'MEMORY', key: 'memory' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
