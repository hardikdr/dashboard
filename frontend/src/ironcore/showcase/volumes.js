// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function volumeFields (item) {
  return {
    name: item.metadata?.name,
    namespace: item.metadata?.namespace,
    state: item.status?.state,
    volumeClass: item.spec?.volumeClassRef?.name,
    volumePool: item.spec?.volumePoolRef?.name,
    createdAt: item.metadata?.creationTimestamp,
  }
}
const searchFields = ['name', 'namespace', 'state', 'volumeClass', 'volumePool']
export function searchVolumes (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = volumeFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key]?.toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed field allowlist
    }])))
  }
}
export function sortVolumes (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = volumeFields(a); const bFields = volumeFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const volumeHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'NAMESPACE', key: 'namespace' },
  { title: 'REPORTED STATE', key: 'state' },
  { title: 'VOLUMECLASS', key: 'volumeClass' },
  { title: 'VOLUMEPOOL', key: 'volumePool' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
