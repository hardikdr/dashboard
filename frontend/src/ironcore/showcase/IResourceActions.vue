<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <v-card
    v-if="eligible"
    class="ma-3"
  >
    <g-toolbar title="Lifecycle" />
    <v-card-text>
      <v-btn
        variant="text"
        :disabled="busy || pending"
        :to="{ name: kind + 'Edit', params: { namespace: resource.metadata.namespace, name: resource.metadata.name } }"
      >
        Edit {{ kind }}
      </v-btn>
      <v-btn
        variant="text"
        :disabled="busy || pending"
        @click="remove"
      >
        Delete {{ kind }}
      </v-btn>
      <v-btn
        variant="text"
        :disabled="busy"
        :loading="busy"
        @click="observe"
      >
        Refresh lifecycle state
      </v-btn>
      <v-select
        v-model="machineName"
        :items="machineNames"
        label="Test-owned Machine"
        variant="underlined"
        :disabled="busy || pending"
      />
      <v-text-field
        v-model="slot"
        label="Attachment slot name"
        variant="underlined"
        :disabled="busy || pending"
        hint="Use the Machine's exact standalone resource slot when detaching"
        persistent-hint
      />
      <v-btn
        variant="text"
        :disabled="busy || pending || !machineName || !slot"
        @click="attachment('attach')"
      >
        Attach
      </v-btn>
      <v-btn
        variant="text"
        :disabled="busy || pending || !machineName || !slot"
        @click="attachment('detach')"
      >
        Detach
      </v-btn>
      <router-link
        v-if="machineName"
        :to="{ name: 'MachineItem', params: { namespace: resource.metadata.namespace, name: machineName } }"
      >
        Observe Machine attachments
      </router-link>
      <p class="text-body-medium mt-3">
        Detachment updates the Machine slot and retains this resource. Wait for observed attachment and claim release before deleting.
      </p>
      <g-message
        v-model:message="message"
        v-model:detailed-message="details"
        :color="color"
      />
    </v-card-text>
    <g-confirm-dialog ref="confirmDialog" />
    <i-local-reauthentication v-model="reauthenticate" />
  </v-card>
</template>
<script setup>
import {
  computed,
  ref,
  watch,
  onBeforeUnmount,
} from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

import GToolbar from '@/components/GToolbar.vue'
import GMessage from '@/components/GMessage.vue'
import GConfirmDialog from '@/components/dialogs/GConfirmDialog.vue'

import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'
import ILocalReauthentication from './ILocalReauthentication.vue'

import escape from 'lodash/escape'

