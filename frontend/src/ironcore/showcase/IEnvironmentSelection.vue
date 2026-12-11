<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
Uses GMainToolbar's button/menu composition and GMainProjectSelection's active list.
-->
<template>
  <v-btn
    color="primary"
    variant="text"
    class="text-none mr-2"
    aria-label="Select environment"
    :disabled="!selected"
  >
    {{ selected?.title ?? 'Environment unavailable' }}
    <v-icon
      end
      :icon="menu ? 'mdi-chevron-up' : 'mdi-chevron-down'"
      :size="18"
    />
    <v-menu
      v-model="menu"
      activator="parent"
      open-on-click
      close-on-content-click
      :offset="[12, 4]"
      transition="slide-y-transition"
    >
      <v-card rounded="0">
        <v-list variant="flat">
          <v-list-subheader>Environment</v-list-subheader>
          <v-list-item
            v-for="environment in environments"
            :key="environment.id"
            :active="environment.id === selected?.id"
            :append-icon="environment.id === selected?.id ? 'mdi-check' : undefined"
            @click="selectEnvironment(environment.id)"
          >
            <v-list-item-title class="text-none">
              {{ environment.title }}
            </v-list-item-title>
          </v-list-item>
        </v-list>
      </v-card>
    </v-menu>
  </v-btn>
</template>
<script setup>
import {
  ref,
  onMounted,
  onUnmounted,
} from 'vue'

import {
  currentEnvironment,
  environments,
  selectEnvironment,
} from './environments'

const selected = currentEnvironment()
const menu = ref(false)

// A browser-history restore must rediscover session/target before showing resources.
function refreshRestoredPage (event) {
  if (event.persisted) {
    window.location.reload()
  }
}
onMounted(() => window.addEventListener('pageshow', refreshRestoredPage))
onUnmounted(() => window.removeEventListener('pageshow', refreshRestoredPage))
</script>
