<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <tr :data-network="modelValue.metadata.uid ?? fields.name">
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
            :to="{ name: 'NetworkItem', params: { namespace: fields.namespace, name: fields.name }, query: { fixture: route.query.fixture } }"
          >
            {{ fields.name }}
          </router-link>
        </v-col>
      </v-row>
      <template v-else-if="header.key === 'state'">
        {{ fields.state ?? 'Not reported' }}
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

import { networkFields } from './networks'

const props = defineProps({
  modelValue: { type: Object, required: true },
  visibleHeaders: { type: Array, required: true },
})
const fields = computed(() => networkFields(props.modelValue))
const route = useRoute()
</script>
