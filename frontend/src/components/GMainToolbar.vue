<!--
SPDX-FileCopyrightText: Contributors to the Gardener project

SPDX-License-Identifier: Apache-2.0
-->

<template>
  <v-app-bar>
    <v-app-bar-nav-icon
      v-if="!sidebar"
      @click.stop="sidebar = !sidebar"
    />
    <g-breadcrumb />
    <v-spacer />
    <i-environment-selection v-if="isLocal" />

    <!-- Help -->
    <v-btn
      v-tooltip:left="{
        text: 'Info',
        disabled: help
      }"
      color="primary"
      icon
      class="mr-5"
    >
      <v-icon icon="mdi-help-circle-outline" />

      <v-menu
        v-model="help"
        activator="parent"
        open-on-click
        close-on-content-click
        :offset="[12, 4]"
        transition="slide-y-transition"
      >
        <v-card
          rounded="0"
          width="300px"
        >
          <v-card-title primary-title>
            <div class="content text-title-large mb-2">
              {{ branding.productName }}
            </div>
          </v-card-title>
          <v-divider />
          <v-card-actions class="px-3">
            <v-btn
              block
              variant="text"
              color="primary"
              title="About"
              class="justify-start"
              @click="infoDialog = true"
            >
              <v-icon
                color="primary"
                class="mr-3"
              >
                mdi-information-outline
              </v-icon>
              About
            </v-btn>
          </v-card-actions>
          <template
            v-for="(item, index) in helpMenuItems"
            :key="index"
          >
            <v-divider />
            <v-card-actions class="px-3">
              <v-btn
                block
                variant="text"
                color="primary"
                class="justify-start"
                :href="sanitizeUrl(item.url)"
                :target="helpTarget(item)"
                :title="item.title"
              >
                <v-icon
                  color="primary"
                  class="mr-3"
                >
                  {{ item.icon }}
                </v-icon>
                {{ item.title }}
                <v-icon
                  color="primary"
                  class="link-icon"
                >
                  mdi-open-in-new
                </v-icon>
              </v-btn>
            </v-card-actions>
          </template>
        </v-card>
      </v-menu>
    </v-btn>

    <!-- Profile badge -->
    <v-btn
      color="primary"
      icon
      class="mr-3 profile-btn"
      :aria-label="'Theme preferences'"
    >
      <v-tooltip
        :disabled="menu"
        location="left"
      >
        <template #activator="{ props }">
          <v-badge
            v-if="avatarRole"
            :color="avatarRole.color"
            location="bottom right"
            :icon="avatarRole.icon"
          >
            <g-avatar
              v-bind="props"
              :account-name="username"
              :alt="`avatar of ${avatarTitle}`"
            />
          </v-badge>
          <g-avatar
            v-else
            v-bind="props"
            :account-name="username"
            :alt="`avatar of ${avatarTitle}`"
          />
        </template>
        <span v-if="avatarRole">
          {{ avatarTitle }}
          <v-chip
            size="small"
            :color="avatarRole.color"
            variant="elevated"
          >
            <v-icon
              start
              :icon="avatarRole.icon"
            />
            <span class="role-label">{{ avatarRole.title }}</span>
          </v-chip>
        </span>
        <span v-else>{{ avatarTitle }}</span>
      </v-tooltip>

      <v-menu
        v-model="menu"
        activator="parent"
        open-on-click
        close-on-content-click
        :offset="[12, 4]"
        transition="slide-y-transition"
      >
        <v-sheet
          :rounded="0"
          :elevation="4"
        >
          <div class="text-center pa-3">
            <div class="text-title-large">
              {{ isLocal ? 'Read-only environment session' : 'Fixture showcase' }}
            </div>
            <div
              v-if="avatarRole"
              class="text-body-small"
            >
              {{ avatarRole.title }}
            </div>
            <v-btn-toggle
              v-model="colorMode"
              color="tonal-primary"
              mandatory="force"
              divided
              density="compact"
              class="mt-3"
              @click.stop
            >
              <v-tooltip location="top">
                <template #activator="{ props }">
                  <v-btn
                    value="light"
                    aria-label="Light Mode"
                    v-bind="props"
                    variant="tonal"
                    min-width="36"
                  >
                    <v-icon icon="mdi-white-balance-sunny" />
                  </v-btn>
                </template>
                <span>Light Mode</span>
              </v-tooltip>
              <v-tooltip location="top">
                <template #activator="{ props }">
                  <v-btn
                    value="dark"
                    aria-label="Dark Mode"
                    v-bind="props"
                    variant="tonal"
                    min-width="36"
                  >
                    <v-icon icon="mdi-weather-night" />
                  </v-btn>
                </template>
                <span>Dark Mode</span>
              </v-tooltip>
              <v-tooltip location="top">
                <template #activator="{ props }">
                  <v-btn
                    value="auto"
                    aria-label="Automatic theme"
                    v-bind="props"
                    variant="tonal"
                    min-width="36"
                  >
                    <v-icon icon="mdi-brightness-auto" />
                  </v-btn>
                </template>
                <span>Automatically choose theme based on your system settings</span>
              </v-tooltip>
            </v-btn-toggle>
          </div>
        </v-sheet>
      </v-menu>
    </v-btn>
    <!-- terminals -->
    <template
      v-if="tabs && tabs.length > 1"
      #extension
    >
      <v-tabs
        v-model="routeMetaTabKey"
        color="primary"
        slider-color="secondary"
        class="tabs-bar-background"
      >
        <v-tab
          v-for="tab in tabs"
          :key="tab.key"
          :to="tab.to"
          :value="tab.key"
          :rounded="0"
          exact
          ripple
        >
          {{ tab.title }}
        </v-tab>
      </v-tabs>
    </template>
    <g-info-dialog
      v-model="infoDialog"
      @dialog-closed="infoDialog = false"
    />
  </v-app-bar>
