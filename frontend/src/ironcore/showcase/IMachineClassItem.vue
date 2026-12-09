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
      :button-text="error.code === 404 ? 'Back to MachineClasses' : isLocal ? 'Retry' : 'Retry fixtures'"
      @click="onErrorAction"
    />
    <template v-else-if="machineClass">
      <i-machine-yaml
        v-if="route.name === 'MachineClassItemYaml'"
        :machine="machineClass"
        resource-kind="machineclass"
      />
      <i-machine-class-details
        v-else
        :machine-class="machineClass"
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

import IMachineClassDetails from './IMachineClassDetails.vue'
import IMachineYaml from './IMachineYaml.vue'
import { useMachineClassDetails } from './machineClassDetails'
import { isLocal } from './mode'

const route = useRoute()
const router = useRouter()
const { machineClass, loading, error, retry } = useMachineClassDetails(route)
function onErrorAction () {
  if (error.value.code === 404) {
    router.push({ name: 'MachineClassList' })
  } else {
    retry()
  }
}
</script>
