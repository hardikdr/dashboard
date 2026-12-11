// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import httpErrors from 'http-errors'

// One scoped LIST per networking kind, never a GET per attachment. Stop at a
// bounded page; incomplete collections must not be presented as missing objects.
export const relatedListLimit = 200
export async function readMachineRelatedResources (client, machine, read, readVolumeAttachments) {
  const namespace = machine.metadata.namespace
  const slots = [...(machine.spec?.networkInterfaces ?? []), ...(machine.status?.networkInterfaces ?? [])]
  const nicNames = new Set(slots.map(slot => slot.networkInterfaceRef?.name).filter(Boolean))
  const networkNames = new Set(slots.map(slot => slot.ephemeral?.networkInterfaceTemplate?.spec?.networkRef?.name).filter(Boolean))
  const result = { networkInterfaces: [], networks: [], machineClasses: [], machinePools: [], volumes: [], errors: {} }

  async function optional (key, operation) {
    try {
      // Keys are fixed internal resource categories, never request input.
      // eslint-disable-next-line security/detect-object-injection
      result[key] = await operation()
    } catch (err) {
      const code = [403, 404].includes(err.statusCode) ? err.statusCode : 503
      const messages = new Map([[403, 'Access denied'], [404, 'Not found']])
      // Never pass upstream messages that could include credentials to browsers.
      // eslint-disable-next-line security/detect-object-injection
      result.errors[key] = { code, message: messages.get(code) ?? 'Related resource read unavailable or exceeds the local read limit' }
    }
  }
  async function list (resource, plural, kind, names) {
    const response = await read(plural, 'list', () => resource.list(namespace, { limit: relatedListLimit }))
    if (response.metadata?.continue) {
      throw new httpErrors.ServiceUnavailable()
    }
    return response.items.filter(item => item.apiVersion === 'networking.ironcore.dev/v1alpha1' && item.kind === kind && item.metadata?.namespace === namespace && names.has(item.metadata?.name))
  }
  const compute = client['compute.ironcore.dev']
  const networking = client['networking.ironcore.dev']
  await Promise.all([
    optional('networkInterfaces', async () => {
      if (!nicNames.size) {
        return []
      }
      return list(networking.networkinterfaces, 'networkinterfaces', 'NetworkInterface', nicNames)
    }),
    optional('volumes', async () => (machine.spec?.volumes?.length || machine.status?.volumes?.length) && readVolumeAttachments ? readVolumeAttachments() : []),
    optional('machineClasses', async () => {
      const name = machine.spec?.machineClassRef?.name
      return name ? [await read('machineclasses', 'get', () => compute.machineclasses.get(name))] : []
    }),
    optional('machinePools', async () => {
      const name = machine.spec?.machinePoolRef?.name
      return name ? [await read('machinepools', 'get', () => compute.machinepools.get(name))] : []
    }),
  ])
  for (const nic of result.networkInterfaces) {
    if (nic.spec?.networkRef?.name) {
      networkNames.add(nic.spec.networkRef.name)
    }
  }
  await optional('networks', async () => {
    if (!networkNames.size) {
      return []
    }
    return list(networking.networks, 'networks', 'Network', networkNames)
  })
  return result
}
