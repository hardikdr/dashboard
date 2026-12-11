// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { parseSearch } from '@/composables/useTableFilter/helper'
import { useTableSorting } from '@/composables/useTableSorting'

// Raw Kubernetes fields are adapted only at the presentation/search boundary.
export function machineFields (item) {
  return {
    name: item.metadata?.name,
    namespace: item.metadata?.namespace,
    class: item.spec?.machineClassRef?.name,
    pool: item.spec?.machinePoolRef?.name,
    power: item.spec?.power,
    state: item.status?.state,
    createdAt: item.metadata?.creationTimestamp,
  }
}

export const machineSearchFields = ['name', 'namespace', 'class', 'pool', 'power', 'state']

export function searchMachines (text) {
  const query = parseSearch(text.toLowerCase(), machineSearchFields)
  return item => {
    const values = machineFields(item)
    return query.matches(Object.fromEntries(machineSearchFields.map(key => [key, {
      get: () => values[key]?.toLowerCase(), // eslint-disable-line security/detect-object-injection -- fixed field allowlist
    }])))
  }
}

export function sortMachines (items, sortBy) {
  const { compareValues } = useTableSorting()
  return [...items].sort((a, b) => {
    const aFields = machineFields(a); const bFields = machineFields(b)
    for (const { key, order } of sortBy) {
      const result = compareValues(aFields[key], bFields[key]) // eslint-disable-line security/detect-object-injection -- table field keys only
      if (result) {
        return order === 'desc' ? -result : result
      }
    }
    return compareValues(a.metadata?.uid, b.metadata?.uid)
  })
}

export function observedState (state) {
  switch (state) {
    case 'Running': return { text: state, color: 'info', icon: 'mdi-play-circle-outline' }
    case 'Pending': return { text: state, color: 'warning', icon: 'mdi-clock-outline' }
    case 'Terminating': return { text: state, color: 'warning', icon: 'mdi-progress-clock' }
    case 'Shutdown':
    case 'Terminated': return { text: state, color: 'unknown', icon: 'mdi-stop-circle-outline' }
    default: return { text: state || 'Not reported', color: 'unknown', icon: 'mdi-help-circle-outline' }
  }
}

export const machineHeaders = [
  { title: 'NAME', key: 'name' },
  { title: 'NAMESPACE', key: 'namespace', defaultSelected: false },
  { title: 'CLASS', key: 'class' },
  { title: 'POOL', key: 'pool' },
  { title: 'DESIRED POWER', key: 'power' },
  { title: 'OBSERVED STATE', key: 'state' },
  { title: 'CREATED AT', key: 'createdAt' },
].map(header => ({ class: 'nowrap', align: 'start', sortable: true, defaultSelected: true, ...header }))
