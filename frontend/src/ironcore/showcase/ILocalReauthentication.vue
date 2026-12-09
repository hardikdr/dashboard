<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <v-dialog
    v-model="open"
    max-width="420"
    persistent
  >
    <v-card>
      <g-toolbar title="Sign in again" />
      <v-form @submit.prevent="login">
        <v-card-text>
          <p class="mb-3">
            Your draft is retained. Sign in, then review the current resource again before submitting.
          </p>
          <v-text-field
            v-model="key"
            label="Local login key"
            type="password"
            autocomplete="off"
            variant="underlined"
            :error-messages="error"
            autofocus
          />
        </v-card-text>
        <v-card-actions>
          <v-btn
            variant="text"
            :disabled="busy"
            @click="open = false"
          >
            Cancel
          </v-btn>
          <v-btn
            type="submit"
            variant="text"
            :loading="busy"
            :disabled="!key"
          >
            Sign in
          </v-btn>
        </v-card-actions>
      </v-form>
    </v-card>
  </v-dialog>
</template>
<script setup>
import {
  ref,
  watch,
} from 'vue'

import GToolbar from '@/components/GToolbar.vue'

import { localApi } from './localApi'

const open = defineModel({ type: Boolean, default: false })
const emit = defineEmits(['authenticated'])
const key = ref('')
const error = ref('')
const busy = ref(false)
watch(open, value => {
  if (!value) {
    key.value = ''; error.value = ''
  }
})
async function login () {
  busy.value = true
  error.value = ''
  try {
    await localApi.login(key.value)
    key.value = ''
    open.value = false
    emit('authenticated')
  } catch (cause) {
    error.value = cause.response?.data?.message ?? cause.message
  } finally {
    busy.value = false
  }
}
</script>
