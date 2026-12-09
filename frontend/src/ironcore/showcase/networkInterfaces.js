// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  parseSearch,
  defaultFieldMatch,
} from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

export function networkInterfaceFields (item) {
  return {
    name: item.metadata?.name,
    namespace: item.metadata?.namespace,
    state: item.status?.state,
    network: item.spec?.networkRef?.name,
    ip: item.status?.ips?.join(', '),
    createdAt: item.metadata?.creationTimestamp,
  }
}
const searchFields = ['name', 'namespace', 'state', 'network', 'ip']
export function searchNetworkInterfaces (text) {
  const query = parseSearch(text.toLowerCase(), searchFields)
  return item => {
    const values = networkInterfaceFields(item)
    return query.matches(Object.fromEntries(searchFields.map(key => [key, {
      get: () => values[key]?.toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed field allowlist
      match: key === 'ip' ? term => (item.status?.ips?.length ? item.status.ips : [undefined]).some(ip => defaultFieldMatch(term, ip?.toLowerCase())) : undefined,
    }])))
  }
}
export function sortNetworkInterfaces (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = networkInterfaceFields(a); const bFields = networkInterfaceFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table keys
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid ?? a.metadata?.name, b.metadata?.uid ?? b.metadata?.name)
  })
}
export const networkInterfaceHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'NAMESPACE', key: 'namespace' },
  { title: 'REPORTED STATE', key: 'state' },
  { title: 'NETWORK', key: 'network' },
  { title: 'ASSIGNED IP ADDRESSES', key: 'ip' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
