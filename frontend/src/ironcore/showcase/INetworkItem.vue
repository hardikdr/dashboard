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
      :button-text="error.code === 404 ? 'Back to Networks' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="network">
      <i-machine-yaml
        v-if="route.name === 'NetworkItemYaml'"
        :machine="network"
        resource-kind="network"
      />
      <i-network-details
        v-else
        :network="network"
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

import INetworkDetails from './INetworkDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useNetworkDetails } from './networkDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { network, loading, error, retry } = useNetworkDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'NetworkList', params: { namespace: route.params.namespace } })
  } else {
    retry()
  }
}
</script>