</template>

<script setup>
import {
  ref,
  computed,
  toRef,
  inject,
} from 'vue'
import { useRoute } from 'vue-router'

import { useAppStore } from '@/store/app'
import { useConfigStore } from '@/store/config'
import { useLocalStorageStore } from '@/store/localStorage'

import GAvatar from '@/components/GAvatar.vue'
import GBreadcrumb from '@/components/GBreadcrumb.vue'
import GInfoDialog from '@/components/dialogs/GInfoDialog.vue'

import IEnvironmentSelection from '@/ironcore/showcase/IEnvironmentSelection.vue'
import { isLocal } from '@/ironcore/showcase/mode'

import get from 'lodash/get'

const route = useRoute()
const sanitizeUrl = inject('sanitizeUrl')

const appStore = useAppStore()
const configStore = useConfigStore()
const localStorageStore = useLocalStorageStore()

const help = ref(false)
const menu = ref(false)
const tabKey = ref(get(route, ['meta', 'tabKey']))
const infoDialog = ref(false)
const sidebar = toRef(appStore, 'sidebar')
const helpMenuItems = toRef(configStore, 'helpMenuItems')
const branding = toRef(configStore, 'branding')
const colorMode = toRef(localStorageStore, 'colorScheme')

const username = ref('')
const avatarTitle = computed(() => {
  return 'Theme preferences'
})

const avatarRole = computed(() => {
  return null
})

const tabs = computed(() => {
  const meta = route.meta ?? {}
  if (typeof meta.tabs === 'function') {
    return meta.tabs(route)
  }
  return meta.tabs
})

const routeMetaTabKey = computed({
  get () {
    return get(route, ['meta', 'tabKey'], tabKey.value)
  },
  set (value) {
    tabKey.value = value
  },
})

function helpTarget (item) {
  return item.target ?? '_blank'
}
</script>

<style lang="scss" scoped>
  @use 'vuetify/settings' as vuetify;
  @use 'sass:map';

  .link-icon {
    font-size: 100%;
    padding-left: 4px;
  }

  .role-label {
    color: white;
    font-weight: bold;
  }

  .tabs-bar-background {
    width: 100%;
  }

  .v-theme--light {
    &.v-app-bar {
      background-color: map.get(vuetify.$grey, 'lighten-4');
    }
    .tabs-bar-background {
      background-color: white !important;
    }
    .logout-btn {
      color: #C62828;
    }
  }

  .v-theme--dark {
    .tabs-bar-background {
      background-color: black !important;
    }
    .logout-btn {
      color: #EF5350;
    }
  }

  .profile-btn {
    overflow: visible;
  }
</style>
