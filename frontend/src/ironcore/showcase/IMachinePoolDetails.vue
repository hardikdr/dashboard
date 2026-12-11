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
    data-test="machinePool-details"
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
            data-test="advanced-machinePool-details"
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
        <v-card
          class="mb-4"
          data-test="pool-available-classes"
        >
          <g-toolbar title="Available MachineClasses" />
          <g-list>
            <g-list-item>
              <g-list-item-content
                label="Reported by this MachinePool"
                description="Pool-reported availability can differ from classes used by visible Machines. Links are available for classes you can view."
              >
                <div
                  v-for="(reference, index) in machinePool.status?.availableMachineClasses ?? []"
                  :key="index"
                  class="text-break"
                >
                  <router-link
                    v-if="reference.name && navigableClasses.includes(reference.name)"
                    :to="{ name: 'MachineClassItem', params: { name: reference.name } }"
                  >
                    {{ reference.name }}
                  </router-link>
                  <span v-else>{{ reference.name ?? 'Not reported' }}</span>
                </div>
                <span v-if="!machinePool.status?.availableMachineClasses?.length">Not reported</span>
                <div v-if="classLookupFailed">
                  MachineClass navigation is unavailable.
                </div>
              </g-list-item-content>
            </g-list-item>
          </g-list>
        </v-card>
        <v-card
          v-for="card in cards"
          :key="card.title"
          class="mb-4"
        >
          <g-toolbar :title="card.title" />
          <g-list>
            <template
              v-for="(field, index) in card.fields"
              :key="field.label"
            >
              <v-divider
                v-if="index"
                inset
              />
              <g-list-item>
                <g-list-item-content :label="field.label">
                  <g-time-string
                    v-if="field.date"
                    :date-time="field.date"
                    mode="past"
                  />
                  <div
                    v-else
                    class="text-break"
                  >
                    {{ field.value ?? 'Not reported' }}
                  </div>
                </g-list-item-content>
              </g-list-item>
            </template>
          </g-list>
        </v-card>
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

import { useObjectMetadata } from '@/composables/useObjectMetadata'

const props = defineProps({ machinePool: { type: Object, required: true }, navigableClasses: { type: Array, default: () => [] }, classLookupFailed: { type: Boolean, default: false } })
const { name, metadata, labels, annotations, generation } = useObjectMetadata(toRef(props, 'machinePool'))
const fields = computed(() => [
  { label: 'Name', value: name.value, icon: 'mdi-information-outline', copy: true },
  { label: 'Reported state', value: props.machinePool.status?.state ?? 'Not reported', icon: 'mdi-information-outline' },
  { label: 'Zone', value: labels.value['topology.ironcore.dev/zone'] ?? 'Not reported', icon: 'mdi-map-marker-outline' },
  { label: 'Region', value: labels.value['topology.ironcore.dev/region'] ?? 'Not reported', icon: 'mdi-earth' },
  { label: 'Scope', value: 'Cluster', icon: 'mdi-earth' },
  { label: 'Created at', date: metadata.value.creationTimestamp, icon: 'mdi-clock-outline' },
])
// ResourceList keys and quantities are displayed verbatim, without arithmetic.
const resourceFields = resources => Object.keys(resources ?? {}).length
  ? Object.entries(resources).map(([key, value]) => ({ label: key, value }))
  : [{ label: 'Resources', value: 'Not reported' }]
const cards = computed(() => [
  { title: 'Capacity', fields: resourceFields(props.machinePool.status?.capacity) },
  { title: 'Allocatable', fields: resourceFields(props.machinePool.status?.allocatable) },
  ...(props.machinePool.status?.conditions ?? []).map((condition, index) => ({
    title: 'Condition · ' + (condition.type ?? index),
    fields: [
      { label: 'Status', value: condition.status },
      { label: 'Reason', value: condition.reason },
      { label: 'Message', value: condition.message },
      { label: 'Last transition', date: condition.lastTransitionTime },
      { label: 'Last update', date: condition.lastUpdateTime },
    ],
  })),
  ...(!props.machinePool.status?.conditions?.length ? [{ title: 'Conditions', fields: [{ label: 'Conditions', value: 'Not reported' }] }] : []),
])
const metadataFields = computed(() => [
  { label: 'Provider ID', values: props.machinePool.spec?.providerID ? [props.machinePool.spec.providerID] : [] },
  { label: 'Taints', values: (props.machinePool.spec?.taints ?? []).map(taint => JSON.stringify(taint)) },
  { label: 'Addresses', values: (props.machinePool.status?.addresses ?? []).map(address => address.type + ': ' + address.address) },
  { label: 'Daemon endpoints', values: props.machinePool.status?.daemonEndpoints ? [JSON.stringify(props.machinePool.status.daemonEndpoints)] : [] },
  { label: 'Condition generations', values: (props.machinePool.status?.conditions ?? []).filter(condition => condition.observedGeneration != null).map(condition => condition.type + ': ' + condition.observedGeneration) },
  { label: 'Generation', values: generation.value != null ? [generation.value] : [] },
  { label: 'UID', values: metadata.value.uid ? [metadata.value.uid] : [] },
  { label: 'Resource version', values: metadata.value.resourceVersion ? [metadata.value.resourceVersion] : [] },
  { label: 'Labels', values: Object.entries(labels.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Annotations', values: Object.entries(annotations.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Owner references', values: (metadata.value.ownerReferences ?? []).map(owner => [owner.apiVersion, owner.kind, owner.name, owner.uid].join(' · ')) },
  { label: 'Finalizers', values: metadata.value.finalizers ?? [] },
])
</script>
