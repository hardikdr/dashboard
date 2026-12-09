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
    data-test="network-details"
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
            data-test="advanced-network-details"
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

const props = defineProps({ network: { type: Object, required: true } })
const { name, namespace, metadata, labels, annotations, generation } = useObjectMetadata(toRef(props, 'network'))
const listText = values => values?.length ? values.join(', ') : 'Not reported'
const referenceText = reference => reference?.name ? (reference.namespace || namespace.value) + '/' + reference.name : 'Not reported'
const fields = computed(() => [
  { label: 'Name', value: name.value, icon: 'mdi-information-outline', copy: true },
  { label: 'Namespace', value: namespace.value, icon: 'mdi-folder-outline', copy: true },
  { label: 'Reported state', value: props.network.status?.state ?? 'Not reported', icon: 'mdi-information-outline' },
  { label: 'Created at', date: metadata.value.creationTimestamp, icon: 'mdi-clock-outline' },
])
const cards = computed(() => {
  const { spec = {}, status = {} } = props.network
  // Join only by API-reported peering name; preserve status-only observations.
  const names = [...new Set([...(spec.peerings ?? []), ...(status.peerings ?? [])].map(peering => peering.name))]
  const peerings = names.map(name => {
    const desired = spec.peerings?.find(peering => peering.name === name)
    const observed = status.peerings?.find(peering => peering.name === name)
    return { title: 'Peering · ' + name,
      fields: [
        { label: 'Referenced Network', value: referenceText(desired?.networkRef) },
        { label: 'Reported peering state', value: observed?.state },
        { label: 'Requested exposed prefixes', value: listText(desired?.prefixes?.map(prefix => prefix.prefix ?? (prefix.prefixRef?.name ? 'Prefix reference: ' + namespace.value + '/' + prefix.prefixRef.name : prefix.name))) },
        { label: 'Reported exposed prefixes', value: listText(observed?.prefixes?.map(prefix => prefix.prefix ?? prefix.name)) },
      ] }
  })
  return [
    ...peerings,
    ...(!names.length ? [{ title: 'Peerings', fields: [{ label: 'Outgoing peerings', value: 'Not reported' }] }] : []),
    ...(spec.incomingPeerings?.length ? [{ title: 'Incoming peering claims', fields: [{ label: 'Referenced Networks', value: listText(spec.incomingPeerings.map(referenceText)) }] }] : []),
  ]
})
const metadataFields = computed(() => [
  { label: 'Provider ID', values: props.network.spec?.providerID ? [props.network.spec.providerID] : [] },
  { label: 'Incoming peering claim UIDs', values: (props.network.spec?.incomingPeerings ?? []).filter(reference => reference.uid).map(reference => referenceText(reference) + ': ' + reference.uid) },
  { label: 'Generation', values: generation.value != null ? [generation.value] : [] },
  { label: 'UID', values: metadata.value.uid ? [metadata.value.uid] : [] },
  { label: 'Resource version', values: metadata.value.resourceVersion ? [metadata.value.resourceVersion] : [] },
  { label: 'Labels', values: Object.entries(labels.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Annotations', values: Object.entries(annotations.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Owner references', values: (metadata.value.ownerReferences ?? []).map(owner => [owner.apiVersion, owner.kind, owner.name, owner.uid].join(' · ')) },
  { label: 'Finalizers', values: metadata.value.finalizers ?? [] },
])
</script>
