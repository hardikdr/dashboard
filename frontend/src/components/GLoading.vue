<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors

SPDX-License-Identifier: Apache-2.0
-->
<template>
  <v-overlay
    :model-value="modelValue ?? loading"
    :close-on-back="false"
    class="align-center justify-center"
  >
    <v-progress-circular
      indeterminate
      size="64"
    />
  </v-overlay>
</template>

<script setup>
import { toRef } from 'vue'

import { useAppStore } from '@/store/app'

// Optional resource-local loading; existing router-loading callers are unchanged.
defineProps({ modelValue: { type: Boolean, default: undefined } })

const store = useAppStore()

const loading = toRef(store, 'loading')
</script>
