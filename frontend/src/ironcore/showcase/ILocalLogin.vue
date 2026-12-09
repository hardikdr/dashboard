<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
Derived from GLogin's teaser, sheet and compact field/button composition.
-->
<template>
  <v-app>
    <v-main class="d-flex align-center justify-center">
      <v-sheet
        width="420"
        max-width="90vw"
        elevation="2"
        rounded
        class="overflow-hidden"
      >
        <g-login-teaser :min-height="200" />
        <v-form
          class="pa-6"
          @submit.prevent="login"
        >
          <i-environment-selection class="mb-4" />
          <p class="text-body-large mb-4">
            Sign in to the configured dashboard
          </p>
          <v-text-field
            v-model="key"
            :label="loginKeyLabel"
            type="password"
            variant="solo"
            density="compact"
            autocomplete="off"
            :error-messages="error"
            autofocus
          />
          <v-btn
            type="submit"
            variant="tonal"
            color="tonal-primary"
            :loading="loading"
          >
            Sign in
          </v-btn>
        </v-form>
      </v-sheet>
    </v-main>
  </v-app>
</template>
<script setup>
import { ref } from 'vue'
import {
  useRoute,
  useRouter,
} from 'vue-router'

import GLoginTeaser from '@/components/GLoginTeaser.vue'

import IEnvironmentSelection from './IEnvironmentSelection.vue'
import {
  currentEnvironment,
  loginRedirect,
} from './environments'
import { localApi } from './localApi'

const loginKeyLabel = currentEnvironment()?.id === 'dev' ? 'Dev login key' : 'Local login key'
const key = ref('')
const error = ref('')
const loading = ref(false)
const route = useRoute()
const router = useRouter()
async function login () {
  loading.value = true
  error.value = ''
  try {
    await localApi.login(key.value)
    key.value = ''
    await router.replace(loginRedirect(route.query.redirect, router))
  } catch (cause) {
    error.value = cause.response?.data?.message ?? cause.message
  } finally {
    loading.value = false
  }
}
</script>
