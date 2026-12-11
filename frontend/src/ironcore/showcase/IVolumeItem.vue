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
      :button-text="error.code === 404 ? 'Back to Volumes' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="volume">
      <i-resource-actions
        :resource="volume"
        kind="Volume"
        @refresh="retry"
      />
      <i-machine-yaml
        v-if="route.name === 'VolumeItemYaml'"
        :machine="volume"
        resource-kind="volume"
      />
      <i-volume-details
        v-else
        :volume="volume"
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

import IVolumeDetails from './IVolumeDetails.vue'
import IResourceActions from './IResourceActions.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useVolumeDetails } from './volumeDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { volume, loading, error, retry } = useVolumeDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'VolumeList', params: { namespace: route.params.namespace } })
  } else {
    retry()
  }
}
</script>
