<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors

SPDX-License-Identifier: Apache-2.0
-->

<template>
  <v-sheet
    class="toolbar text-toolbar-title"
    color="toolbar-background"
  >
    <div class="heading">
      <v-icon
        class="heading-icon"
        :icon="icon"
      />
      <div class="heading-title text-title-large">
        {{ title }}
      </div>
    </div>
    <div class="controls">
      <div class="search-context">
        <div
          class="search"
          :class="{ 'search--expanded': modelValue }"
        >
          <g-table-search
            :model-value="modelValue"
            :examples="examples"
            :exclude-examples="excludeExamples"
            exact-help="whole field values (case-insensitive)"
            :field-examples="fieldExamples"
            :field-help="fieldHelp"
            fluid
            @update:model-value="$emit('update:modelValue', $event)"
          />
        </div>
      </div>
      <div class="table-actions">
        <slot name="actions" />
        <g-table-column-selection
          activator-color="toolbar-title"
          activator-variant="text"
          :headers="selectableHeaders"
          @set-selected-header="$emit('setSelectedHeader', $event)"
          @reset="$emit('reset')"
        />
      </div>
    </div>
  </v-sheet>
</template>

<script setup>
import GTableColumnSelection from '@/components/GTableColumnSelection.vue'
import GTableSearch from '@/components/GTableSearch.vue'

defineProps({
  title: { type: String, default: 'Machines' },
  icon: { type: String, default: 'mdi-server' },
  examples: { type: Array, default: () => ['machine-001', 'Running'] },
  excludeExamples: { type: Array, default: () => ['pool-west', 'Pending'] },
  fieldExamples: { type: Array, default: () => ['name:"machine-001"', 'state:Running', 'pool:'] },
  fieldHelp: { type: String, default: 'Qualify by name, namespace, class, pool, power or state. Empty values match missing fields. Other prefixes are literal text.' },
  modelValue: { type: String, default: '' },
  selectableHeaders: { type: Array, default: () => [] },
})
defineEmits(['update:modelValue', 'setSelectedHeader', 'reset'])
</script>

<style lang="scss" scoped>
.toolbar {
  align-items: center;
  box-sizing: border-box;
  column-gap: 16px;
  display: grid;
  flex-shrink: 0;
  grid-template-columns: minmax(0, 1fr) auto;
  min-height: 64px;
  padding: 0 8px 0 16px;
}

.heading {
  align-items: center;
  display: flex;
  min-width: 0;
}

.heading-icon {
  flex: 0 0 auto;
  margin-inline-end: 16px;
}

.heading-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.controls,
.search-context,
.table-actions {
  align-items: center;
  display: flex;
}

.controls,
.search-context {
  min-width: 0;
}

.search-context {
  column-gap: 8px;
  flex: 0 1 auto;
  margin-inline-end: 8px;
}

.search {
  flex: 0 1 auto;
  width: clamp(240px, 24vw, 360px);

  &:focus-within,
  &--expanded {
    width: clamp(400px, 42vw, 700px);
  }
}

.table-actions {
  flex: 0 0 auto;
}

@media (max-width: 1200px) {
  .toolbar {
    column-gap: 4px;
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-rows: minmax(64px, auto) auto;
  }

  .heading {
    grid-column: 1;
    grid-row: 1;
  }

  .controls {
    display: contents;
  }

  .search-context {
    box-sizing: border-box;
    grid-column: 1 / -1;
    grid-row: 2;
    margin: 0;
    padding: 0 8px 12px 0;
    width: 100%;
  }

  .search {
    flex: 1 1 auto;
    width: auto;

    &:focus-within,
    &--expanded {
      width: 100%;
    }
  }

  .table-actions {
    grid-column: 3;
    grid-row: 1;
  }
}

@media (max-width: 600px) {
  .toolbar {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: minmax(64px, auto) auto auto;
  }

  .heading {
    grid-column: 1 / -1;
  }

  .search-context {
    padding-inline-end: 8px;
  }

  .table-actions {
    grid-column: 2;
    grid-row: 3;
    padding-bottom: 8px;
  }
}
</style>
