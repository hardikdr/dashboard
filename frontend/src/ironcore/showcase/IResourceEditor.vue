<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <div class="fill-height d-flex flex-column">
    <g-loading :model-value="loading" />
    <v-alert
      v-if="error"
      type="error"
      class="ma-3"
    >
      {{ error }}
    </v-alert>
    <template v-if="document">
      <v-alert
        type="info"
        variant="tonal"
        class="ma-3"
      >
        {{ localTarget.title }} · Namespace: {{ namespace }}. {{ editing ? 'Edit the supported configuration; API acceptance requires runtime observation.' : 'Create a disposable resource for a recorded test Machine.' }}
      </v-alert>
      <v-tabs
        v-model="tab"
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
        class="ma-3"
      >
        {{ yamlError }}. Correct the retained document in YAML.
      </v-alert>
      <v-container
        v-show="tab === 'overview'"
        fluid
        class="pa-6 flex-grow-1 overflow-y-auto"
      >
        <v-card class="mb-4">
          <g-toolbar :title="kind + ' Details'" />
          <v-card-text>
            <v-select
              :model-value="overview?.metadata?.name"
              :items="configuration.names"
              :label="kind + ' name'"
              :disabled="editing || locked"
              variant="underlined"
              @update:model-value="field('name', $event)"
            />
            <v-text-field
              :model-value="namespace"
              label="Authorized namespace"
              readonly
              variant="underlined"
            />
          </v-card-text>
        </v-card>
        <v-card>
          <g-toolbar :title="kind === 'Volume' ? 'Storage' : 'Network Configuration'" />
          <v-card-text v-if="kind === 'Volume'">
            <v-select
              :model-value="overview?.spec?.volumeClassRef?.name"
              :items="configuration.volumeClassNames"
              label="VolumeClass"
              :disabled="editing || locked"
              variant="underlined"
              @update:model-value="field('volumeClassRef', { name: $event })"
            />
            <v-select
              :model-value="overview?.spec?.volumePoolRef?.name"
              :items="configuration.volumePoolNames"
              label="VolumePool"
              :disabled="editing || locked"
              variant="underlined"
              @update:model-value="field('volumePoolRef', { name: $event })"
            />
            <v-text-field
              :model-value="overview?.spec?.resources?.storage"
              label="Storage capacity"
              :disabled="locked"
              variant="underlined"
              hint="Positive quantity such as 1Gi; growth only when editing. Maximum disposable size: 64Gi."
              persistent-hint
              @update:model-value="field('resources', { storage: $event })"
            />
          </v-card-text>
          <v-card-text v-else>
            <v-select
              :model-value="overview?.spec?.networkRef?.name"
              :items="configuration.networkNames"
              label="Network"
              :disabled="editing || locked"
              variant="underlined"
              @update:model-value="field('networkRef', { name: $event })"
            />
            <v-select
              :model-value="overview?.spec?.ipFamilies"
              :items="['IPv4', 'IPv6']"
              label="IP families"
              multiple
              :disabled="editing || locked"
              variant="underlined"
              @update:model-value="families"
            />
            <v-text-field
              v-for="(family, index) in overview?.spec?.ipFamilies ?? []"
              :key="family"
              :model-value="overview?.spec?.ips?.[index]?.value"
              :label="family + ' address'"
              :disabled="locked"
              variant="underlined"
              @update:model-value="address(index, $event)"
            />
          </v-card-text>
        </v-card>
      </v-container>
      <g-yaml-editor
        v-show="tab === 'yaml'"
        :identifier="injectionKey"
        hide-managed-fields-toggle
        class="flex-grow-1 min-h-0px"
      >
        <template #modificationWarning>
          {{ localTarget.title }} · {{ namespace }}. Retain server metadata and controller claims when editing.
        </template>
      </g-yaml-editor>
      <g-message
        v-model:message="message"
        v-model:detailed-message="details"
        :color="color"
      />
      <div class="d-flex justify-end pa-2">
        <v-btn
          variant="text"
          :disabled="submitting"
          @click="cancel"
        >
          Cancel
        </v-btn>
        <v-btn
          variant="text"
          :disabled="locked || busy"
          :loading="busy"
          @click="review"
        >
          Review &amp; validate
        </v-btn>
        <v-btn
          variant="text"
          :disabled="!validated || busy || locked"
          @click="persist"
        >
          {{ editing ? 'Save' : 'Create' }}
        </v-btn>
      </div>
    </template>
    <g-confirm-dialog ref="confirmDialog" />
    <i-local-reauthentication
      v-model="reauthenticate"
      @authenticated="validated = undefined"
    />
  </div>
