<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <div class="fill-height">
    <g-loading :model-value="!ready && !error" />
    <g-error
      v-if="error"
      code="500"
      text="Unable to display YAML"
      :message="error"
      button-text="Retry viewer"
      @click="retry"
    />
    <g-yaml-editor
      v-else
      :key="attempt"
      class="fill-height"
      :identifier="injectionKey"
      hide-managed-fields-toggle
    >
      <template #modificationWarning>
        Only spec.power (On/Off) may change. {{ canSave ? 'Saving requires final confirmation.' : 'Persistence is disabled for this Machine. Nothing will be saved.' }}
      </template>
      <template #errorMessage>
        <g-message
          v-model:message="message"
          v-model:detailed-message="details"
          :color="messageColor"
          class="ma-0"
          tile
        />
      </template>
      <template #toolbarItemsRight>
        <v-btn
          v-if="canEdit && !editing"
          variant="text"
          :loading="busy"
          @click="beginEdit"
        >
          Edit YAML
        </v-btn>
        <template v-if="editing">
          <v-btn
            variant="text"
            :disabled="saving"
            @click="cancel"
          >
            Cancel
          </v-btn>
          <v-btn
            variant="text"
            :disabled="clean || busy"
            :loading="busy"
            @click="review"
          >
            Review &amp; validate
          </v-btn>
          <v-btn
            v-if="canSave"
            variant="text"
            :disabled="!validatedYaml || busy"
            :loading="saving"
            @click="save"
          >
            Save
          </v-btn>
        </template>
      </template>
    </g-yaml-editor>
    <g-confirm-dialog ref="confirmDialog" />
  </div>
</template>
<script setup>
import {
  provide,
  ref,
  shallowRef,
  computed,
  watch,
  onBeforeUnmount,
} from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import {
  load as yamlLoad,
  JSON_SCHEMA,
} from 'js-yaml'

import GMessage from '@/components/GMessage.vue'
import GConfirmDialog from '@/components/dialogs/GConfirmDialog.vue'
import GYamlEditor from '@/components/GYamlEditor.vue'
import GError from '@/components/GError.vue'
import GLoading from '@/components/GLoading.vue'

import { errorDetailsFromError } from '@/utils/error'

import { localApi } from './localApi'
import { localTarget } from './target'
import { isLocal } from './mode'
import { useMachineYaml } from './useMachineYaml'

import isEqual from 'lodash/isEqual'
import escape from 'lodash/escape'

