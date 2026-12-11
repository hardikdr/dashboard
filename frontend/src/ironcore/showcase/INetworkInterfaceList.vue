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
        title="NetworkInterfaces"
        icon="mdi-lan"
        :examples="['machine-001-nic', 'Available']"
        :exclude-examples="['Pending']"
        :field-examples="['name:machine-001-nic', 'network:showcase-network', 'ip:192.0.2.10', 'state:']"
        field-help="Qualify by name, namespace, state, network or ip. Empty values match missing fields. Other prefixes are literal text."
        :model-value="searchQuery"
        :selectable-headers="selectableHeaders"
        @update:model-value="onUpdateSearch"
        @set-selected-header="setSelectedHeader"
        @reset="store.resetTableSettings"
      >
        <template #actions>
          <v-btn
            v-if="isLocal && localTarget.id === 'local' && localTarget.machineLifecycle?.development"
            icon="mdi-plus"
            variant="text"
            aria-label="Create NetworkInterface"
            :to="{ name: 'NetworkInterfaceCreate', params: { namespace: route.params.namespace } }"
          />
        </template>
      </i-machine-list-toolbar>
      <v-alert
        v-if="isLocal && localTarget.zone"
        type="info"
        variant="tonal"
        density="compact"
        class="ma-3"
        data-test="network-interface-scope"
      >
        Showing only NetworkInterfaces referenced by verified {{ localTarget.zone }} Machines in this namespace.
      </v-alert>
      <div
        v-if="error"
        class="flex-grow-1 overflow-y-auto min-h-0px"
        data-test="network-interface-error-scroll"
      >
        <g-error
          :code="errorCode"
          text="Unable to load NetworkInterfaces"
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
          Loading NetworkInterfaces ...
        </template>
        <template #no-data>
          No NetworkInterfaces to show
        </template>
        <template #item="{ item, itemRef }">
          <i-network-interface-list-row
            :ref="itemRef"
            :model-value="item"
            :visible-headers="visibleHeaders"
          />
        </template>
        <template #bottom>
          <g-data-table-footer
            :items-length="sortedAndFilteredItems.length"
            items-label="NetworkInterfaces"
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
import INetworkInterfaceListRow from './INetworkInterfaceListRow.vue'
import { useNetworkInterfaceStore } from './networkInterfaceStore'
import { isLocal } from './mode'
import { localTarget } from './target'
import {
  networkInterfaceHeaders,
  searchNetworkInterfaces,
  sortNetworkInterfaces,
} from './networkInterfaces'

import debounce from 'lodash/debounce'

const route = useRoute()
const store = useNetworkInterfaceStore()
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

const { filteredItems } = useTableFilter({ items, searchQuery: debouncedSearch, filterFn: searchNetworkInterfaces })
const sortedAndFilteredItems = computed(() => sortNetworkInterfaces(filteredItems.value, sortBy.value))
const selectableHeaders = computed(() => networkInterfaceHeaders.map(header => ({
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
