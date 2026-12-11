<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <v-container
    fluid
    class="d-flex flex-column overflow-hidden max-h-100"
  >
    <v-card class="ma-3 d-flex flex-column flex-grow-1 overflow-hidden">
      <i-machine-list-toolbar
        :model-value="searchQuery"
        :selectable-headers="selectableHeaders"
        @update:model-value="onUpdateSearch"
        @set-selected-header="setSelectedHeader"
        @reset="store.resetTableSettings"
      >
        <template #actions>
          <v-btn
            v-if="isLocal && localTarget.id === 'local'"
            v-tooltip:top="'Create Machine'"
            aria-label="Create Machine"
            icon="mdi-plus"
            color="toolbar-title"
            variant="text"
            :to="{ name: 'MachineCreate', params: { namespace: route.params.namespace } }"
          />
        </template>
      </i-machine-list-toolbar>
      <div
        v-if="error"
        class="flex-grow-1 overflow-y-auto min-h-0px"
        data-test="machine-error-scroll"
      >
        <g-error
          :code="errorCode"
          text="Unable to load Machines"
          :message="error"
          :button-text="isLocal ? 'Retry' : 'Retry fixtures'"
          @click="store.load(route.params.namespace)"
        />
      </div>
      <v-data-table-virtual
        v-else
        v-model:sort-by="sortBy"
        :headers="visibleHeaders"
        :items="sortedAndFilteredItems"
        :loading="loading"
        :custom-key-sort="customKeySort"
        density="compact"
        :item-height="36"
        hover
        :item-key="getItemKey"
        must-sort
        fixed-header
        class="g-table flex-grow-1 min-h-0px"
      >
        <template #loading>
          Loading Machines ...
        </template>
        <template #no-data>
          No Machines to show
        </template>
        <template #item="{ item, itemRef }">
          <i-machine-list-row
            :ref="itemRef"
            :model-value="item"
            :visible-headers="visibleHeaders"
          />
        </template>
        <template #bottom>
          <g-data-table-footer
            :items-length="sortedAndFilteredItems.length"
            items-label="Machines"
          />
        </template>
      </v-data-table-virtual>
    </v-card>
  </v-container>
</template>

<script setup>
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'

import GDataTableFooter from '@/components/GDataTableFooter.vue'
import GError from '@/components/GError.vue'

import { useTableFilter } from '@/composables/useTableFilter'
import { useShallowRouteSearchQuery } from '@/composables/useRouteSearchQuery'

import IMachineListToolbar from './IMachineListToolbar.vue'
import IMachineListRow from './IMachineListRow.vue'
import { useMachineFixtureStore } from './store'
import { isLocal } from './mode'
import { localTarget } from './target'
import {
  machineHeaders,
  searchMachines,
  sortMachines,
} from './machines'

import debounce from 'lodash/debounce'

const route = useRoute()
const store = useMachineFixtureStore()
const { items, loading, error, errorCode, sortBy, selectedColumns } = storeToRefs(store)
const debouncedSearch = ref('')
const { searchQuery } = useShallowRouteSearchQuery({
  onRouteCommitted (search) {
    setDebouncedSearch.cancel()
    debouncedSearch.value = search
  },
})
debouncedSearch.value = searchQuery.value
const setDebouncedSearch = debounce(() => {
  debouncedSearch.value = searchQuery.value
}, 300)
function onUpdateSearch (value) {
  searchQuery.value = value
  setDebouncedSearch()
}

watch(() => [route.params.namespace, route.query.fixture, isLocal ? localTarget.value : null], ([namespace, scenario]) => {
  store.load(namespace, ['delayed', 'empty', 'error', 'many'].includes(scenario) ? scenario : 'populated')
}, { immediate: true })
onScopeDispose(() => {
  setDebouncedSearch.cancel()
  store.cancel()
})

const { filteredItems } = useTableFilter({ items, searchQuery: debouncedSearch, filterFn: searchMachines })
const sortedAndFilteredItems = computed(() => sortMachines(filteredItems.value, sortBy.value))
const selectableHeaders = computed(() => machineHeaders.map(header => ({
  ...header,
  selected: selectedColumns.value[header.key] ?? header.defaultSelected,
})))
const visibleHeaders = computed(() => selectableHeaders.value.filter(header => header.selected))
// Same external-sort contract as GShootList; Vuetify must not sort raw domain paths again.
const customKeySort = computed(() => Object.fromEntries(visibleHeaders.value.map(header => [header.key, () => 0])))
function setSelectedHeader (header) {
  selectedColumns.value[header.key] = !header.selected
}
function getItemKey (item, fallback) {
  return (isLocal ? localTarget.value.id : 'fixtures') + '/' + route.params.namespace + '/' + (item.raw?.metadata?.uid ?? fallback)
}
</script>