const props = defineProps({ machine: { type: Object, required: true }, resourceKind: { type: String, default: 'machine' } })
const emit = defineEmits(['update:machine'])
const actualMachine = shallowRef(props.machine)
const injectionKey = 'machine-yaml'
const editing = ref(false)
const busy = ref(false)
const saving = ref(false)
const validatedYaml = ref()
const message = ref()
const details = ref()
const messageColor = ref('error')
const confirmDialog = ref(null)
const canEdit = computed(() => isLocal && localTarget.value.id === 'local' && props.resourceKind === 'machine')
const canSave = computed(() => {
  const gate = localTarget.value.machinePersistence
  const metadata = actualMachine.value.metadata
  return canEdit.value && gate?.enabled === true && gate.machine?.namespace === metadata.namespace && gate.machine?.name === metadata.name && gate.machine?.uid === metadata.uid
})
const editor = useMachineYaml(actualMachine, { resourceKind: props.resourceKind, editing, saving })
const refreshOriginal = editor.refreshEditor
editor.refreshEditor = () => editing.value ? editor.setEditorValue(baseline) : refreshOriginal()
provide(injectionKey, editor)
const { ready, error, clean } = editor
let baseline
let requestId = 0
function failure (err) {
  messageColor.value = 'error'
  message.value = 'Machine validation failed. No changes were saved.'
  details.value = err.response ? errorDetailsFromError(err).detailedMessage : err.message
}
async function beginEdit () {
  if (!canEdit.value || busy.value) {
    return
  }
  const id = ++requestId
  busy.value = true
  message.value = details.value = undefined
  try {
    const { namespace, name } = props.machine.metadata
    const result = await localApi.getMachineEdit(namespace, name)
    if (id !== requestId || !canEdit.value) {
      return
    }
    baseline = result.data
    editor.setEditorValue(baseline)
    editing.value = true
    editor.focusEditor()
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
function cancel () {
  requestId++
  busy.value = false
  editing.value = false
  saving.value = false
  validatedYaml.value = undefined
  baseline = undefined
  message.value = details.value = undefined
  editor.refreshEditor()
}
async function review () {
  if (!editing.value || !canEdit.value || busy.value) {
    return
  }
  const id = ++requestId
  const yaml = editor.getDocumentValue()
  busy.value = true
  validatedYaml.value = undefined
  message.value = details.value = undefined
  try {
    const proposed = yamlLoad(yaml, { schema: JSON_SCHEMA })
    const expected = { ...baseline, spec: { ...baseline.spec, power: proposed?.spec?.power } }
    if (!isEqual(proposed, expected) || !['On', 'Off'].includes(proposed?.spec?.power)) {
      throw new Error('Only spec.power (On/Off) may change. Resource identity and all other fields must remain unchanged.')
    }
    const confirmed = await confirmDialog.value.waitForConfirmation({
      captionText: 'Review Machine power',
      confirmButtonText: 'Validate dry-run',
      messageHtml: 'spec.power: <b>' + escape(baseline.spec.power) + '</b> → <b>' + escape(proposed.spec.power) + '</b><br/>Validate against the Local API. No changes will be saved.',
    })
    if (!confirmed || id !== requestId || yaml !== editor.getDocumentValue() || !canEdit.value) {
      return
    }
    const { namespace, name } = baseline.metadata
    await localApi.validateMachine(namespace, name, yaml)
    if (id === requestId && yaml === editor.getDocumentValue()) {
      messageColor.value = 'success'
      message.value = 'Server-side dry-run passed. No changes were saved.'
      validatedYaml.value = proposed.spec.power !== baseline.spec.power ? yaml : undefined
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
async function save () {
  const yaml = editor.getDocumentValue()
  if (!editing.value || !canSave.value || busy.value || yaml !== validatedYaml.value) {
    return
  }
  const id = ++requestId
  const { namespace, name } = baseline.metadata
  const power = yamlLoad(yaml, { schema: JSON_SCHEMA }).spec.power
  busy.value = true
  message.value = details.value = undefined
  let submitted = false
  let persisted = false
  try {
    // Refresh validation before showing the final confirmation. The backend also
    // independently validates/authorizes again when Save is submitted.
    await localApi.validateMachine(namespace, name, yaml)
    if (id !== requestId || yaml !== editor.getDocumentValue() || !canSave.value) {
      return
    }
    const confirmed = await confirmDialog.value.waitForConfirmation({
      captionText: 'Save Local Machine power?',
      confirmButtonText: 'Save',
      messageHtml: escape(localTarget.value.title) + '<br/>Machine: <b>' + escape(namespace + '/' + name) + '</b><br/>UID: ' + escape(baseline.metadata.uid) + '<br/>spec.power: <b>' + escape(baseline.spec.power) + '</b> → <b>' + escape(power) + '</b><br/>This saves the change to Kubernetes.',
    })
    if (!confirmed || id !== requestId || yaml !== validatedYaml.value || yaml !== editor.getDocumentValue() || !canSave.value) {
      return
    }
    saving.value = true
    submitted = true
    const result = await localApi.saveMachine(namespace, name, yaml)
    if (result.data.persisted !== true) {
      throw new Error('Save was not acknowledged. Reload the actual resource before trying again.')
    }
    persisted = true
    const reloaded = await localApi.getMachine(namespace, name)
    if (id !== requestId) {
      return
    }
    editing.value = false
    baseline = undefined
    actualMachine.value = reloaded.data
    editor.refreshEditor()
    emit('update:machine', reloaded.data)
    await Promise.resolve()
    messageColor.value = 'success'
    message.value = 'Machine power saved. The actual resource was reloaded.'
  } catch (err) {
    if (id === requestId) {
      messageColor.value = 'error'
      if (persisted) {
        message.value = 'Machine power was saved, but reload failed. Cancel and reload the resource before continuing.'
      } else {
        message.value = submitted ? 'Machine Save failed. Reload the resource before trying again.' : 'Machine validation failed. No changes were saved.'
      }
      details.value = err.response ? errorDetailsFromError(err).detailedMessage : err.message
    }
  } finally {
    if (id === requestId) {
      busy.value = saving.value = false
      validatedYaml.value = undefined
    }
  }
}
watch(() => props.machine, value => {
  if (value !== actualMachine.value) {
    actualMachine.value = value
    cancel()
  }
})
watch(localTarget, cancel)
onBeforeUnmount(cancel)
watch(editor.historySize, () => {
  message.value = details.value = undefined
  validatedYaml.value = undefined
})
onBeforeRouteLeave(async () => {
  if (saving.value) {
    return false
  }
  if (!editing.value || clean.value) {
    return true
  }
  const leave = await confirmDialog.value.waitForConfirmation({ captionText: 'Leave Editor?', messageHtml: 'Discard the unpersisted Machine edits?', confirmButtonText: 'Discard' })
  if (leave) {
    cancel()
  }
  return leave
})
const attempt = ref(0)
function retry () {
  error.value = null
  attempt.value++
}
</script>
