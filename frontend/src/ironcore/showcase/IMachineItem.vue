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
      :button-text="error.code === 404 ? 'Back to Machines' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="machine">
      <i-machine-yaml
        v-if="route.name === 'MachineItemYaml'"
        v-model:machine="machine"
      />
      <i-machine-details
        v-else
        :machine="machine"
        :related-resources="relatedResources"
      />
      <i-machine-delete
        v-if="route.name !== 'MachineItemYaml'"
        v-model:machine="machine"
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

import IMachineDetails from './IMachineDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import IMachineDelete from './IMachineDelete.vue'
import { useMachineDetails } from './machineDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { machine, relatedResources, loading, error, retry } = useMachineDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'MachineList', params: { namespace: route.params.namespace } })
  } else {
    retry()
  }
}
</script>