</template>
<script setup>
import {
  computed,
  ref,
  shallowRef,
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

import GToolbar from '@/components/GToolbar.vue'
import GYamlEditor from '@/components/GYamlEditor.vue'
import GLoading from '@/components/GLoading.vue'
import GMessage from '@/components/GMessage.vue'
import GConfirmDialog from '@/components/dialogs/GConfirmDialog.vue'

import { localApi } from './localApi'
import { localTarget } from './target'
import { isLocal } from './mode'
import { useMachineYaml } from './useMachineYaml'
import ILocalReauthentication from './ILocalReauthentication.vue'

import escape from 'lodash/escape'

const props = defineProps({ kind: { type: String, required: true } })
const kind = computed(() => props.kind)
const resource = computed(() => kind.value === 'Volume' ? 'volumes' : 'networkinterfaces')
const route = useRoute()
const router = useRouter()
const namespace = computed(() => route.params.namespace)
const editing = computed(() => !!route.params.name)
const allowed = computed(() => isLocal && localTarget.value.id === 'local' && localTarget.value.machineLifecycle?.development === true)
const configuration = ref({ names: [], networkNames: [], volumeClassNames: [], volumePoolNames: [] })
const document = shallowRef()
const overview = shallowRef()
const tab = ref('overview')
const loading = ref(false)
const busy = ref(false)
const submitting = ref(false)
const error = ref()
const yamlError = ref()
const message = ref()
const details = ref()
const color = ref('error')
const validated = ref()
const confirmDialog = ref()
const reauthenticate = ref(false)
const injectionKey = 'resource-lifecycle-editor'
let requestId = 0
let saved = false
let discarding = false
function sync (yaml) {
  validated.value = undefined
  try {
    const value = load(yaml, { schema: JSON_SCHEMA })
    if (value?.kind !== kind.value || !value.metadata || !value.spec || Array.isArray(value.spec)) {
      throw new Error('Expected one ' + kind.value + ' with metadata and spec')
    }
    overview.value = value
    yamlError.value = undefined
  } catch (cause) {
    yamlError.value = cause.message
  }
}
const editor = useMachineYaml(document, { editing: allowed, saving: submitting, resourceKind: resource.value, onDocumentChanged: sync })
provide(injectionKey, editor)
const locked = computed(() => !allowed.value || !editor.ready.value || !!yamlError.value || submitting.value)
function field (key, value) {
  if (locked.value) {
    return
  }
  const next = structuredClone(overview.value)
  if (key === 'name') {
    next.metadata.name = value
  } else {
    // eslint-disable-next-line security/detect-object-injection -- form handlers pass fixed specification fields
    next.spec[key] = value
  }
  editor.updateDocumentValue(dump(next))
}
function families (value) {
  if (locked.value) {
    return
  }
  const next = structuredClone(overview.value)
  next.spec.ipFamilies = value
  // eslint-disable-next-line security/detect-object-injection -- bounded IP family index
  next.spec.ips = value.map((family, index) => next.spec.ips?.[index] ?? { value: '' })
  editor.updateDocumentValue(dump(next))
}
function address (index, value) {
  const next = structuredClone(overview.value.spec.ips)
  // eslint-disable-next-line security/detect-object-injection -- displayed IP family index
  next[index] = { value }
  field('ips', next)
}
const request = (suffix, body) => localApi.resourceLifecycle(namespace.value, resource.value, suffix, body)
async function reload () {
  const id = ++requestId
  document.value = undefined
  validated.value = undefined
  error.value = undefined
  if (!allowed.value) {
    error.value = 'This workflow requires explicitly enabled Local development mode'; return
  }
  loading.value = true
  try {
    const config = await request('configuration')
    if (id !== requestId) {
      return
    }
    configuration.value = config.data
    let value
    if (editing.value) {
      const receipt = localTarget.value.machineLifecycle.resources?.find(r => r.kind === kind.value && r.name === route.params.name)?.receipt
      if (!receipt || receipt.namespace !== namespace.value) {
        throw new Error('Only a recorded test-owned resource may be edited')
      }
      const result = await request(encodeURIComponent(route.params.name) + '/observe', { uid: receipt.uid })
      if (result.data.phase !== 'present') {
        throw new Error('Resource is absent or deleting')
      }
      value = result.data.resource
    } else {
      const records = localTarget.value.machineLifecycle.resources ?? []
      const names = config.data.names.filter(name => !records.some(r => r.kind === kind.value && r.name === name))
      const suffix = kind.value === 'Volume' ? '-volume' : '-nic'
      const name = names.find(name => records.some(r => r.kind === 'Machine' && r.receipt && !r.apiAbsentAt && r.name === name.slice(0, -suffix.length)))
      if (!name) {
        throw new Error('Create a disposable test Machine before its NIC or Volume')
      }
      value = { apiVersion: (kind.value === 'Volume' ? 'storage' : 'networking') + '.ironcore.dev/v1alpha1', kind: kind.value, metadata: { namespace: namespace.value, name }, spec: kind.value === 'Volume' ? { volumeClassRef: { name: config.data.volumeClassNames[0] ?? '' }, volumePoolRef: { name: config.data.volumePoolNames[0] ?? '' }, resources: { storage: '1Gi' } } : { networkRef: { name: config.data.networkNames[0] ?? '' }, ipFamilies: ['IPv4'], ips: [{ value: '' }] } }
    }
    if (id === requestId) {
      document.value = value; overview.value = value; yamlError.value = undefined
    }
  } catch (cause) {
    if (id === requestId) {
      error.value = cause.response?.data?.message ?? cause.message
    }
  } finally {
    if (id === requestId) {
      loading.value = false
    }
  }
}
function failure (cause) {
  reauthenticate.value = cause.statusCode === 401
  color.value = 'error'
  message.value = 'Request failed. Read the actual resource before another mutation.'
  details.value = cause.response?.data?.message ?? cause.message
}
async function review () {
  if (locked.value || busy.value) {
    return
  }
  const id = ++requestId
  const target = localTarget.value
  const yaml = editor.getDocumentValue()
  busy.value = true
  validated.value = undefined
  try {
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: 'Review ' + kind.value, confirmButtonText: 'Validate', messageHtml: escape(namespace.value + '/' + overview.value.metadata.name) + '<br/>Performs API admission validation. No resource is persisted.' })
    if (!confirmed || id !== requestId || yaml !== editor.getDocumentValue() || !allowed.value || target !== localTarget.value) {
      return
    }
    const suffix = editing.value ? encodeURIComponent(route.params.name) + '/validate-edit' : 'validate'
    const result = await request(suffix, { yaml })
    if (id === requestId && yaml === editor.getDocumentValue() && result.data.admissionValidated) {
      validated.value = yaml
      color.value = 'success'; message.value = 'Admission validation passed. Runtime behavior remains unverified.'
    }
  } catch (cause) {
    if (id === requestId) {
      failure(cause)
    }
  } finally {
    if (id === requestId) {
      busy.value = false
    }
  }
}
async function persist () {
  const yaml = editor.getDocumentValue()
  if (locked.value || busy.value || !validated.value || validated.value !== yaml) {
    return
  }
  const id = ++requestId
  const target = localTarget.value
  const name = overview.value.metadata.name
  busy.value = true
  try {
    const confirmed = await confirmDialog.value.waitForConfirmation({ captionText: (editing.value ? 'Save ' : 'Create ') + kind.value + '?', confirmValue: name, confirmButtonText: editing.value ? 'Save' : 'Create', messageHtml: escape(localTarget.value.title + ' · ' + namespace.value + '/' + name) + '<br/>API acceptance is separate from provider reconciliation.' })
    if (!confirmed || id !== requestId || yaml !== editor.getDocumentValue() || validated.value !== yaml || !allowed.value || target !== localTarget.value) {
      return
    }
    submitting.value = true
    const result = await request(editing.value ? encodeURIComponent(name) + '/save' : 'create', { yaml })
    if (!result.data.accepted || result.data.resource?.metadata?.name !== name) {
      throw new Error('Mutation response identity is uncertain')
    }
    saved = true
    await localApi.getTarget()
    submitting.value = false
    await router.push({ name: kind.value + 'Item', params: { namespace: namespace.value, name } })
  } catch (cause) {
    failure(cause)
  } finally {
    submitting.value = busy.value = false; validated.value = undefined
  }
}
async function leave () {
  if (submitting.value) {
    return false
  }
  if (saved || discarding || editor.clean.value) {
    return true
  }
  return confirmDialog.value.waitForConfirmation({ captionText: 'Discard unsaved changes?', confirmButtonText: 'Discard', messageHtml: 'Leave this unpersisted document?' })
}
async function cancel () {
  if (await leave()) {
    discarding = true
    try {
      await router.push({ name: kind.value + 'List', params: { namespace: namespace.value } })
    } finally {
      discarding = false
    }
  }
}
onBeforeRouteLeave(leave)
onBeforeRouteUpdate(leave)
watch(() => [namespace.value, route.params.name, kind.value], reload, { immediate: true })
onBeforeUnmount(() => {
  requestId++
})
</script>
