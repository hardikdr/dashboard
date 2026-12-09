<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <div class="fill-height overflow-y-auto">
    <g-loading :model-value="loading" />
    <g-error
      v-if="error"
      :code="error.code"
      :text="error.text"
      :message="error.message"
      :button-text="error.code === 404 ? 'Back to VolumeClasses' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="volumeClass">
      <i-machine-yaml
        v-if="route.name === 'VolumeClassItemYaml'"
        :machine="volumeClass"
        resource-kind="volumeclass"
      />
      <i-volume-class-details
        v-else
        :volume-class="volumeClass"
      />
    </template>
  </div>
</template>
<script setup>
import {
  useRoute,
  useRouter,
} from 'vue-router'

import GError from '@/components/GError.vue'
import GLoading from '@/components/GLoading.vue'

import IVolumeClassDetails from './IVolumeClassDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useVolumeClassDetails } from './volumeClassDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { volumeClass, loading, error, retry } = useVolumeClassDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'VolumeClassList' })
  } else {
    retry()
  }
}
</script>
