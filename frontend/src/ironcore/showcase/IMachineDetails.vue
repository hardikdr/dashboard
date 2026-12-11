<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <!-- GShootDetails container, columns and card composition. -->
  <v-container
    fluid
    class="pa-6"
    data-test="machine-details"
  >
    <v-row class="d-flex">
      <v-col
        cols="12"
        md="6"
      >
        <v-card class="mb-4">
          <g-toolbar title="Details" />
          <g-list>
            <template
              v-for="(field, index) in fields"
              :key="field.label"
            >
              <v-divider
                v-if="index"
                inset
              />
              <g-list-item>
                <template #prepend>
                  <v-icon
                    color="primary"
                    :icon="field.icon"
                  />
                </template>
                <g-list-item-content
                  :label="field.label"
                  :description="field.description"
                >
                  <g-time-string
                    v-if="field.date"
                    :date-time="field.date"
                    mode="past"
                  />
                  <router-link
                    v-else-if="field.to && field.value"
                    :to="field.to"
                  >
                    {{ field.value }}
                  </router-link>
                  <div
                    v-else
                    class="text-break"
                  >
                    {{ field.value ?? '—' }}
                  </div>
                </g-list-item-content>
                <template
                  v-if="field.copy && field.value"
                  #append
                >
                  <g-copy-btn :clipboard-text="String(field.value)" />
                </template>
              </g-list-item>
            </template>
          </g-list>
        </v-card>
        <!-- Existing Gardener expansion-panel pattern; technical details are opt-in. -->
        <v-expansion-panels
          class="mb-4"
          focusable
        >
          <v-expansion-panel
            title="Advanced Kubernetes details"
            data-test="advanced-machine-details"
          >
            <v-expansion-panel-text>
              <g-list>
                <g-list-item
                  v-for="field in metadataFields"
                  :key="field.label"
                >
                  <g-list-item-content :label="field.label">
                    <div
                      v-for="value in field.values"
                      :key="value"
                      class="text-break"
                    >
                      {{ value }}
                    </div>
                    <span v-if="!field.values.length">Not reported</span>
                  </g-list-item-content>
                </g-list-item>
              </g-list>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-col>
      <v-col
        cols="12"
        md="6"
      >
        <v-card class="mb-4">
          <g-toolbar title="Status" />
          <g-list>
            <g-list-item>
              <template #prepend>
                <v-icon
                  :icon="state.icon"
                  :color="state.color"
                />
              </template>
              <g-list-item-content label="Observed state">
                {{ state.text }}
              </g-list-item-content>
            </g-list-item>
            <v-divider inset />
            <g-list-item>
              <g-list-item-content label="Desired power">
                {{ machine.spec?.power ?? 'Not reported' }}
              </g-list-item-content>
            </g-list-item>
            <v-divider inset />
            <g-list-item>
              <g-list-item-content label="Conditions">
                <span v-if="!machine.status?.conditions?.length">No conditions reported</span>
                <!-- Gardener status-chip composition; keep the literal API values. -->
                <div class="d-flex flex-wrap">
                  <g-detail-tooltip
                    v-for="(condition, index) in machine.status?.conditions"
                    :key="index"
                    :title="condition.type || 'Unspecified condition'"
                    :disabled="!condition.reason && !condition.message && !condition.lastTransitionTime"
                  >
                    <template #activator="{ props: activatorProps }">
                      <v-chip
                        v-bind="activatorProps"
                        size="small"
                        variant="tonal"
                        class="ma-1"
                        tabindex="0"
                      >
                        {{ condition.type || 'Unspecified condition' }}: {{ condition.status || 'Not reported' }}
                      </v-chip>
                    </template>
                    <div
                      v-if="condition.reason"
                      class="text-break"
                    >
                      {{ condition.reason }}
                    </div>
                    <div
                      v-if="condition.message && condition.message !== condition.reason"
                      class="text-break"
                    >
                      {{ condition.message }}
                    </div>
                    <div v-if="condition.lastTransitionTime">
                      Last transition:
                      <g-time-string
                        :date-time="condition.lastTransitionTime"
                        mode="past"
                      />
                    </div>
                  </g-detail-tooltip>
                </div>
              </g-list-item-content>
            </g-list-item>
          </g-list>
        </v-card>
        <i-machine-references
          title="Networking"
          :namespace="namespace"
          :attachments="networkInterfaces"
          :lookup-error="relatedResources.errors?.networkInterfaces"
          :network-error="relatedResources.errors?.networks"
          :lookup-complete="!!relatedResources.networkInterfaces"
          :networks-complete="!!relatedResources.networks"
        />
        <i-machine-references
          title="Storage"
          :namespace="namespace"
          :attachments="volumes"
          :lookup-error="relatedResources.errors?.volumes"
          :lookup-complete="!!relatedResources.volumes"
        />
      </v-col>
    </v-row>
  </v-container>
