// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function volumePoolFields (item) {
  return { name: item.metadata?.name, state: item.status?.state, zone: item.metadata?.labels?.['topology.ironcore.dev/zone'], region: item.metadata?.labels?.['topology.ironcore.dev/region'], createdAt: item.metadata?.creationTimestamp }
}
const searchFields = ['name', 'state', 'zone', 'region']
export function searchVolumePools (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = volumePoolFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key] == null ? undefined : String(values[key]).toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed fields
    }])))
  }
}
export function sortVolumePools (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = volumePoolFields(a); const bFields = volumePoolFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const volumePoolHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'STATE', key: 'state' },
  { title: 'ZONE', key: 'zone' },
  { title: 'REGION', key: 'region' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
