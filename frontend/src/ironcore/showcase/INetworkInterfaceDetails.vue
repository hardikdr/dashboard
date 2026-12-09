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
    data-test="network-interface-details"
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
                    v-else-if="field.to"
                    :to="field.to"
                    class="text-break"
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
            data-test="advanced-network-interface-details"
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
import { useRoute } from 'vue-router'

import GToolbar from '@/components/GToolbar.vue'
import GList from '@/components/GList.vue'
import GListItem from '@/components/GListItem.vue'
import GListItemContent from '@/components/GListItemContent.vue'
import GCopyBtn from '@/components/GCopyBtn.vue'
import GTimeString from '@/components/GTimeString.vue'

import { useObjectMetadata } from '@/composables/useObjectMetadata'

const route = useRoute()
const props = defineProps({ networkInterface: { type: Object, required: true } })
const { name, namespace, metadata, labels, annotations, generation } = useObjectMetadata(toRef(props, 'networkInterface'))
const listText = values => values?.length ? values.join(', ') : 'Not reported'
const sourceText = sources => listText(sources?.map(source => source.value ?? (source.ephemeral ? 'Ephemeral allocation' : 'Not reported')))
const fields = computed(() => [
  { label: 'Name', value: name.value, icon: 'mdi-information-outline', copy: true },
  { label: 'Namespace', value: namespace.value, icon: 'mdi-folder-outline', copy: true },
  { label: 'Reported state', value: props.networkInterface.status?.state ?? 'Not reported', icon: 'mdi-information-outline' },
  { label: 'Network', value: props.networkInterface.spec?.networkRef?.name ? namespace.value + '/' + props.networkInterface.spec.networkRef.name : undefined, icon: 'mdi-lan', to: props.networkInterface.spec?.networkRef?.name ? { name: 'NetworkItem', params: { namespace: namespace.value, name: props.networkInterface.spec.networkRef.name }, query: route?.query } : undefined },
  { label: 'Created at', date: metadata.value.creationTimestamp, icon: 'mdi-clock-outline' },
])
const cards = computed(() => {
  const { spec = {}, status = {} } = props.networkInterface
  return [
    { title: 'Assigned addresses',
      fields: [
        { label: 'IP addresses', value: listText(status.ips) },
        ...(status.prefixes?.length ? [{ label: 'Routed prefixes', value: listText(status.prefixes) }] : []),
        ...(status.virtualIP ? [{ label: 'Virtual IP', value: status.virtualIP }] : []),
        ...(status.lastStateTransitionTime ? [{ label: 'Last state transition', date: status.lastStateTransitionTime }] : []),
      ] },
    { title: 'Configuration',
      fields: [
        { label: 'IP families', value: listText(spec.ipFamilies) },
        { label: 'Requested IP addresses', value: sourceText(spec.ips) },
        ...(spec.prefixes?.length ? [{ label: 'Requested prefixes', value: sourceText(spec.prefixes) }] : []),
        ...(spec.virtualIP ? [{ label: 'Virtual IP source', value: spec.virtualIP.virtualIPRef?.name ?? (spec.virtualIP.ephemeral ? 'Ephemeral allocation' : 'Not reported') }] : []),
      ] },
  ]
})
const metadataFields = computed(() => [
  { label: 'Provider ID', values: props.networkInterface.spec?.providerID ? [props.networkInterface.spec.providerID] : [] },
  { label: 'Provider attributes', values: Object.entries(props.networkInterface.spec?.attributes ?? {}).map(([key, value]) => key + ': ' + value) },
  { label: 'Machine claim', values: props.networkInterface.spec?.machineRef ? [props.networkInterface.spec.machineRef.name, props.networkInterface.spec.machineRef.uid].filter(Boolean) : [] },
  { label: 'Generation', values: generation.value != null ? [generation.value] : [] },
  { label: 'UID', values: metadata.value.uid ? [metadata.value.uid] : [] },
  { label: 'Resource version', values: metadata.value.resourceVersion ? [metadata.value.resourceVersion] : [] },
  { label: 'Labels', values: Object.entries(labels.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Annotations', values: Object.entries(annotations.value).map(([key, value]) => key + ': ' + value) },
  { label: 'Owner references', values: (metadata.value.ownerReferences ?? []).map(owner => [owner.apiVersion, owner.kind, owner.name, owner.uid].join(' · ')) },
  { label: 'Finalizers', values: metadata.value.finalizers ?? [] },
])
</script>
