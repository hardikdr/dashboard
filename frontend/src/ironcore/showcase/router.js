// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { useAppStore } from '@/store/app'

import { namespaceContexts } from './config'
import { isLocal } from './mode'
import { localApi } from './localApi'

// Same route-meta tab contract as router/tabs.js and GMainToolbar.
export function machineItemTabs ({ params, query }) {
  return [
    { key: 'machineOverview', title: 'Overview', to: { name: 'MachineItem', params, query } },
    { key: 'machineYaml', title: 'YAML', to: { name: 'MachineItemYaml', params, query } },
  ]
}

const machineMeta = {
  namespaced: true,
  title: 'Machine',
  tabs: machineItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'Machines', to: { name: 'MachineList', params: { namespace: params.namespace } } },
    { title: params.name },
  ],
}

export function networkInterfaceItemTabs ({ params, query }) {
  return [
    { key: 'networkInterfaceOverview', title: 'Overview', to: { name: 'NetworkInterfaceItem', params, query } },
    { key: 'networkInterfaceYaml', title: 'YAML', to: { name: 'NetworkInterfaceItemYaml', params, query } },
  ]
}
const networkInterfaceMeta = {
  namespaced: true,
  title: 'NetworkInterface',
  tabs: networkInterfaceItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'NetworkInterfaces', to: { name: 'NetworkInterfaceList', params: { namespace: params.namespace } } },
    { title: params.name },
  ],
}

export function networkItemTabs ({ params, query }) {
  return [
    { key: 'networkOverview', title: 'Overview', to: { name: 'NetworkItem', params, query } },
    { key: 'networkYaml', title: 'YAML', to: { name: 'NetworkItemYaml', params, query } },
  ]
}
const networkMeta = {
  namespaced: true,
  title: 'Network',
  tabs: networkItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'Networks', to: { name: 'NetworkList', params: { namespace: params.namespace } } },
    { title: params.name },
  ],
}

export function volumeItemTabs ({ params, query }) {
  return [
    { key: 'volumeOverview', title: 'Overview', to: { name: 'VolumeItem', params, query } },
    { key: 'volumeYaml', title: 'YAML', to: { name: 'VolumeItemYaml', params, query } },
  ]
}
const volumeMeta = {
  namespaced: true,
  title: 'Volume',
  tabs: volumeItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'Volumes', to: { name: 'VolumeList', params: { namespace: params.namespace } } },
    { title: params.name },
  ],
}

export function machineClassItemTabs ({ params, query }) {
  return [
    { key: 'machineClassOverview', title: 'Overview', to: { name: 'MachineClassItem', params, query } },
    { key: 'machineClassYaml', title: 'YAML', to: { name: 'MachineClassItemYaml', params, query } },
  ]
}
const machineClassMeta = {
  namespaced: false,
  title: 'MachineClass',
  tabs: machineClassItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'MachineClasses', to: { name: 'MachineClassList' } },
    { title: params.name },
  ],
}

export function volumeClassItemTabs ({ params, query }) {
  return [
    { key: 'volumeClassOverview', title: 'Overview', to: { name: 'VolumeClassItem', params, query } },
    { key: 'volumeClassYaml', title: 'YAML', to: { name: 'VolumeClassItemYaml', params, query } },
  ]
}
const volumeClassMeta = {
  namespaced: false,
  title: 'VolumeClass',
  tabs: volumeClassItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'VolumeClasses', to: { name: 'VolumeClassList' } },
    { title: params.name },
  ],
}

export function machinePoolItemTabs ({ params, query }) {
  return [
    { key: 'machinePoolOverview', title: 'Overview', to: { name: 'MachinePoolItem', params, query } },
    { key: 'machinePoolYaml', title: 'YAML', to: { name: 'MachinePoolItemYaml', params, query } },
  ]
}
const machinePoolMeta = {
  namespaced: false,
  title: 'MachinePool',
  tabs: machinePoolItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'MachinePools', to: { name: 'MachinePoolList' } },
    { title: params.name },
  ],
}

export function volumePoolItemTabs ({ params, query }) {
  return [
    { key: 'volumePoolOverview', title: 'Overview', to: { name: 'VolumePoolItem', params, query } },
    { key: 'volumePoolYaml', title: 'YAML', to: { name: 'VolumePoolItemYaml', params, query } },
  ]
}
const volumePoolMeta = {
  namespaced: false,
  title: 'VolumePool',
  tabs: volumePoolItemTabs,
  breadcrumbs: ({ params }) => [
    { title: 'VolumePools', to: { name: 'VolumePoolList' } },
    { title: params.name },
  ],
}

