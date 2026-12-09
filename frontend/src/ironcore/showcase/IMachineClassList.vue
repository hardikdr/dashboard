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
        title="MachineClasses"
        icon="mdi-server"
        :examples="['standard', '2Gi']"
        :exclude-examples="['large']"
        :field-examples="['name:standard', 'cpu:2', 'memory:2Gi']"
        field-help="Qualify by name, cpu or memory. Empty values match missing fields. Other prefixes are literal text."
        :model-value="searchQuery"
        :selectable-headers="selectableHeaders"
        @update:model-value="onUpdateSearch"
        @set-selected-header="setSelectedHeader"
        @reset="store.resetTableSettings"
      />
      <v-alert
        v-if="isLocal"
        type="info"
        variant="tonal"
        density="compact"
        class="ma-3"
        data-test="machineClass-scope"
      >
        <template v-if="localTarget.zone">
          MachineClasses referenced by authorized, visible Machines ({{ localTarget.zone }}).
          These shared, cluster-scoped classes are not necessarily exclusive to this zone or the complete set of available classes.
        </template>
        <template v-else>
          Cluster-scoped MachineClasses in the configured Local cluster.
        </template>
      </v-alert>
      <div
        v-if="error"
        class="flex-grow-1 overflow-y-auto min-h-0px"
        data-test="machineClass-error-scroll"
      >
        <g-error
          :code="errorCode"
          text="Unable to load MachineClasses"
          :message="error"
          :button-text="isLocal ? 'Retry' : 'Retry fixtures'"
          @click="store.load()"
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
          Loading MachineClasses ...
        </template>
        <template #no-data>
          No MachineClasses to show
        </template>
        <template #item="{ item, itemRef }">
          <i-machine-class-list-row
            :ref="itemRef"
            :model-value="item"
            :visible-headers="visibleHeaders"
          />
        </template>
        <template #bottom>
          <g-data-table-footer
            :items-length="sortedAndFilteredItems.length"
            items-label="MachineClasses"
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
import IMachineClassListRow from './IMachineClassListRow.vue'
import { useMachineClassStore } from './machineClassStore'
import { isLocal } from './mode'
import { localTarget } from './target'
import {
  machineClassHeaders,
  searchMachineClasses,
  sortMachineClasses,
} from './machineClasses'

import debounce from 'lodash/debounce'

const route = useRoute()
const store = useMachineClassStore()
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

watch(() => [route.query.fixture, isLocal ? localTarget.value : null], ([scenario]) => {
  store.load(['delayed', 'empty', 'error', 'many'].includes(scenario) ? scenario : 'populated')
}, { immediate: true })
onScopeDispose(() => {
  setDebouncedSearch.cancel()
  store.cancel()
})

const { filteredItems } = useTableFilter({ items, searchQuery: debouncedSearch, filterFn: searchMachineClasses })
const sortedAndFilteredItems = computed(() => sortMachineClasses(filteredItems.value, sortBy.value))
const selectableHeaders = computed(() => machineClassHeaders.map(header => ({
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
  return (isLocal ? localTarget.value.id : 'fixtures') + '/' + (item.raw?.metadata?.uid ?? fallback)
}
</script>
