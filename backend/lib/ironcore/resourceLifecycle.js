// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from 'node:util'
import { isIP } from 'node:net'
import {
  load,
  JSON_SCHEMA,
} from 'js-yaml'
import httpErrors from 'http-errors'
import {
  provenanceKey,
  machineVersion,
} from './machineLifecycle.js'

const { Forbidden, BadRequest, Conflict, ServiceUnavailable } = httpErrors
const types = new Map([
  ['NetworkInterface', { group: 'networking.ironcore.dev', plural: 'networkinterfaces', suffix: '-nic', field: 'networkInterfaces', ref: 'networkInterfaceRef', claim: 'machineRef' }],
  ['Volume', { group: 'storage.ironcore.dev', plural: 'volumes', suffix: '-volume', field: 'volumes', ref: 'volumeRef', claim: 'claimRef' }],
])
const text = value => typeof value === 'string' && !!value
const label = value => text(value) && value.length <= 63 && /^[a-z0-9-]+$/.test(value) && /^[a-z0-9]/.test(value) && /[a-z0-9]$/.test(value)
const keys = (value, fields) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key))
const storageBytes = quantity => {
  const match = typeof quantity === 'string' && quantity.length <= 23 && /^([1-9][0-9]{0,19})(Ki|Mi|Gi|Ti)?$/.exec(quantity)
  if (!match) {
    throw new BadRequest('Storage must be a positive integer quantity in bytes, Ki, Mi, Gi or Ti')
  }
  const bytes = BigInt(match[1]) * (1024n ** BigInt(['', 'Ki', 'Mi', 'Gi', 'Ti'].indexOf(match[2] ?? '')))
  if (bytes > 64n * 1024n ** 3n) {
    throw new BadRequest('Disposable Volume storage is limited to 64 GiB')
  }
  return bytes
}
function yamlObject (yaml) {
  try {
    const value = load(yaml, { schema: JSON_SCHEMA })
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Expected one resource document')
    }
    return value
  } catch (err) {
    throw new BadRequest('Invalid resource YAML: ' + err.message)
  }
}
function failure (err, submitted = false) {
  const code = err.statusCode ?? err.response?.statusCode
  if ([400, 403, 404, 409, 422].includes(code)) {
    return httpErrors(code, err.body?.message ?? err.message)
  }
  return new ServiceUnavailable(submitted ? 'Mutation outcome is unknown. Read the actual resource before further action; no retry was made' : 'Resource verification is unavailable; no mutation was submitted')
}