const props = defineProps({ resource: { type: Object, required: true }, kind: { type: String, required: true } })
const emit = defineEmits(['refresh'])
const eligible = computed(() => {
  const receipt = localTarget.value.machineLifecycle?.resources?.find(r => r.kind === props.kind && r.name === props.resource.metadata.name)?.receipt
  return isLocal && localTarget.value.id === 'local' && localTarget.value.machineLifecycle?.development === true && receipt?.namespace === props.resource.metadata.namespace && receipt?.uid === props.resource.metadata.uid
})
const machineNames = computed(() => localTarget.value.machineLifecycle?.resources?.filter(r => r.kind === 'Machine' && r.receipt?.namespace === props.resource.metadata.namespace && !r.apiAbsentAt).map(r => r.name) ?? [])
const machineName = ref()
const slot = ref(props.kind === 'Volume' ? 'data' : 'eth0')
const busy = ref(false)
const submitting = ref(false)
const pending = ref(!!props.resource.metadata.deletionTimestamp)
const message = ref()
const details = ref()
const color = ref('info')
const confirmDialog = ref()
const reauthenticate = ref(false)
let requestId = 0
const request = (suffix, body) => localApi.resourceLifecycle(props.resource.metadata.namespace, props.kind === 'Volume' ? 'volumes' : 'networkinterfaces', encodeURIComponent(props.resource.metadata.name) + '/' + suffix, body)
function show (result) {
  color.value = 'info'
  if (result.phase === 'api-absent') {
    pending.value = true; message.value = 'Resource is absent from Kubernetes. Provider cleanup remains unverified.'
  } else if (['deleting', 'deletion-requested'].includes(result.phase)) {
    pending.value = true; message.value = 'Deletion is in progress. Remaining finalizers: ' + (result.resource?.metadata?.finalizers?.join(', ') ?? 'refresh to observe')
  } else {
    message.value = 'API-reported state: ' + (result.resource?.status?.state ?? 'not reported') + '. Runtime verification is separate.'
  }
}
function failure (cause) {
  reauthenticate.value = cause.statusCode === 401
  color.value = 'error'; message.value = 'Lifecycle request failed. Refresh actual resource state before further action.'
  details.value = cause.response?.data?.message ?? cause.message
}
async function operation (perform) {
  if (!eligible.value || busy.value) {
    return
  }
  const id = ++requestId
  busy.value = true
  try {
    await perform(id)
  } catch (cause) {
    if (id === requestId) {
      failure(cause)
    }
  } finally {
    submitting.value = false; if (id === requestId) {
      busy.value = false
    }
  }
}
async function observe () {
  return operation(async id => {
    const result = await request('observe', { uid: props.resource.metadata.uid })
    if (id === requestId) {
      show(result.data); emit('refresh')
    }
  })
}
async function review () {
  const result = await request('observe', { uid: props.resource.metadata.uid })
  if (result.data.phase !== 'present') {
    show(result.data); return
  }
  return result.data.resource.metadata
}
async function remove () {
  if (pending.value) {
    return
  }
  return operation(async id => {
    const identity = await review()
    if (!identity || id !== requestId) {
      return
    }
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Delete ' + props.kind + '?', confirmValue: identity.name, confirmButtonText: 'Delete', messageHtml: escape(localTarget.value.title + ' · ' + identity.namespace + '/' + identity.name) + '<br/>UID: ' + escape(identity.uid) + '<br/>Requires released Machine references and normal controller cleanup.' })
    if (!confirmed || id !== requestId || !eligible.value) {
      return
    }
    submitting.value = true
    const result = await request('delete', { uid: identity.uid, resourceVersion: identity.resourceVersion })
    if (id === requestId) {
      show(result.data)
    }
  })
}
async function attachment (action) {
  if (pending.value) {
    return
  }
  return operation(async id => {
    const identity = await review()
    if (!identity || id !== requestId) {
      return
    }
    const selectedName = machineName.value
    const selectedSlot = slot.value
    const machine = (await localApi.getMachine(identity.namespace, selectedName)).data
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: action === 'attach' ? 'Attach resource?' : 'Detach resource?', confirmValue: identity.name, confirmButtonText: action === 'attach' ? 'Attach' : 'Detach', messageHtml: escape(identity.namespace + '/' + identity.name) + '<br/>Resource UID: ' + escape(identity.uid) + '<br/>Machine: ' + escape(selectedName) + '<br/>Machine UID: ' + escape(machine.metadata.uid) + '<br/>Slot: ' + escape(selectedSlot) + '<br/>Updates desired configuration; observe runtime separately.' })
    if (!confirmed || id !== requestId || !eligible.value || selectedName !== machineName.value || selectedSlot !== slot.value) {
      return
    }
    submitting.value = true
    const result = await request('attachment', { uid: identity.uid, resourceVersion: identity.resourceVersion, machine: { name: selectedName, uid: machine.metadata.uid, resourceVersion: machine.metadata.resourceVersion }, slot: selectedSlot, action })
    if (id === requestId && result.data.accepted) {
      color.value = 'info'; message.value = 'Machine configuration update accepted. Observe actual attachment state on its detail page.'; emit('refresh')
    }
  })
}
watch(() => props.resource.metadata.uid, () => {
  requestId++; pending.value = !!props.resource.metadata.deletionTimestamp
})
watch(() => props.resource.metadata.deletionTimestamp, value => {
  if (value) {
    pending.value = true
  }
})
onBeforeRouteLeave(() => !submitting.value)
onBeforeUnmount(() => {
  requestId++
})
</script>