</template>
<script setup>
import {
  computed,
  toRef,
} from 'vue'

import GToolbar from '@/components/GToolbar.vue'
import GList from '@/components/GList.vue'
import GListItem from '@/components/GListItem.vue'
import GListItemContent from '@/components/GListItemContent.vue'
import GCopyBtn from '@/components/GCopyBtn.vue'
import GTimeString from '@/components/GTimeString.vue'
import GDetailTooltip from '@/components/GDetailTooltip.vue'

import { useObjectMetadata } from '@/composables/useObjectMetadata'

import IMachineReferences from './IMachineReferences.vue'
import {
  machineAttachments,
  machineComputeResources,
  machineClassSummary,
} from './machineDetails'
import { observedState } from './machines'
import { isLocal } from './mode'
import { localTarget } from './target'

const props = defineProps({ machine: { type: Object, required: true }, relatedResources: { type: Object, default: () => ({}) } })
const { name, namespace, metadata, labels, annotations, generation } = useObjectMetadata(toRef(props, 'machine'))
const state = computed(() => observedState(props.machine.status?.state))
const networkInterfaces = computed(() => machineAttachments(props.machine, 'networkInterfaces', 'networkInterfaceRef', props.relatedResources.networkInterfaces, props.relatedResources))
const volumes = computed(() => machineAttachments(props.machine, 'volumes', 'volumeRef', props.relatedResources.volumes))
const compute = computed(() => machineComputeResources(props.machine, props.relatedResources))
function lookupMessage (key) {
  // Fixed internal categories only.
  // eslint-disable-next-line security/detect-object-injection
  return props.relatedResources.errors?.[key]?.message ?? 'Not found'
}
const computeFields = computed(() => {
  const rows = [{
    label: 'MachineClass',
    to: compute.value.machineClass ? { name: 'MachineClassItem', params: { name: props.machine.spec?.machineClassRef?.name } } : undefined,
    value: props.machine.spec?.machineClassRef?.name,
    description: compute.value.machineClass ? machineClassSummary(compute.value.machineClass.capabilities) : undefined,
    icon: 'mdi-server',
  }]
  if (!compute.value.machineClass && props.relatedResources.machineClasses && props.machine.spec?.machineClassRef?.name) {
    rows.push({ label: 'MachineClass lookup', value: lookupMessage('machineClasses'), icon: 'mdi-server' })
  }
  rows.push({ label: 'MachinePool', to: compute.value.machinePool ? { name: 'MachinePoolItem', params: { name: props.machine.spec?.machinePoolRef?.name } } : undefined, value: props.machine.spec?.machinePoolRef?.name, icon: 'mdi-server-network' })
  if (!compute.value.machinePool && props.relatedResources.machinePools && props.machine.spec?.machinePoolRef?.name) {
    rows.push({ label: 'MachinePool lookup', value: lookupMessage('machinePools'), icon: 'mdi-server-network' })
  }
  return rows
})
const fields = computed(() => [
  ...(isLocal && localTarget.value.id === 'dev'
    ? [
        { label: 'Environment / API target', value: 'Dev', icon: 'mdi-server-network' },
        { label: 'Zone', value: localTarget.value.zone, icon: 'mdi-map-marker-outline' },
      ]
    : []),
  { label: 'Name', value: name.value, icon: 'mdi-information-outline', copy: true },
  { label: 'Namespace', value: namespace.value, icon: 'mdi-folder-outline', copy: true },
  ...computeFields.value,
  ...(props.machine.spec?.image ? [{ label: 'Image', value: props.machine.spec.image, icon: 'mdi-disc' }] : []),
  { label: 'Created at', date: metadata.value.creationTimestamp, icon: 'mdi-clock-outline' },
])
const metadataFields = computed(() => [
  ...(isLocal && localTarget.value.context ? [{ label: 'Kubeconfig context', values: [localTarget.value.context] }] : []),
  { label: 'Generation', values: generation.value != null ? [generation.value] : [] },
  { label: 'Observed generation', values: props.machine.status?.observedGeneration != null ? [props.machine.status.observedGeneration] : [] },
  { label: 'UID', values: metadata.value.uid ? [metadata.value.uid] : [] },
  { label: 'Resource version', values: metadata.value.resourceVersion ? [metadata.value.resourceVersion] : [] },
  { label: 'Labels', values: Object.entries(labels.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Annotations', values: Object.entries(annotations.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Owner references', values: (metadata.value.ownerReferences ?? []).map(owner => [owner.apiVersion, owner.kind, owner.name, owner.uid].join(' · ')) },
  { label: 'Finalizers', values: metadata.value.finalizers ?? [] },
])
</script>