// Reuses the Machine gate's verified Local writer and durable receipts. Only two
// API resource kinds and three fixed slots are supported; no Kubernetes proxy.
export function createResourceLifecycle ({ machineLifecycle, configuration, reader }) {
  const gate = structuredClone(configuration ?? {})
  const run = machineLifecycle.run
  let busy = false
  const type = kind => {
    const value = types.get(kind)
    if (!run || !value) {
      throw new Forbidden('Local NIC/Volume development lifecycle is disabled')
    }
    return value
  }
  const collection = (client, descriptor) => {
    return client[descriptor.group][descriptor.plural]
  }
  const resourceIdentity = (resource, kind, namespace, name) => {
    const version = kind === 'Machine' ? machineVersion : type(kind).group + '/v1alpha1'
    if (resource?.apiVersion !== version || resource.kind !== kind || resource.metadata?.namespace !== namespace || resource.metadata?.name !== name || !text(resource.metadata.uid) || !text(resource.metadata.resourceVersion)) {
      throw new ServiceUnavailable('API resource identity is invalid')
    }
    return resource
  }
  async function fresh (kind, namespace, name, verb = 'get') {
    const descriptor = type(kind)
    const client = await machineLifecycle.verifyResource(namespace, name, verb, kind)
    try {
      const resource = await collection(client, descriptor).get(namespace, name)
      return { resource: resourceIdentity(resource, kind, namespace, name), client }
    } catch (err) {
      if ((err.statusCode ?? err.response?.statusCode) === 404) {
        return { client }
      }
      throw failure(err)
    }
  }
  function ownership (kind, namespace, name, uid) {
    type(kind)
    const receipt = run.receipt(kind, name)
    if (!receipt || receipt.namespace !== namespace || receipt.uid !== uid) {
      throw new Forbidden('An acknowledged test-run UID receipt is required')
    }
  }
  async function owned (kind, namespace, name, uid, verb = 'get') {
    ownership(kind, namespace, name, uid)
    const result = await fresh(kind, namespace, name, verb)
    // eslint-disable-next-line security/detect-object-injection -- backend annotation constant
    if (result.resource && (result.resource.metadata.uid !== uid || result.resource.metadata.annotations?.[provenanceKey] !== gate.testId)) {
      throw new Conflict('Resource UID or test-run ownership changed')
    }
    return result
  }
  function ips (spec) {
    const families = new Map([['IPv4', 4], ['IPv6', 6]])
    // eslint-disable-next-line security/detect-object-injection -- bounded array index into validated IP families
    if (!Array.isArray(spec.ipFamilies) || spec.ipFamilies.length < 1 || spec.ipFamilies.length > 2 || new Set(spec.ipFamilies).size !== spec.ipFamilies.length || !Array.isArray(spec.ips) || spec.ips.length !== spec.ipFamilies.length || !spec.ips.every((ip, index) => keys(ip, ['value']) && Object.keys(ip).length === 1 && text(ip.value) && isIP(ip.value) === families.get(spec.ipFamilies[index]))) {
      throw new BadRequest('Provide one literal IP per distinct IPv4/IPv6 family')
    }
  }
  async function creation (kind, namespace, yaml) {
    const descriptor = type(kind)
    const proposal = yamlObject(yaml)
    const name = proposal.metadata?.name
    if (proposal.apiVersion !== descriptor.group + '/v1alpha1' || proposal.kind !== kind || proposal.metadata?.namespace !== namespace || !label(name) || !keys(proposal, ['apiVersion', 'kind', 'metadata', 'spec']) || !keys(proposal.metadata, ['namespace', 'name'])) {
      throw new BadRequest('Expected the intended kind, namespace and name without server metadata')
    }
    const result = await fresh(kind, namespace, name, 'create')
    const base = name.slice(0, -descriptor.suffix.length)
    const machineReceipt = run.receipt('Machine', base)
    if (!machineReceipt) {
      throw new Forbidden('Create the recorded test Machine before its disposable resources')
    }
    if ((await machineLifecycle.observe(namespace, base, machineReceipt.uid)).phase !== 'present') {
      throw new Conflict('The owning test Machine is absent or deleting')
    }
    if (result.resource || run.attempted(kind, name)) {
      throw new Conflict('Resource already exists or creation was attempted; existing resources cannot be adopted')
    }
    const spec = proposal.spec
    if (kind === 'NetworkInterface') {
      if (!keys(spec, ['networkRef', 'ipFamilies', 'ips']) || !keys(spec.networkRef, ['name']) || !gate.development.networkNames?.includes(spec.networkRef.name)) {
        throw new BadRequest('Select an explicitly configured Local Network; only literal IP configuration is supported')
      }
      ips(spec)
      const network = await result.client['networking.ironcore.dev'].networks.get(namespace, spec.networkRef.name)
      if (network.apiVersion !== descriptor.group + '/v1alpha1' || network.kind !== 'Network' || network.metadata?.namespace !== namespace || network.metadata?.name !== spec.networkRef.name || !text(network.metadata.uid) || network.metadata.deletionTimestamp) {
        throw new Conflict('Selected Network is unavailable')
      }
    } else {
      if (!keys(spec, ['volumeClassRef', 'volumePoolRef', 'resources']) || !keys(spec.volumeClassRef, ['name']) || !keys(spec.volumePoolRef, ['name']) || !keys(spec.resources, ['storage']) || !gate.development.volumeClassNames?.includes(spec.volumeClassRef.name) || !gate.development.volumePoolNames?.includes(spec.volumePoolRef.name)) {
        throw new BadRequest('Select configured VolumeClass/Pool and storage; datasource, encryption and claims are controller/provider concerns')
      }
      storageBytes(spec.resources.storage)
      const group = result.client['storage.ironcore.dev']
      const cls = await group.volumeclasses.get(spec.volumeClassRef.name)
      const pool = await group.volumepools.get(spec.volumePoolRef.name)
      if (cls.kind !== 'VolumeClass' || cls.apiVersion !== descriptor.group + '/v1alpha1' || cls.metadata?.name !== spec.volumeClassRef.name || cls.metadata.namespace || !text(cls.metadata.uid) || cls.metadata.deletionTimestamp || pool.kind !== 'VolumePool' || pool.apiVersion !== descriptor.group + '/v1alpha1' || pool.metadata?.name !== spec.volumePoolRef.name || pool.metadata.namespace || !text(pool.metadata.uid) || pool.metadata.deletionTimestamp || pool.status?.state !== 'Available' || !pool.status?.availableVolumeClasses?.some(ref => ref.name === cls.metadata.name)) {
        throw new Conflict('Selected VolumeClass/Pool is unavailable')
      }
    }
    return { client: result.client, body: { ...proposal, metadata: { ...proposal.metadata, annotations: { [provenanceKey]: gate.testId } } } }
  }
  async function serialize (operation) {
    if (busy) {
      throw new Conflict('A resource lifecycle mutation is in progress')
    }
    busy = true
    try {
      return await operation()
    } finally {
      busy = false
    }
  }
  async function validate (kind, namespace, yaml) {
    try {
      const { client, body } = await creation(kind, namespace, yaml)
      await collection(client, type(kind)).dryRunCreate(namespace, body)
      return { admissionValidated: true, persisted: false }
    } catch (err) {
      throw failure(err)
    }
  }
  async function create (kind, namespace, yaml) {
    return serialize(async () => {
      await validate(kind, namespace, yaml)
      const { client, body } = await creation(kind, namespace, yaml)
      const name = body.metadata.name
      run.attempt(kind, name)
      let resource
      try {
        resource = await collection(client, type(kind)).createApproved(namespace, body)
      } catch (err) {
        throw failure(err, true)
      }
      resourceIdentity(resource, kind, namespace, name)
      // eslint-disable-next-line security/detect-object-injection -- fixed backend annotation
      if (resource.metadata.annotations?.[provenanceKey] !== gate.testId) {
        throw new ServiceUnavailable('CREATE provenance was not acknowledged; deletion is forbidden')
      }
      run.acknowledge(kind, name, resource.metadata.uid)
      return { accepted: true, runtimeVerified: false, resource }
    })
  }
  async function observe (kind, namespace, name, uid) {
    const { resource } = await owned(kind, namespace, name, uid)
    if (!resource) {
      run.mark(kind, name, { apiAbsentAt: new Date().toISOString() })
      return { phase: 'api-absent', runtimeCleanupVerified: false }
    }
    return { phase: resource.metadata.deletionTimestamp ? 'deleting' : 'present', resource, runtimeCleanupVerified: false }
  }
  function reviewed (resource, identity) {
    if (!resource || resource.metadata.deletionTimestamp || resource.metadata.uid !== identity.uid || resource.metadata.resourceVersion !== identity.resourceVersion) {
      throw new Conflict('Resource changed or is deleting. Reload and review its current identity')
    }
  }
  async function references (kind, namespace, name) {
    const descriptor = type(kind)
    const list = await reader['compute.ironcore.dev'].machines.list(namespace, { limit: 200 })
    if (list.kind !== 'MachineList' || list.apiVersion !== machineVersion || !Array.isArray(list.items) || list.items.length > 200 || list.metadata?.continue || !list.items.every(m => m.kind === 'Machine' && m.apiVersion === machineVersion && m.metadata?.namespace === namespace && text(m.metadata.uid))) {
      throw new ServiceUnavailable('Machine attachment discovery is unavailable or exceeds its bound')
    }

    return list.items.filter(m => [...(m.spec?.[descriptor.field] ?? []), ...(m.status?.[descriptor.field] ?? [])].some(slot => slot[descriptor.ref]?.name === name))
  }
  async function remove (kind, namespace, name, identity) {
    return serialize(async () => {
      const { resource, client } = await owned(kind, namespace, name, identity.uid, 'delete')
      if (!resource || resource.metadata.deletionTimestamp) {
        return observe(kind, namespace, name, identity.uid)
      }
      reviewed(resource, identity)

      if (resource.spec?.[type(kind).claim] || (await references(kind, namespace, name)).length) {
        throw new Conflict('Detach and wait for observed references/claim release before deletion')
      }
      if (run.resources().find(r => r.kind === kind && r.name === name).deleteAttemptedAt) {
        throw new Conflict('Deletion was already attempted; observe before further action')
      }
      run.mark(kind, name, { deleteAttemptedAt: new Date().toISOString(), deleteResourceVersion: identity.resourceVersion })
      try {
        await collection(client, type(kind)).deleteApproved(namespace, name, identity.uid, identity.resourceVersion)
      } catch (err) {
        const code = err.statusCode ?? err.response?.statusCode
        if ([400, 403, 409, 422].includes(code)) {
          run.mark(kind, name, { deleteAttemptedAt: null, deleteRejection: { code, resourceVersion: identity.resourceVersion } })
        }
        throw failure(err, true)
      }
      return { phase: 'deletion-requested', runtimeCleanupVerified: false }
    })
  }
  async function edit (kind, namespace, name, yaml, save = false) {
    const operation = async () => {
      const proposed = yamlObject(yaml)
      const { resource, client } = await owned(kind, namespace, name, proposed.metadata?.uid, 'patch')
      reviewed(resource, proposed.metadata)
      const field = kind === 'NetworkInterface' ? 'ips' : 'resources'
      // eslint-disable-next-line security/detect-object-injection -- fixed editable field
      const value = proposed.spec?.[field]
      if (kind === 'NetworkInterface') {
        ips(proposed.spec)
      } else if (!keys(value, ['storage']) || storageBytes(value.storage) < storageBytes(resource.spec.resources.storage)) {
        throw new BadRequest('Volume shrink is not supported; specify storage only')
      }
      const expected = { ...resource, spec: { ...resource.spec, [field]: value } }
      if (!isDeepStrictEqual(proposed, expected)) {
        throw new BadRequest('Only NIC IPs or Volume storage may be edited; retain all other YAML fields')
      }
      try {
        const updated = await collection(client, type(kind)).patchApprovedSpec(namespace, name, proposed.metadata.uid, proposed.metadata.resourceVersion, { [field]: value }, !save)
        return { admissionValidated: true, accepted: save, runtimeVerified: false, resource: updated }
      } catch (err) {
        throw failure(err, save)
      }
    }
    return save ? serialize(operation) : operation()
  }
  async function attachment (kind, namespace, name, request) {
    return serialize(async () => {
      const descriptor = type(kind)
      if (!['attach', 'detach'].includes(request.action) || !label(request.slot) || !text(request.machine?.name)) {
        throw new BadRequest('Specify attach/detach, a slot and reviewed Machine identity')
      }
      const { resource } = await owned(kind, namespace, name, request.uid)
      reviewed(resource, request)
      const { name: machineName, uid, resourceVersion } = request.machine
      const receipt = run.receipt('Machine', machineName)
      if (receipt?.namespace !== namespace || receipt.uid !== uid) {
        throw new Forbidden('Only a test-created Machine may receive attachment changes')
      }
      const client = await machineLifecycle.verifyResource(namespace, machineName, 'patch', 'Machine')
      const machine = resourceIdentity(await client['compute.ironcore.dev'].machines.get(namespace, machineName), 'Machine', namespace, machineName)
      reviewed(machine, { uid, resourceVersion })

      const claim = resource.spec?.[descriptor.claim]
      // eslint-disable-next-line security/detect-object-injection -- backend-controlled annotation key
      if (machine.metadata.annotations?.[provenanceKey] !== gate.testId || (claim && (claim.uid !== uid || claim.name !== machineName))) {
        throw new Conflict('Machine ownership or resource claim changed')
      }

      const slots = machine.spec?.[descriptor.field] ?? []
      const existing = slots.find(slot => slot.name === request.slot)
      let next
      if (request.action === 'attach') {
        if (resource.spec.unclaimable || resource.status?.state !== 'Available' || existing || (await references(kind, namespace, name)).length) {
          throw new Conflict('Resource is unavailable, unclaimable or already referenced, or the slot exists')
        }
        next = [...slots, { name: request.slot, [descriptor.ref]: { name } }]
      } else {
        if (!existing || !isDeepStrictEqual(existing, { name: request.slot, [descriptor.ref]: { name } })) {
          throw new Conflict('The slot does not contain this standalone resource; embedded/ephemeral disks cannot be detached here')
        }
        next = slots.filter(slot => slot.name !== request.slot)
      }
      run.mark('Machine', machineName, { attachmentAttempt: { kind, name, uid: request.uid, slot: request.slot, action: request.action, machineResourceVersion: resourceVersion, at: new Date().toISOString() } })
      try {
        const updated = await client['compute.ironcore.dev'].machines.patchApprovedSpec(namespace, machineName, uid, resourceVersion, { [descriptor.field]: next })
        return { accepted: true, runtimeVerified: false, machine: updated }
      } catch (err) {
        throw failure(err, true)
      }
    })
  }
  return { validate, create, observe, remove, edit, attachment, owned, ownership }
}
