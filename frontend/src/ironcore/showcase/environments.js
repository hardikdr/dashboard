// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

// Explicit application origins from the existing protected development launchers.
// These are dashboard pages, never Kubernetes or backend endpoints.
export const environments = Object.freeze([
  Object.freeze({ id: 'local', title: 'Local · IronCore-in-a-Box', origin: 'http://127.0.0.1:8446' }),
  Object.freeze({ id: 'dev', title: 'Dev · Remote Zone', origin: 'http://127.0.0.1:8447' }),
])

export function currentEnvironment (origin = window.location.origin) {
  return environments.find(environment => environment.origin === origin)
}

export function verifyEnvironment (target, origin = window.location.origin) {
  if (!currentEnvironment(origin) || currentEnvironment(origin).id !== target.id) {
    throw new Error('The dashboard origin and configured environment disagree')
  }
}

export function selectEnvironment (id, location = window.location) {
  const environment = environments.find(environment => environment.id === id)
  if (!currentEnvironment(location.origin) || !environment) {
    throw new Error('This dashboard environment is not configured')
  }
  if (environment.origin !== location.origin) {
    // Replace the document, discarding routes, queries, stores and pending reads.
    // The destination authenticates independently and discovers its own namespace.
    location.replace(environment.origin + '/')
  }
}

export function loginRedirect (redirect, router) {
  if (typeof redirect !== 'string' || !redirect.startsWith('/') || redirect.startsWith('//')) {
    return '/'
  }
  const resolved = router.resolve(redirect)
  const allowed = ['Overview', 'MachineList', 'MachineItem', 'MachineItemYaml',
    'NetworkInterfaceList', 'NetworkInterfaceItem', 'NetworkInterfaceItemYaml',
    'NetworkList', 'NetworkItem', 'NetworkItemYaml',
    'VolumeList', 'VolumeItem', 'VolumeItemYaml',
    'MachineClassList', 'MachineClassItem', 'MachineClassItemYaml',
    'MachinePoolList', 'MachinePoolItem', 'MachinePoolItemYaml']
  return allowed.includes(resolved.name) ? redirect : '/'
}
