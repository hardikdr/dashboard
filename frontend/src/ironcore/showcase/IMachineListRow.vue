<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <tr :data-machine="modelValue.metadata.uid">
    <td
      v-for="header in visibleHeaders"
      :key="header.key"
      :class="header.class"
      class="position-relative"
    >
      <v-row
        v-if="header.key === 'name'"
        class="pa-0 ma-0 fill-height flex-nowrap align-center"
      >
        <v-col class="flex-grow-1 flex-shrink-0 pa-0 ma-0">
          <router-link
            :to="{ name: 'MachineItem', params: { namespace: fields.namespace, name: fields.name }, query: { fixture: route.query.fixture } }"
          >
            {{ fields.name }}
          </router-link>
        </v-col>
      </v-row>
      <template v-else-if="header.key === 'state'">
        <v-icon
          v-tooltip:top="'Observed lifecycle state; this does not indicate overall health.'"
          :icon="state.icon"
          :color="state.color"
          size="small"
          class="mr-1"
        />
        {{ state.text }}
      </template>
      <g-time-string
        v-else-if="header.key === 'createdAt' && fields.createdAt"
        :date-time="fields.createdAt"
        mode="past"
      />
      <template v-else>
        {{ fields[header.key] ?? '—' }}
      </template>
    </td>
  </tr>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import GTimeString from '@/components/GTimeString.vue'

import {
  machineFields,
  observedState,
} from './machines'

const props = defineProps({
  modelValue: { type: Object, required: true },
  visibleHeaders: { type: Array, required: true },
})
const fields = computed(() => machineFields(props.modelValue))
const route = useRoute()
const state = computed(() => observedState(fields.value.state))
</script>
