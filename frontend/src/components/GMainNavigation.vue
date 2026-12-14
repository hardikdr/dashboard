<!--
SPDX-FileCopyrightText: Contributors to the Gardener project

SPDX-License-Identifier: Apache-2.0
-->

<template>
  <v-navigation-drawer
    v-model="sidebar"
    :mobile-breakpoint="400"
    color="main-background"
    class="overflow-hidden"
  >
    <g-teaser>
      <div style="position: absolute; top: 0; right: 0; z-index: 1;">
        <v-btn
          icon="mdi-chevron-double-left"
          variant="text"
          class="ma-2 text-main-navigation-title"
          @click.stop="sidebar = false"
        />
      </div>
    </g-teaser>
    <i-namespace-selection />

    <v-list variant="flat">
      <template v-if="namespace">
        <template
          v-for="(route, index) in namespacedRoutes"
          :key="`${namespace}-${route.path}`"
        >
          <v-list-subheader
            v-if="route.meta.menu.category && route.meta.menu.category !== namespacedRoutes[index - 1]?.meta.menu.category"
            class="text-caption text-uppercase text-main-navigation-title"
          >
            {{ route.meta.menu.category }}
          </v-list-subheader>
          <v-list-item
            :to="namespacedMenuRoute(route)"
            class="bg-main-background"
          >
            <template #prepend>
              <v-icon
                size="x-small"
                color="main-navigation-title"
                :icon="route.meta.menu.icon"
              />
            </template>
            <v-list-item-title
              class="text-uppercase text-main-navigation-title text-wrap"
            >
              {{ route.meta.menu.title }}
            </v-list-item-title>
          </v-list-item>
        </template>
      </template>
    </v-list>
  </v-navigation-drawer>
</template>

<script setup>
import {
  computed,
  toRef,
  onMounted,
} from 'vue'
import {
  useRouter,
  useRoute,
} from 'vue-router'
import { useDisplay } from 'vuetify'

import { useAppStore } from '@/store/app'

import GTeaser from '@/components/GTeaser.vue'

import INamespaceSelection from '@/ironcore/showcase/INamespaceSelection.vue'
import { namespaceContexts } from '@/ironcore/showcase/config'
import { routeName as getRouteName } from '@/utils'

const appStore = useAppStore()
const router = useRouter()
const currentRoute = useRoute()
const { mdAndDown } = useDisplay()

const namespace = computed(() => currentRoute.params.namespace ?? namespaceContexts[0]?.name)
const sidebar = toRef(appStore, 'sidebar')

const visibleRoutes = computed(() => {
  return router.getRoutes().filter(route => route.meta?.menu)
})

const namespacedRoutes = computed(() => {
  return [...visibleRoutes.value].sort((a, b) => (a.meta.menu.order ?? 0) - (b.meta.menu.order ?? 0))
})

function namespacedMenuRoute (route) {
  if (route.meta.namespaced === false) {
    return { name: getRouteName(route) }
  }
  return {
    name: getRouteName(route),
    params: {
      namespace: namespace.value,
    },
  }
}

onMounted(() => {
  if (mdAndDown.value) {
    sidebar.value = false
  }
})

</script>
