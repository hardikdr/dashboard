<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <div
    v-if="eligible"
    class="ma-3"
  >
    <v-btn
      variant="text"
      :disabled="busy || pending"
      :loading="busy"
      @click="remove"
    >
      Delete disposable Machine
    </v-btn>
    <v-btn
      variant="text"
      :disabled="busy"
      @click="observe"
    >
      Refresh lifecycle state
    </v-btn>
    <g-message
      v-model:message="message"
      v-model:detailed-message="details"
      :color="color"
    />
    <g-confirm-dialog ref="confirmDialog" />
    <i-local-reauthentication v-model="reauthenticate" />
  </div>
</template>
<script setup>
import {
  computed,
  ref,
  watch,
  onBeforeUnmount,
} from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

import GMessage from '@/components/GMessage.vue'
import GConfirmDialog from '@/components/dialogs/GConfirmDialog.vue'

import { errorDetailsFromError } from '@/utils/error'

import { localApi } from './localApi'
import ILocalReauthentication from './ILocalReauthentication.vue'
import { localTarget } from './target'
import { isLocal } from './mode'

import escape from 'lodash/escape'

const props = defineProps({ machine: { type: Object, required: true } })
const emit = defineEmits(['update:machine'])
const eligible = computed(() => {
  const m = props.machine.metadata
  const capability = localTarget.value.machineLifecycle
  const receipt = capability?.development ? capability.resources?.find(r => r.kind === 'Machine' && r.name === m.name)?.receipt : capability?.created
  return isLocal && localTarget.value.id === 'local' && localTarget.value.machineLifecycle?.enabled === true && receipt?.namespace === m.namespace && receipt?.name === m.name && receipt?.uid === m.uid
})
const pending = ref(!!props.machine.metadata.deletionTimestamp)
const busy = ref(false)
const submitting = ref(false)
const message = ref()
const details = ref()
const color = ref('info')
const confirmDialog = ref()
const reauthenticate = ref(false)
let requestId = 0
function invalidate () {
  requestId++
  message.value = details.value = undefined
  busy.value = false
}
function show (result) {
  color.value = 'info'
  const m = result.machine
  if (m) {
    pending.value = !!m.metadata.deletionTimestamp
    emit('update:machine', m)
  }
  if (result.phase === 'api-absent') {
    pending.value = true
    message.value = 'Machine is absent from the API. Actual VM and dependent-resource cleanup still require verification.'
  } else if (result.phase === 'deleting' || result.phase === 'deletion-requested') {
    pending.value = true
    message.value = result.phase === 'deleting' ? 'API reports deletion in progress. Remaining finalizers: ' + (m.metadata.finalizers?.join(', ') || 'none reported') : 'DELETE was accepted. Refresh to observe controller progress; cleanup is unverified.'
  } else {
    message.value = 'API-reported Machine state: ' + (m?.status?.state || 'not reported') + '. VM lifecycle verification is separate.'
  }
}
function failure (err) {
  reauthenticate.value = err.statusCode === 401
  color.value = 'error'
  message.value = 'Lifecycle request failed. Refresh the actual resource before another attempt.'
  details.value = err.response ? errorDetailsFromError(err).detailedMessage : err.message
}
async function observe () {
  if (!eligible.value || busy.value) {
    return
  }
  const id = ++requestId
  busy.value = true
  try {
    const { namespace, name, uid } = props.machine.metadata
    const result = await localApi.observeMachineLifecycle(namespace, name, uid)
    if (id === requestId && eligible.value) {
      show(result.data)
    }
  } catch (err) {
    if (id === requestId) {
      failure(err)
    }
  } finally {
    if (id === requestId) {
      busy.value = false
    }
  }
}
async function remove () {
  if (!eligible.value || busy.value || pending.value) {
    return
  }
  const id = ++requestId
  const { namespace, name, uid } = props.machine.metadata
  const target = localTarget.value
  busy.value = true
  try {
    const result = await localApi.observeMachineLifecycle(namespace, name, uid)
    if (id !== requestId || !eligible.value) {
      return
    }
    if (result.data.phase !== 'present') {
      show(result.data)
      return
    }
    const reviewed = result.data.machine.metadata
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Delete disposable Local Machine?', confirmButtonText: 'Delete', confirmValue: name, messageHtml: escape(target.title) + '<br/>Namespace: ' + escape(namespace) + '<br/>Name: <b>' + escape(name) + '</b><br/>UID: ' + escape(uid) + '<br/>Requests normal deletion. Controllers own finalizers and runtime cleanup.' })
    if (!confirmed || id !== requestId || !eligible.value || target !== localTarget.value || reviewed.uid !== uid) {
      return
    }
    submitting.value = true
    const deleted = await localApi.deleteMachine(namespace, name, uid, reviewed.resourceVersion)
    if (id === requestId) {
      show(deleted.data)
    }
  } catch (err) {
    if (id === requestId) {
      failure(err)
    }
  } finally {
    submitting.value = false
    if (id === requestId) {
      busy.value = false
    }
  }
}
watch(localTarget, invalidate)
watch(() => props.machine.metadata.deletionTimestamp, value => {
  pending.value = !!value
})
watch(() => props.machine.metadata.uid, invalidate)
onBeforeRouteLeave(() => !submitting.value)
onBeforeUnmount(invalidate)
</script>
