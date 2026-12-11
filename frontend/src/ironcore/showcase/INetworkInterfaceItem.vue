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
      :button-text="error.code === 404 ? 'Back to NetworkInterfaces' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="networkInterface">
      <i-resource-actions
        :resource="networkInterface"
        kind="NetworkInterface"
        @refresh="retry"
      />
      <i-machine-yaml
        v-if="route.name === 'NetworkInterfaceItemYaml'"
        :machine="networkInterface"
        resource-kind="networkinterface"
      />
      <i-network-interface-details
        v-else
        :network-interface="networkInterface"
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

import INetworkInterfaceDetails from './INetworkInterfaceDetails.vue'
import IResourceActions from './IResourceActions.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useNetworkInterfaceDetails } from './networkInterfaceDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { networkInterface, loading, error, retry } = useNetworkInterfaceDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'NetworkInterfaceList', params: { namespace: route.params.namespace } })
  } else {
    retry()
  }
}
</script>
