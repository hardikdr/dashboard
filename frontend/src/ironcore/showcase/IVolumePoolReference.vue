<!--
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <router-link
    v-if="authorized"
    :to="{ name: 'VolumePoolItem', params: { name }, query: { fixture: route.query.fixture } }"
  >
    {{ name }}
  </router-link>
  <span v-else>{{ name }}</span>
</template>
<script setup>
import {
  ref,
  watch,
  onScopeDispose,
} from 'vue'
import { useRoute } from 'vue-router'

import { localApi } from './localApi'
import { localTarget } from './target'
import { isLocal } from './mode'
import { createVolumePoolFixtures } from './fixtures'

const props = defineProps({ name: { type: String, required: true } })
const route = useRoute()
const authorized = ref(false)
let requestId = 0
watch([() => props.name, localTarget], async () => {
  const id = ++requestId
  authorized.value = false
  try {
    const item = isLocal ? (await localApi.getVolumePool(props.name)).data : createVolumePoolFixtures().find(item => item.metadata.name === props.name)
    if (id === requestId) {
      authorized.value = item?.kind === 'VolumePool' && item?.metadata?.name === props.name
    }
  } catch {
    // The name remains useful when its detail read is denied or unavailable.
  }
}, { immediate: true, flush: 'sync' })
onScopeDispose(() => requestId++)
</script>
