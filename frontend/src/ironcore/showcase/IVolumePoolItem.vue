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
      :button-text="error.code === 404 ? 'Back to VolumePools' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="volumePool">
      <i-machine-yaml
        v-if="route.name === 'VolumePoolItemYaml'"
        :machine="volumePool"
        resource-kind="volumepool"
      />
      <i-volume-pool-details
        v-else
        :volume-pool="volumePool"
        :navigable-classes="navigableClasses"
        :class-lookup-failed="classLookupFailed"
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

import IVolumePoolDetails from './IVolumePoolDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useVolumePoolDetails } from './volumePoolDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { volumePool, navigableClasses, classLookupFailed, loading, error, retry } = useVolumePoolDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'VolumePoolList' })
  } else {
    retry()
  }
}
</script>