export function createShowcaseRoutes () {
  return [
    ...(isLocal ? [{ path: '/local-login', name: 'LocalLogin', meta: { title: 'Sign in' }, component: () => import('./ILocalLogin.vue') }] : []),
    isLocal
      ? { path: '/', name: 'EnvironmentHome', component: () => import('@/layouts/GDefault.vue'), meta: { namespaced: false } }
      : { path: '/', redirect: { name: 'Overview', params: { namespace: 'default' } } },
    {
      path: '/namespace/:namespace',
      component: () => import('@/layouts/GDefault.vue'),
      children: [
        ...(isLocal
          ? [
              { path: 'networkinterfaces/new', name: 'NetworkInterfaceCreate', component: () => import('./IResourceEditor.vue'), props: { kind: 'NetworkInterface' }, meta: { title: 'Create NetworkInterface', namespaced: true } },
              { path: 'networkinterfaces/:name/edit', name: 'NetworkInterfaceEdit', component: () => import('./IResourceEditor.vue'), props: { kind: 'NetworkInterface' }, meta: { title: 'Edit NetworkInterface', namespaced: true } },
              { path: 'volumes/new', name: 'VolumeCreate', component: () => import('./IResourceEditor.vue'), props: { kind: 'Volume' }, meta: { title: 'Create Volume', namespaced: true } },
              { path: 'volumes/:name/edit', name: 'VolumeEdit', component: () => import('./IResourceEditor.vue'), props: { kind: 'Volume' }, meta: { title: 'Edit Volume', namespaced: true } },
            ]
          : []),
        { path: '', redirect: to => ({ name: 'Overview', params: to.params }) },
        {
          path: 'overview',
          name: 'Overview',
          component: () => import('./IOverview.vue'),
          meta: { title: 'Overview', namespaced: true, breadcrumbs: [{ title: 'Overview' }], menu: { title: 'Overview', icon: 'mdi-view-dashboard-outline' } },
        },
        {
          path: 'machines',
          name: 'MachineList',
          component: () => import('./IMachineList.vue'),
          meta: { title: 'Machines', namespaced: true, breadcrumbs: [{ title: 'Machines' }], menu: { title: 'Machines', icon: 'mdi-server', category: 'Compute', order: 1 } },
        },
        {
          path: 'networkinterfaces',
          name: 'NetworkInterfaceList',
          component: () => import('./INetworkInterfaceList.vue'),
          meta: { title: 'NetworkInterfaces', namespaced: true, breadcrumbs: [{ title: 'NetworkInterfaces' }], menu: { title: 'Network Interfaces', icon: 'mdi-lan', category: 'Networking', order: 4 } },
        },
        {
          path: 'networkinterfaces/:name',
          name: 'NetworkInterfaceItem',
          component: () => import('./INetworkInterfaceItem.vue'),
          meta: { ...networkInterfaceMeta, tabKey: 'networkInterfaceOverview' },
        },
        {
          path: 'networkinterfaces/:name/yaml',
          name: 'NetworkInterfaceItemYaml',
          component: () => import('./INetworkInterfaceItem.vue'),
          meta: { ...networkInterfaceMeta, tabKey: 'networkInterfaceYaml' },
        },
        {
          path: 'networks',
          name: 'NetworkList',
          component: () => import('./INetworkList.vue'),
          meta: { title: 'Networks', namespaced: true, breadcrumbs: [{ title: 'Networks' }], menu: { title: 'Networks', icon: 'mdi-lan', category: 'Networking', order: 5 } },
        },
        {
          path: 'networks/:name',
          name: 'NetworkItem',
          component: () => import('./INetworkItem.vue'),
          meta: { ...networkMeta, tabKey: 'networkOverview' },
        },
        {
          path: 'networks/:name/yaml',
          name: 'NetworkItemYaml',
          component: () => import('./INetworkItem.vue'),
          meta: { ...networkMeta, tabKey: 'networkYaml' },
        },
        {
          path: 'volumes',
          name: 'VolumeList',
          component: () => import('./IVolumeList.vue'),
          meta: { title: 'Volumes', namespaced: true, breadcrumbs: [{ title: 'Volumes' }], menu: { title: 'Volumes', icon: 'mdi-harddisk', category: 'Storage', order: 6 } },
        },
        {
          path: 'volumes/:name',
          name: 'VolumeItem',
          component: () => import('./IVolumeItem.vue'),
          meta: { ...volumeMeta, tabKey: 'volumeOverview' },
        },
        {
          path: 'volumes/:name/yaml',
          name: 'VolumeItemYaml',
          component: () => import('./IVolumeItem.vue'),
          meta: { ...volumeMeta, tabKey: 'volumeYaml' },
        },
        {
          path: 'machine-proposal',
          name: 'MachineCreate',
          component: () => import('./IMachineCreate.vue'),
          meta: { namespaced: true, title: 'Create Machine', breadcrumbs: ({ params }) => [{ title: 'Machines', to: { name: 'MachineList', params } }, { title: 'Create proposal' }] },
        },
        {
          path: 'machines/:name',
          name: 'MachineItem',
          component: () => import('./IMachineItem.vue'),
          meta: { ...machineMeta, tabKey: 'machineOverview' },
        },
        {
          path: 'machines/:name/yaml',
          name: 'MachineItemYaml',
          component: () => import('./IMachineItem.vue'),
          meta: { ...machineMeta, tabKey: 'machineYaml' },
        },
      ],
    },
    {
      path: '/machineclasses',
      component: () => import('@/layouts/GDefault.vue'),
      children: [
        { path: '', name: 'MachineClassList', component: () => import('./IMachineClassList.vue'), meta: { title: 'MachineClasses', namespaced: false, breadcrumbs: [{ title: 'MachineClasses' }], menu: { title: 'MachineClasses', icon: 'mdi-server', category: 'Compute', order: 2 } } },
        { path: ':name', name: 'MachineClassItem', component: () => import('./IMachineClassItem.vue'), meta: { ...machineClassMeta, tabKey: 'machineClassOverview' } },
        { path: ':name/yaml', name: 'MachineClassItemYaml', component: () => import('./IMachineClassItem.vue'), meta: { ...machineClassMeta, tabKey: 'machineClassYaml' } },
      ],
    },
    {
      path: '/volumeclasses',
      component: () => import('@/layouts/GDefault.vue'),
      children: [
        { path: '', name: 'VolumeClassList', component: () => import('./IVolumeClassList.vue'), meta: { title: 'VolumeClasses', namespaced: false, breadcrumbs: [{ title: 'VolumeClasses' }], menu: { title: 'VolumeClasses', icon: 'mdi-database', category: 'Storage', order: 7 } } },
        { path: ':name', name: 'VolumeClassItem', component: () => import('./IVolumeClassItem.vue'), meta: { ...volumeClassMeta, tabKey: 'volumeClassOverview' } },
        { path: ':name/yaml', name: 'VolumeClassItemYaml', component: () => import('./IVolumeClassItem.vue'), meta: { ...volumeClassMeta, tabKey: 'volumeClassYaml' } },
      ],
    },
    {
      path: '/machinepools',
      component: () => import('@/layouts/GDefault.vue'),
      children: [
        { path: '', name: 'MachinePoolList', component: () => import('./IMachinePoolList.vue'), meta: { title: 'MachinePools', namespaced: false, breadcrumbs: [{ title: 'MachinePools' }], menu: { title: 'MachinePools', icon: 'mdi-server-network', category: 'Compute', order: 3 } } },
        { path: ':name', name: 'MachinePoolItem', component: () => import('./IMachinePoolItem.vue'), meta: { ...machinePoolMeta, tabKey: 'machinePoolOverview' } },
        { path: ':name/yaml', name: 'MachinePoolItemYaml', component: () => import('./IMachinePoolItem.vue'), meta: { ...machinePoolMeta, tabKey: 'machinePoolYaml' } },
      ],
    },
    {
      path: '/volumepools',
      component: () => import('@/layouts/GDefault.vue'),
      children: [
        { path: '', name: 'VolumePoolList', component: () => import('./IVolumePoolList.vue'), meta: { title: 'VolumePools', namespaced: false, breadcrumbs: [{ title: 'VolumePools' }], menu: { title: 'VolumePools', icon: 'mdi-database', category: 'Storage', order: 8 } } },
        { path: ':name', name: 'VolumePoolItem', component: () => import('./IVolumePoolItem.vue'), meta: { ...volumePoolMeta, tabKey: 'volumePoolOverview' } },
        { path: ':name/yaml', name: 'VolumePoolItemYaml', component: () => import('./IVolumePoolItem.vue'), meta: { ...volumePoolMeta, tabKey: 'volumePoolYaml' } },
      ],
    },
    { path: '/:pathMatch(.*)*', component: () => import('@/layouts/GDefault.vue'), meta: { showcaseNotFound: true } },
  ]
}

