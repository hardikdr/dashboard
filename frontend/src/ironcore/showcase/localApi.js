// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { fetchWrapper } from '@/composables/useApi/fetch'

import { verifyEnvironment } from './environments'
import {
  localTarget,
  setLocalTarget,
} from './target'

let targetRequest = 0
async function read (namespace, suffix = '', resource = 'machines') {
  const target = localTarget.value
  const scope = namespace == null ? '' : '/namespaces/' + encodeURIComponent(namespace)
  const result = await fetchWrapper('/api/ironcore/targets/' + encodeURIComponent(target.id) + scope + '/' + resource + suffix)
  if (target !== localTarget.value) {
    throw new Error('The configured target changed; retry the read')
  }
  return result
}
function lifecycleRequest (namespace, suffix, body) {
  return fetchWrapper('/api/ironcore/targets/local/namespaces/' + encodeURIComponent(namespace) + '/machine-lifecycle/' + suffix, body === undefined ? {} : { method: 'POST', body })
}
export const localApi = {
  resourceLifecycle: (namespace, resource, suffix, body) => fetchWrapper('/api/ironcore/targets/local/namespaces/' + encodeURIComponent(namespace) + '/resource-lifecycle/' + encodeURIComponent(resource) + '/' + suffix, body === undefined ? {} : { method: 'POST', body }),
  getMachineProposal: namespace => lifecycleRequest(namespace, 'proposal'),
  validateMachineCreation: (namespace, yaml) => lifecycleRequest(namespace, 'validate', { yaml }),
  createMachine: (namespace, yaml) => lifecycleRequest(namespace, 'create', { yaml }),
  observeMachineLifecycle: (namespace, name, uid) => lifecycleRequest(namespace, encodeURIComponent(name) + '/observe', { uid }),
  deleteMachine: (namespace, name, uid, resourceVersion) => lifecycleRequest(namespace, encodeURIComponent(name) + '/delete', { uid, resourceVersion }),
  async getTarget () {
    const id = ++targetRequest
    const result = await fetchWrapper('/api/ironcore/target')
    if (id !== targetRequest) {
      throw new Error('The configured target changed; retry the read')
    }
    verifyEnvironment(result.data)
    setLocalTarget(result.data)
    return result
  },
  login: key => fetchWrapper('/auth/local/session', { method: 'POST', body: { key } }),
  getInfo: () => fetchWrapper('/api/info'),
  listMachines: namespace => read(namespace),
  listNetworkInterfaces: namespace => read(namespace, '', 'networkinterfaces'),
  getNetworkInterface: (namespace, name) => read(namespace, '/' + encodeURIComponent(name), 'networkinterfaces'),
  listVolumePools: () => read(null, '', 'volumepools'),
  getVolumePool: name => read(null, '/' + encodeURIComponent(name), 'volumepools'),
  listVolumeClasses: () => read(null, '', 'volumeclasses'),
  getVolumeClass: name => read(null, '/' + encodeURIComponent(name), 'volumeclasses'),
  listMachineClasses: () => read(null, '', 'machineclasses'),
  getMachineClass: name => read(null, '/' + encodeURIComponent(name), 'machineclasses'),
  listMachinePools: () => read(null, '', 'machinepools'),
  getMachinePool: name => read(null, '/' + encodeURIComponent(name), 'machinepools'),
  listNetworks: namespace => read(namespace, '', 'networks'),
  listVolumes: namespace => read(namespace, '', 'volumes'),
  getVolume: (namespace, name) => read(namespace, '/' + encodeURIComponent(name), 'volumes'),
  getNetwork: (namespace, name) => read(namespace, '/' + encodeURIComponent(name), 'networks'),
  getMachine: (namespace, name) => read(namespace, '/' + encodeURIComponent(name)),
  getMachineDetails: (namespace, name) => read(namespace, '/' + encodeURIComponent(name) + '/details'),
  getMachineEdit: (namespace, name) => read(namespace, '/' + encodeURIComponent(name) + '/edit'),
  validateMachine: (namespace, name, yaml) => fetchWrapper('/api/ironcore/targets/local/namespaces/' + encodeURIComponent(namespace) + '/machines/' + encodeURIComponent(name) + '/validate', { method: 'POST', body: { yaml } }),
  saveMachine: (namespace, name, yaml) => fetchWrapper('/api/ironcore/targets/local/namespaces/' + encodeURIComponent(namespace) + '/machines/' + encodeURIComponent(name) + '/save', { method: 'POST', body: { yaml } }),
}

export function machineError (cause) {
  return {
    code: cause.statusCode ?? 503,
    text: cause.statusCode === 404 ? 'Not Found' : 'Unable to load Machine',
    message: cause.response?.data?.message ?? cause.message,
  }
}
