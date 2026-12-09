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
    data-test="volume-details"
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
            data-test="advanced-volume-details"
          >
            <v-expansion-panel-text>
              <g-list>
                <g-list-item
                  v-for="field in metadataFields"
                  :key="field.label"
                >
                  <g-list-item-content
                    :label="field.label"
                    :description="field.description"
                  >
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
                <g-list-item-content
                  :label="field.label"
                  :description="field.description"
                >
                  <g-time-string
                    v-if="field.date"
                    :date-time="field.date"
                    mode="past"
                  />
                  <i-volume-pool-reference
                    v-else-if="field.label === 'VolumePool' && field.value"
                    :name="field.value"
                  />
                  <i-volume-class-reference
                    v-else-if="field.label === 'VolumeClass' && field.value"
                    :name="field.value"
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

import { formatStorageQuantity } from './storageQuantity'
import IVolumePoolReference from './IVolumePoolReference.vue'
import IVolumeClassReference from './IVolumeClassReference.vue'

const props = defineProps({ volume: { type: Object, required: true } })
const { name, namespace, metadata, labels, annotations, generation } = useObjectMetadata(toRef(props, 'volume'))
const entries = values => Object.entries(values ?? {}).map(([key, value]) => key + ': ' + value)
const fields = computed(() => [
  { label: 'Name', value: name.value, icon: 'mdi-information-outline', copy: true },
  { label: 'Namespace', value: namespace.value, icon: 'mdi-folder-outline', copy: true },
  { label: 'Reported state', value: props.volume.status?.state ?? 'Not reported', icon: 'mdi-information-outline' },
  { label: 'Created at', date: metadata.value.creationTimestamp, icon: 'mdi-clock-outline' },
])
const resourceFields = (label, resources) => {
  const values = Object.entries(resources ?? {})
  return values.length ? values.map(([key, value]) => ({ label: label + ' · ' + key, value: formatStorageQuantity(key, value), description: key === 'storage' ? 'API quantity: ' + value : undefined })) : [{ label, value: 'Not reported' }]
}
const cards = computed(() => {
  const { spec = {}, status = {} } = props.volume
  const configuration = [
    { label: 'Unclaimable', value: spec.unclaimable == null ? undefined : String(spec.unclaimable) },
    { label: 'OS image', value: spec.dataSource?.osImage?.image },
    { label: 'OS architecture', value: spec.dataSource?.osImage?.architecture },
    { label: 'Source VolumeSnapshot', value: spec.dataSource?.volumeSnapshotRef?.name ? namespace.value + '/' + spec.dataSource.volumeSnapshotRef.name : undefined },
    { label: 'Encryption Secret reference', value: spec.encryption?.secretRef?.name ? namespace.value + '/' + spec.encryption.secretRef.name : undefined },
  ].filter(field => field.value != null)
  return [
    { title: 'Resources',
      fields: [
        ...resourceFields('Requested', spec.resources),
        ...resourceFields('Reported effective', status.resources),
      ] },
    { title: 'References',
      fields: [
        { label: 'VolumeClass', value: spec.volumeClassRef?.name },
        { label: 'VolumePool', value: spec.volumePoolRef?.name },
        { label: 'Claim reference', value: spec.claimRef?.name ? namespace.value + '/' + spec.claimRef.name : undefined },
      ] },
    ...(configuration.length ? [{ title: 'Configuration', fields: configuration }] : []),
    ...(status.conditions?.length
      ? status.conditions.map((condition, index) => ({
        title: 'Condition · ' + (condition.type ?? index + 1),
        fields: [
          { label: 'Status', value: condition.status },
          { label: 'Reason', value: condition.reason },
          { label: 'Message', value: condition.message },
          { label: 'Last transition', date: condition.lastTransitionTime },
        ],
      }))
      : [{ title: 'Conditions', fields: [{ label: 'Reported conditions', value: 'Not reported' }] }]),
  ]
})
const metadataFields = computed(() => [
  { label: 'Provider Volume ID', values: props.volume.status?.volumeID ? [props.volume.status.volumeID] : [] },
  { label: 'State last transition', values: props.volume.status?.lastStateTransitionTime ? [props.volume.status.lastStateTransitionTime] : [] },
  { label: 'Access driver', values: props.volume.status?.access?.driver ? [props.volume.status.access.driver] : [] },
  { label: 'Access handle', values: props.volume.status?.access?.handle ? [props.volume.status.access.handle] : [] },
  { label: 'Access Secret reference', values: props.volume.status?.access?.secretRef?.name ? [namespace.value + '/' + props.volume.status.access.secretRef.name] : [] },
  { label: 'Access attributes', values: entries(props.volume.status?.access?.volumeAttributes) },
  { label: 'VolumePool selector', values: entries(props.volume.spec?.volumePoolSelector) },
  { label: 'Tolerations', values: (props.volume.spec?.tolerations ?? []).map(value => JSON.stringify(value)) },
  { label: 'Claim UID', values: props.volume.spec?.claimRef?.uid ? [props.volume.spec.claimRef.uid] : [] },
  { label: 'Condition observed generations', values: (props.volume.status?.conditions ?? []).filter(condition => condition.observedGeneration != null).map(condition => condition.type + ': ' + condition.observedGeneration) },
  { label: 'Generation', values: generation.value != null ? [generation.value] : [] },
  { label: 'UID', values: metadata.value.uid ? [metadata.value.uid] : [] },
  { label: 'Resource version', values: metadata.value.resourceVersion ? [metadata.value.resourceVersion] : [] },
  { label: 'Labels', values: entries(labels.value) },
  { label: 'Annotations', values: entries(annotations.value) },
  { label: 'Owner references', values: (metadata.value.ownerReferences ?? []).map(owner => [owner.apiVersion, owner.kind, owner.name, owner.uid].join(' · ')) },
  { label: 'Finalizers', values: metadata.value.finalizers ?? [] },
])
</script>