export function createShowcaseBeforeGuards () {
  const appStore = useAppStore()
  return [async to => {
    if (isLocal && to.name === 'LocalLogin') {
      return
    }
    appStore.loading = true
    appStore.routerError = null
    if (isLocal) {
      try {
        const { data } = await localApi.getTarget()
        namespaceContexts.splice(0, namespaceContexts.length, ...data.namespaces.map(name => ({ name, title: data.title })))
        if (to.name === 'EnvironmentHome') {
          return { name: 'Overview', params: { namespace: data.namespaces[0] } }
        }
      } catch (cause) {
        appStore.loading = false
        if (cause.statusCode === 401) {
          return { name: 'LocalLogin', query: { redirect: to.fullPath } }
        }
        appStore.setRouterError(cause)
        return
      }
    }
    // A bounded fixture case for verifying the inherited route-loading overlay.
    if (!isLocal && to.query.bootstrap === 'delayed') {
      await new Promise(resolve => setTimeout(resolve, 800))
    }
    if (to.meta.showcaseNotFound || (to.meta.namespaced !== false && !namespaceContexts.some(context => context.name === to.params.namespace))) {
      appStore.setRouterError({ status: 404, reason: 'Not Found', message: isLocal ? 'This local namespace or page is not configured.' : 'This fixture namespace or page does not exist.' })
    }
  }]
}

export function createShowcaseAfterHooks () {
  const appStore = useAppStore()
  return [(to, from) => {
    appStore.loading = false
    appStore.ready = true
    appStore.fromRoute = from
  }]
}
