<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <div class="fill-height d-flex flex-column">
    <v-alert
      v-if="allowed"
      type="info"
      variant="tonal"
      density="compact"
      class="ma-3 flex-shrink-0"
    >
      {{ localTarget.title }} · Namespace: {{ namespace }}.
      {{ canCreate ? 'Creation requires explicit confirmation.' : 'Proposal only. Creation is disabled.' }}
    </v-alert>
    <g-loading :model-value="loading || (!!proposal && !editorReady && !editorError)" />
    <g-error
      v-if="loadError || editorError"
      :code="loadError?.code ?? 503"
      text="Unable to load Machine proposal"
      :message="loadError?.message || editorError"
      button-text="Retry"
      @click="reload"
    />
    <template v-else-if="proposal">
      <v-tabs
        v-model="tab"
        class="flex-shrink-0"
        color="primary"
      >
        <v-tab value="overview">
          Overview
        </v-tab>
        <v-tab value="yaml">
          YAML
        </v-tab>
      </v-tabs>
      <v-alert
        v-if="yamlError"
        type="error"
        variant="tonal"
        class="ma-3 flex-shrink-0"
      >
        {{ yamlError }}. Your YAML changes are retained. Correct them in the YAML tab.
      </v-alert>
      <i-machine-create-overview
        v-show="tab === 'overview'"
        :machine="overview"
        :disabled="!!yamlError || !editorReady || submitting"
        class="flex-grow-1 overflow-y-auto"
        @update:name="updateName"
      />
      <!-- Keep the original editor mounted to retain document and history across tabs. -->
      <g-yaml-editor
        v-show="tab === 'yaml'"
        :identifier="injectionKey"
        hide-managed-fields-toggle
        class="flex-grow-1 min-h-0px"
      >
        <template #modificationWarning>
          {{ localTarget.title }} · Namespace: {{ namespace }}.
          Proposal only until the separately controlled lifecycle gate is enabled.
        </template>
      </g-yaml-editor>
      <g-message
        v-model:message="message"
        v-model:detailed-message="details"
        :color="messageColor"
        class="ma-0 flex-shrink-0"
        tile
      />
      <v-divider />
      <div class="d-flex justify-end pa-2 flex-shrink-0">
        <v-btn
          variant="text"
          :disabled="submitting"
          @click="cancel"
        >
          Cancel
        </v-btn>
        <v-btn
          variant="text"
          :disabled="busy || !editorReady"
          :loading="busy"
          @click="review"
        >
          Review &amp; validate
        </v-btn>
        <v-btn
          v-if="canCreate"
          variant="text"
          :disabled="!validatedYaml || busy"
          @click="create"
        >
          Create
        </v-btn>
      </div>
    </template>
    <g-confirm-dialog ref="confirmDialog" />
    <i-local-reauthentication
      v-model="reauthenticate"
      @authenticated="validatedYaml = undefined"
    />
  </div>
</template>
<script setup>
// Gardener GNewShootEditor pattern, with the existing Machine editor adapter.
import {
  ref,
  shallowRef,
  computed,
  provide,
  watch,
  onBeforeUnmount,
} from 'vue'
import {
  useRoute,
  useRouter,
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
} from 'vue-router'
import {
  load,
  dump,
  JSON_SCHEMA,
} from 'js-yaml'

import GYamlEditor from '@/components/GYamlEditor.vue'
import GConfirmDialog from '@/components/dialogs/GConfirmDialog.vue'
import GMessage from '@/components/GMessage.vue'
import GError from '@/components/GError.vue'
import GLoading from '@/components/GLoading.vue'

import { errorDetailsFromError } from '@/utils/error'

import IMachineCreateOverview from './IMachineCreateOverview.vue'
import ILocalReauthentication from './ILocalReauthentication.vue'
import { useMachineYaml } from './useMachineYaml'
import { localApi } from './localApi'
import { localTarget } from './target'
import { isLocal } from './mode'

import escape from 'lodash/escape'

