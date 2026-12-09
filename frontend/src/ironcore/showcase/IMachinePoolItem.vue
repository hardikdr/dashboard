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
      :button-text="error.code === 404 ? 'Back to MachinePools' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="machinePool">
      <i-machine-yaml
        v-if="route.name === 'MachinePoolItemYaml'"
        :machine="machinePool"
        resource-kind="machinepool"
      />
      <i-machine-pool-details
        v-else
        :machine-pool="machinePool"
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

import IMachinePoolDetails from './IMachinePoolDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useMachinePoolDetails } from './machinePoolDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { machinePool, navigableClasses, classLookupFailed, loading, error, retry } = useMachinePoolDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'MachinePoolList' })
  } else {
    retry()
  }
}
</script>
