<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <!-- GShootDetailsCard list composition, with attachment diagnostics disclosed. -->
  <v-card class="mb-4">
    <g-toolbar :title="title" />
    <g-list>
      <g-list-item v-if="!attachments.length">
        <g-list-item-content>No {{ resourceKind }} attachments reported</g-list-item-content>
      </g-list-item>
      <g-list-item v-if="lookupError">
        <g-list-item-content>{{ resourceKind }} lookup: {{ lookupError.message }}</g-list-item-content>
      </g-list-item>
      <template
        v-for="(attachment, index) in attachments"
        :key="attachment.name"
      >
        <v-divider
          v-if="index"
          inset
        />
        <g-list-item>
          <template #prepend>
            <v-icon
              color="primary"
              :icon="title === 'Networking' ? 'mdi-lan' : 'mdi-harddisk'"
            />
          </template>
          <g-list-item-content
            :label="referenceLabel(attachment)"
          >
            <div class="text-break">
              <router-link
                v-if="attachment.resource && attachment.reference && !attachment.identityConflict"
                :to="{ name: title === 'Networking' ? 'NetworkInterfaceItem' : 'VolumeItem', params: { namespace, name: attachment.resource.metadata.name }, query: $route?.query }"
              >
                {{ namespace }}/{{ attachment.reference }}
              </router-link>
              <template v-else>
                {{ attachment.reference ? namespace + '/' + attachment.reference : attachment.source === 'Reference' ? 'Not reported' : attachment.source }}
              </template>
            </div>
            <template v-if="attachment.desiredRef && attachment.observedRef && attachment.desiredRef !== attachment.observedRef">
              <div class="text-body-medium text-break">
                Desired {{ resourceKind }}:
                {{ namespace }}/{{ attachment.desiredRef }}
              </div>
            </template>
            <template #description>
              Machine slot: {{ attachment.name ?? 'Not reported' }}<template v-if="attachment.device">
                · Device: {{ attachment.device }}
              </template>
            </template>
          </g-list-item-content>
        </g-list-item>
        <g-list-item>
          <g-list-item-content>
            Attachment state: {{ attachment.state || 'Not reported' }}
          </g-list-item-content>
        </g-list-item>
        <g-list-item v-if="attachment.identityConflict">
          <g-list-item-content>{{ resourceKind }} claim does not match this Machine name and UID</g-list-item-content>
        </g-list-item>
        <g-list-item v-if="title === 'Networking' && attachment.resource">
          <g-list-item-content label="IP addresses">
            <div class="text-break">
              {{ attachment.ips.length ? attachment.ips.join(', ') : 'Not reported' }}
            </div>
          </g-list-item-content>
        </g-list-item>
        <g-list-item v-if="attachment.network">
          <g-list-item-content>
            <div class="text-break">
              Network:
              <router-link
                v-if="attachment.resource && attachment.networkResource"
                :to="{ name: 'NetworkItem', params: { namespace, name: attachment.networkResource.metadata.name }, query: $route?.query }"
              >
                {{ attachment.network }}
              </router-link>
              <span v-else>{{ attachment.network }}</span>
            </div>
          </g-list-item-content>
        </g-list-item>
        <g-list-item v-if="attachment.capacity != null">
          <g-list-item-content>Capacity: {{ attachment.capacity }}</g-list-item-content>
        </g-list-item>
        <g-list-item v-if="attachment.resource">
          <g-list-item-content>{{ resourceKind }} state: {{ attachment.resourceState || 'Not reported' }}</g-list-item-content>
        </g-list-item>
        <g-list-item v-else-if="attachment.reference && !attachment.identityConflict && !lookupError">
          <g-list-item-content>
            {{ isLocal ? resourceKind + (lookupComplete ? ' not found' : ' lookup deferred') : resourceKind + ' not present in fixtures' }}
          </g-list-item-content>
        </g-list-item>
        <g-list-item v-if="secondaryFields(attachment).length || attachment.transition">
          <v-expansion-panels focusable>
            <v-expansion-panel
              title="Attachment details"
              data-test="attachment-details"
            >
              <v-expansion-panel-text>
                <g-list>
                  <g-list-item
                    v-for="field in secondaryFields(attachment)"
                    :key="field.label"
                  >
                    <g-list-item-content>
                      <div class="text-break">
                        {{ field.label }}: {{ field.value }}
                      </div>
                    </g-list-item-content>
                  </g-list-item>
                  <g-list-item v-if="attachment.transition">
                    <g-list-item-content label="Attachment last transition">
                      <g-time-string
                        :date-time="attachment.transition"
                        mode="past"
                      />
                    </g-list-item-content>
                  </g-list-item>
                </g-list>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
        </g-list-item>
      </template>
    </g-list>
  </v-card>
</template>
<script setup>
import { computed } from 'vue'

import GToolbar from '@/components/GToolbar.vue'
import GList from '@/components/GList.vue'
import GListItem from '@/components/GListItem.vue'
import GListItemContent from '@/components/GListItemContent.vue'
import GTimeString from '@/components/GTimeString.vue'

import { isLocal } from './mode'
const props = defineProps({ title: { type: String, required: true }, namespace: String, attachments: { type: Array, required: true }, lookupError: Object, networkError: Object, lookupComplete: Boolean, networksComplete: Boolean })
const resourceKind = computed(() => props.title === 'Networking' ? 'NetworkInterface' : 'Volume')
function referenceLabel (attachment) {
  if (attachment.reference && (!attachment.observedRef || !attachment.desiredRef || attachment.observedRef !== attachment.desiredRef)) {
    return (attachment.observedRef ? 'Observed ' : 'Desired ') + resourceKind.value
  }
  return resourceKind.value
}
function secondaryFields (attachment) {
  return [
    ...(attachment.source !== 'Reference' ? [{ label: 'Source', value: attachment.source }] : []),
    ...(attachment.networkResource ? [{ label: 'Network state', value: attachment.networkResource.status?.state || 'Not reported' }] : []),
    ...(attachment.network && !attachment.networkResource && props.networksComplete ? [{ label: 'Network lookup', value: props.networkError?.message ?? 'Not found' }] : []),
    ...(attachment.requestedIPs.length ? [{ label: 'Requested IP addresses', value: attachment.requestedIPs.join(', ') }] : []),
    ...(attachment.volumeClass ? [{ label: 'VolumeClass', value: attachment.volumeClass }] : []),
    ...(attachment.volumePool ? [{ label: 'VolumePool', value: attachment.volumePool }] : []),
    ...(attachment.requestedCapacity != null && attachment.requestedCapacity !== attachment.capacity ? [{ label: 'Requested capacity', value: attachment.requestedCapacity }] : []),
    ...(attachment.image ? [{ label: 'Image', value: attachment.image }] : []),
    ...(attachment.size ? [{ label: 'Size limit', value: attachment.size }] : []),
  ]
}
</script>