const route = useRoute()
const router = useRouter()
const namespace = computed(() => route.params.namespace)
const allowed = computed(() => isLocal && localTarget.value.id === 'local')
const canCreate = computed(() => allowed.value && localTarget.value.machineLifecycle?.enabled === true && localTarget.value.machineLifecycle.machine?.namespace === namespace.value)
const injectionKey = 'create-machine-editor'
const proposal = shallowRef()
const overview = shallowRef()
const tab = ref('overview')
const yamlError = ref()
function syncOverview (yaml) {
  try {
    const value = load(yaml, { schema: JSON_SCHEMA })
    if (value?.apiVersion !== 'compute.ironcore.dev/v1alpha1' || value?.kind !== 'Machine' || !value.metadata || typeof value.metadata !== 'object' || Array.isArray(value.metadata) || !value.spec || typeof value.spec !== 'object' || Array.isArray(value.spec)) {
      throw new Error('Expected one Machine document with metadata and spec')
    }
    overview.value = value
    yamlError.value = undefined
  } catch (err) {
    yamlError.value = err.message
  }
}
function updateName (name) {
  if (yamlError.value || submitting.value || !editorReady.value) {
    return
  }
  // Change only the form-owned field in the complete current document.
  syncOverview(editor.getDocumentValue())
  if (!yamlError.value) {
    editor.updateDocumentValue(dump({ ...overview.value, metadata: { ...overview.value.metadata, name } }))
  }
}
const loading = ref(false)
const loadError = ref()
const busy = ref(false)
const submitting = ref(false)
const message = ref()
const details = ref()
const messageColor = ref('error')
const validatedYaml = ref()
const confirmDialog = ref()
const reauthenticate = ref(false)
const editor = useMachineYaml(proposal, { editing: allowed, saving: submitting, onDocumentChanged: syncOverview })
const { ready: editorReady, error: editorError } = editor
provide(injectionKey, editor)
let requestId = 0
let created = false
let discarding = false
function invalidate () {
  requestId++
  validatedYaml.value = undefined
  message.value = details.value = undefined
  busy.value = false
}
async function reload () {
  invalidate()
  proposal.value = undefined
  editorError.value = undefined
  if (!allowed.value) {
    loadError.value = { code: 403, message: 'Machine proposals are available only in Local IronCore-in-a-Box' }
    return
  }
  const id = requestId
  loading.value = true
  loadError.value = undefined
  try {
    const result = await localApi.getMachineProposal(namespace.value)
    if (id === requestId) {
      overview.value = result.data
      yamlError.value = undefined
      proposal.value = result.data
    }
  } catch (err) {
    if (id === requestId) {
      loadError.value = { code: err.statusCode ?? err.response?.status ?? 503, message: err.response ? errorDetailsFromError(err).detailedMessage : err.message }
    }
  } finally {
    if (id === requestId) {
      loading.value = false
    }
  }
}
function failure (err, submitted = false) {
  reauthenticate.value = err.statusCode === 401
  messageColor.value = 'error'
  message.value = submitted ? 'Machine creation could not be confirmed. Observe the actual resource before another attempt.' : 'Machine proposal validation failed. No Machine was created.'
  details.value = err.response ? errorDetailsFromError(err).detailedMessage : err.message
}
function identity (yaml) {
  const proposed = load(yaml, { schema: JSON_SCHEMA })
  if (proposed?.apiVersion !== 'compute.ironcore.dev/v1alpha1' || proposed?.kind !== 'Machine' || proposed?.metadata?.namespace !== namespace.value || !proposed?.metadata?.name) {
    throw new Error('Expected a Machine with the intended namespace and name')
  }
  return proposed.metadata.name
}
async function review () {
  if (!allowed.value || busy.value) {
    return
  }
  const id = ++requestId
  const yaml = editor.getDocumentValue()
  busy.value = true
  validatedYaml.value = undefined
  try {
    const name = identity(yaml)
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Review Machine proposal', confirmButtonText: 'Validate proposal', messageHtml: escape(localTarget.value.title) + '<br/>Machine: <b>' + escape(namespace.value + '/' + name) + '</b><br/>No Machine is created by validation.' })
    if (!confirmed || id !== requestId || yaml !== editor.getDocumentValue() || !allowed.value) {
      return
    }
    const result = await localApi.validateMachineCreation(namespace.value, yaml)
    if (id === requestId && yaml === editor.getDocumentValue()) {
      messageColor.value = 'success'
      message.value = result.data.admissionValidated ? 'Creation admission dry-run passed. No Machine was created; runtime is unverified.' : 'Proposal checks passed. API admission and runtime are unverified. Creation remains disabled.'
      validatedYaml.value = result.data.admissionValidated ? yaml : undefined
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
async function create () {
  const yaml = editor.getDocumentValue()
  if (!canCreate.value || busy.value || !validatedYaml.value || yaml !== validatedYaml.value) {
    return
  }
  const id = ++requestId
  const target = localTarget.value
  const ns = namespace.value
  let submitted = false
  busy.value = true
  try {
    const name = identity(yaml)
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Create disposable Local Machine?', confirmButtonText: 'Create', messageHtml: escape(target.title) + '<br/>Namespace: ' + escape(ns) + '<br/>Name: <b>' + escape(name) + '</b><br/>Creates this Machine in Kubernetes. VM creation must be verified separately.' })
    if (!confirmed || id !== requestId || yaml !== editor.getDocumentValue() || yaml !== validatedYaml.value || !canCreate.value) {
      return
    }
    submitted = submitting.value = true
    const result = await localApi.createMachine(ns, yaml)
    if (id !== requestId || target !== localTarget.value) {
      return
    }
    if (result.data.accepted !== true || result.data.machine?.metadata?.name !== name || result.data.machine?.metadata?.namespace !== ns) {
      throw new Error('CREATE response identity is uncertain')
    }
    await localApi.getTarget()
    created = true
    submitting.value = false
    await router.push({ name: 'MachineItem', params: { namespace: ns, name } })
  } catch (err) {
    // Target refresh may invalidate the editor. Still report acknowledged-create
    // navigation/reload failure instead of implying no resource exists.
    if (id === requestId || submitted) {
      failure(err, submitted)
    }
  } finally {
    submitting.value = busy.value = false
    validatedYaml.value = undefined
  }
}
async function cancel () {
  if (await leave()) {
    invalidate()
    discarding = true
    try {
      await router.push({ name: 'MachineList', params: { namespace: namespace.value } })
    } finally {
      discarding = false
    }
  }
}
async function leave () {
  if (submitting.value) {
    return false
  }
  if (created || discarding || editor.clean.value) {
    return true
  }
  const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Leave Create Machine page?', confirmButtonText: 'Discard', messageHtml: 'Discard this unpersisted proposal?' })
  if (confirmed) {
    invalidate()
  }
  return confirmed
}
onBeforeRouteLeave(leave)
onBeforeRouteUpdate(leave)
watch(() => [namespace.value, localTarget.value], reload, { immediate: true })
watch(editor.historySize, () => {
  validatedYaml.value = undefined
  message.value = details.value = undefined
})
onBeforeUnmount(invalidate)
</script>
