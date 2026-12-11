// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function volumeClassFields (item) {
  return { name: item.metadata?.name, storage: item.capabilities?.storage, iops: item.capabilities?.iops, tps: item.capabilities?.tps, resizePolicy: item.resizePolicy, createdAt: item.metadata?.creationTimestamp }
}
const searchFields = ['name', 'storage', 'iops', 'tps', 'resizePolicy']
export function searchVolumeClasses (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = volumeClassFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key] == null ? undefined : String(values[key]).toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed fields
    }])))
  }
}
export function sortVolumeClasses (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = volumeClassFields(a); const bFields = volumeClassFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const volumeClassHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'STORAGE', key: 'storage', defaultSelected: false },
  { title: 'IOPS', key: 'iops' },
  { title: 'THROUGHPUT', key: 'tps' },
  { title: 'RESIZE POLICY', key: 'resizePolicy' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
