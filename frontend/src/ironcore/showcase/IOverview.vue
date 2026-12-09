<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
Derived from views/GHome.vue; retained container/card composition.
-->
<template>
  <v-container fluid>
    <v-card class="mt-2 mb-4">
      <g-toolbar
        title="Overview"
        prepend-icon="mdi-view-dashboard-outline"
      />
      <g-list>
        <g-list-item>
          <g-list-item-content label="Environment">
            {{ isLocal ? localTarget.title : 'Fixture showcase' }}
          </g-list-item-content>
        </g-list-item>
        <v-divider inset />
        <g-list-item>
          <g-list-item-content label="Namespace">
            {{ route.params.namespace ?? 'Not applicable' }}
          </g-list-item-content>
        </g-list-item>
      </g-list>
    </v-card>
    <v-row>
      <v-col
        v-for="category in categories"
        :key="category.title"
        cols="12"
        md="4"
      >
        <v-card>
          <g-toolbar
            :title="category.title"
            :prepend-icon="category.icon"
          />
          <g-list>
            <g-list-item
              v-for="resource in category.resources"
              :key="resource.route"
            >
              <g-list-item-content
                :label="resource.title"
                :description="resource.scope"
              >
                <router-link :to="{ name: resource.route, params: resource.namespaced ? { namespace: route.params.namespace } : {} }">
                  View {{ resource.title }}
                </router-link>
                <div
                  v-if="resource.count"
                  :data-test="resource.count + '-count'"
                  aria-live="polite"
                >
                  {{ counts[resource.count] }}
                </div>
              </g-list-item-content>
            </g-list-item>
          </g-list>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>
<script setup>
import {
  computed,
  shallowRef,
  watch,
  onScopeDispose,
} from 'vue'
import { useRoute } from 'vue-router'

import GToolbar from '@/components/GToolbar.vue'
import GList from '@/components/GList.vue'
import GListItem from '@/components/GListItem.vue'
import GListItemContent from '@/components/GListItemContent.vue'

import { isLocal } from './mode'
import { localTarget } from './target'
import { localApi } from './localApi'

const route = useRoute()
const counts = shallowRef({ machines: 'Not loaded', volumes: 'Not loaded' })
const categories = computed(() => [{
  title: 'Compute',
  icon: 'mdi-server',
  resources: [
    { title: 'Machines', route: 'MachineList', namespaced: true, count: 'machines', scope: localTarget.value.zone ? `Authorized Machines in this namespace (${localTarget.value.zone})` : 'Authorized Machines in this namespace' },
    { title: 'MachineClasses', route: 'MachineClassList', scope: localTarget.value.zone ? 'Classes referenced by visible Machines' : 'Cluster-scoped classes' },
    { title: 'MachinePools', route: 'MachinePoolList', scope: localTarget.value.zone ? 'Pools referenced by visible Machines' : 'Cluster-scoped pools' },
  ],
}, {
  title: 'Networking',
  icon: 'mdi-lan',
  resources: [
    { title: 'NetworkInterfaces', route: 'NetworkInterfaceList', namespaced: true },
    { title: 'Networks', route: 'NetworkList', namespaced: true },
  ],
}, {
  title: 'Storage',
  icon: 'mdi-harddisk',
  resources: [
    { title: 'Volumes', route: 'VolumeList', namespaced: true, count: 'volumes', scope: 'Referenced by visible Machines in this namespace; not a complete storage inventory' },
    { title: 'VolumeClasses', route: 'VolumeClassList', scope: localTarget.value.zone ? 'Classes referenced by visible Volumes' : 'Cluster-scoped classes' },
    { title: 'VolumePools', route: 'VolumePoolList', scope: localTarget.value.zone ? 'Pools referenced by visible Volumes' : 'Cluster-scoped pools' },
  ],
}])
let requestId = 0
watch([() => route.params.namespace, localTarget], async ([namespace]) => {
  const id = ++requestId
  counts.value = { machines: 'Not loaded', volumes: 'Not loaded' }
  if (!isLocal || !namespace) {
    return
  }
  counts.value = { machines: 'Loading…', volumes: 'Loading…' }
  // Two existing scoped reads, once per namespace/target. No aggregation or polling.
  await Promise.allSettled([
    ['machines', 'MachineList', () => localApi.listMachines(namespace)],
    ['volumes', 'VolumeList', () => localApi.listVolumes(namespace)],
  ].map(async ([key, kind, read]) => {
    let value = 'Unavailable'
    try {
      const { data } = await read()
      if (data.kind === kind && Array.isArray(data.items) && !data.metadata?.continue) {
        value = String(data.items.length)
      }
    } catch {
      // A failed read never becomes a zero count.
    }
    if (id === requestId) {
      counts.value = { ...counts.value, [key]: value }
    }
  }))
}, { immediate: true, flush: 'sync' })
onScopeDispose(() => requestId++)
</script>
