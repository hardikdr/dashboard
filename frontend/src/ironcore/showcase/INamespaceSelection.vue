<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
Derived from components/GMainProjectSelection.vue; explicit namespace model.
-->
<template>
  <div
    v-if="route.meta.namespaced === false"
    class="pa-4 text-main-navigation-title"
  >
    Cluster-scoped resource
  </div>
  <v-menu
    v-else
    v-model="namespaceMenu"
    location="bottom"
    :offset="[0]"
    transition="scroll-y-transition"
  >
    <template #activator="{ props }">
      <v-btn
        v-bind="props"
        color="main-background-darken-1"
        block
        rounded="0"
        elevation="4"
        variant="flat"
        class="project-selector text-main-navigation-title text-none"
        aria-label="Select namespace"
      >
        <template #prepend>
          <v-icon
            icon="mdi-grid-large"
            :size="24"
          />
        </template>
        <div class="text-left">
          <div class="text-none">
            {{ selectedContext.name }}
          </div>
          <div class="selected-project-title">
            Namespace
          </div>
        </div>
        <template #append>
          <v-icon
            :icon="namespaceMenu ? 'mdi-chevron-up' : 'mdi-chevron-down'"
            :size="18"
          />
        </template>
      </v-btn>
    </template>
    <v-card rounded="0">
      <v-list variant="flat">
        <v-list-item
          v-for="context in namespaceContexts"
          :key="context.name"
          height="62"
          :active="context.name === route.params.namespace"
          :to="{ name: route.name, params: { namespace: context.name } }"
        >
          <v-list-item-title class="text-none">
            {{ context.name }}
          </v-list-item-title>
          <v-list-item-subtitle>{{ isLocal ? 'Kubernetes namespace' : context.title }}</v-list-item-subtitle>
        </v-list-item>
      </v-list>
    </v-card>
  </v-menu>
</template>
<script setup>
import {
  ref,
  computed,
} from 'vue'
import { useRoute } from 'vue-router'

import { namespaceContexts } from './config'
import { isLocal } from './mode'
const route = useRoute()
const namespaceMenu = ref(false)
const selectedContext = computed(() => namespaceContexts.find(context => context.name === route.params.namespace) ?? namespaceContexts[0])
</script>
<style lang="scss" scoped>
.project-selector {
  height: 60px !important;
  font-weight: 700;
  font-size: 16px;

  :deep(.v-btn__prepend) {
    margin: 0 24px 0 0 !important;
  }
  :deep(.v-btn__content > div) {
    width: 153px !important;
    text-align: left !important;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  :deep(.v-btn__append) {
    margin: 0 0 0 4px !important;
  }

  .placeholder::before {
    content: 'Namespace';
    font-weight: 400;
    text-transform: none;
  }

  .flex-align-center {
    display: flex;
    align-items: center
  }

  .selected-project-title {
    text-transform: none;
    font-weight: normal;
    font-size: 14px;
  }
}

</style>
