// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function networkFields (item) {
  return {
    name: item.metadata?.name,
    namespace: item.metadata?.namespace,
    state: item.status?.state,
    createdAt: item.metadata?.creationTimestamp,
  }
}
const searchFields = ['name', 'namespace', 'state']
export function searchNetworks (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = networkFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key]?.toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed field allowlist
    }])))
  }
}
export function sortNetworks (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = networkFields(a); const bFields = networkFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const networkHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'NAMESPACE', key: 'namespace' },
  { title: 'REPORTED STATE', key: 'state' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
