// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import {
  load,
  JSON_SCHEMA,
} from 'js-yaml'
import httpErrors from 'http-errors'
import { hasAuthorization } from '../services/authorization.js'
import { createDevelopmentRun } from './developmentRun.js'

const { Forbidden, Conflict, BadRequest, ServiceUnavailable } = httpErrors
export const machineVersion = 'compute.ironcore.dev/v1alpha1'
// Verified OCI index for Garden Linux 2150.1.0-kvm; provider selects host architecture.
export const lifecycleImage = 'ghcr.io/ironcore-dev/gardenlinux/gardener@sha256:a01156110b74b86b77bc84a8eb1edda5ceb9fdd76f5436576be94308bea04631'
export const lifecyclePool = 'ironcore-in-a-box-control-plane'
export const provenanceKey = 'dashboard.ironcore.dev/lifecycle-test'
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 63 && /^[a-z0-9-]+$/.test(value) && /^[a-z0-9]/.test(value) && /[a-z0-9]$/.test(value)
const text = value => typeof value === 'string' && !!value

// Small supported profile, derived from the pinned in-a-box Machine example.
// Attachment/guest configuration belongs to subsequent milestones.
export function machineProposal (namespace, name = 'dashboard-lifecycle-proposal') {
  return {
    apiVersion: machineVersion,
    kind: 'Machine',
    metadata: { namespace, name },
    spec: {
      machineClassRef: { name: 't3-small' },
      machinePoolRef: { name: lifecyclePool },
      power: 'On',
      volumes: [{ name: 'rootdisk', localDisk: { image: lifecycleImage } }],
    },
  }
}

export function parseCreationProposal (yaml, namespace, approvedName) {
  if (typeof yaml !== 'string' || !yaml.trim()) {
    throw new BadRequest('Provide one Machine YAML document')
  }
  let proposed
  try {
    proposed = load(yaml, { schema: JSON_SCHEMA })
  } catch (err) {
    throw new BadRequest('Invalid YAML: ' + err.message)
  }
  const name = proposed?.metadata?.name
  if (proposed?.apiVersion !== machineVersion || proposed?.kind !== 'Machine' || proposed?.metadata?.namespace !== namespace || !label(name)) {
    throw new BadRequest('Expected compute.ironcore.dev/v1alpha1 Machine, the intended namespace and a DNS-label name')
  }
  if (approvedName !== undefined && name !== approvedName) {
    throw new Forbidden('This disposable Machine name is not approved')
  }
  if (!isDeepStrictEqual(proposed, machineProposal(namespace, name))) {
    throw new BadRequest('Use the supported t3-small Local pool and image-backed rootdisk proposal. All required fields must remain present; status, server metadata, extra fields and attachments are not accepted. Class, placement and boot image cannot be edited in this foundation.')
  }
  return proposed
}

function apiFailure (err, operation, uncertain = false) {
  const code = err.statusCode ?? err.response?.statusCode
  if ([400, 403, 404, 409, 422].includes(code)) {
    const status = err.body ?? err.response?.body
    return httpErrors(code, typeof status?.message === 'string' ? status.message : 'Machine API rejected ' + operation + ' (' + code + ')')
  }
  return new ServiceUnavailable(uncertain
    ? operation + ' outcome is unknown. Observe the actual resource and ask the operator to investigate before another attempt. No automatic retry was made.'
    : operation + ' is unavailable; no mutation was submitted')
}

export function createMachineLifecycle ({ configuration, reader, writer, getWriter, server }) {
  const gate = Object.freeze(structuredClone(configuration ?? { enabled: false }))
  const enabled = gate.enabled === true
  const development = enabled && gate.development?.enabled === true
  if (development) {
    assert.ok(Array.isArray(gate.development.names) && gate.development.names.length > 0 && gate.development.names.length <= 3)
    assert.ok(new Set(gate.development.names).size === gate.development.names.length)
    assert.ok(label(gate.testId) && gate.development.names.every(name => label(name) && name.startsWith('dashboard-dev-e2e-' + gate.testId + '-')))
  }
  const run = development ? createDevelopmentRun(gate) : undefined
  const allowedName = name => development ? gate.development.names.includes(name) : name === gate.machine?.name
  const approvedName = development ? undefined : gate.machine?.name
  // Single-use mode retains the original process receipt. Explicit development
  // mode persists acknowledged receipts and failed attempts, never adoption.
  let attempted = false
  let receipt
  let inFlight = false
  if (enabled) {
    assert.equal(gate.server, server, 'Lifecycle endpoint must be independently approved')
    assert.ok(new URL(server).protocol === 'https:' && new URL(server).hostname === '127.0.0.1')
    assert.ok(text(gate.clusterUID) && text(gate.namespaceUID) && text(gate.testId))
    assert.ok(label(gate.machine?.namespace) && label(gate.machine?.name))
    assert.ok(writer && writer !== reader, 'A dedicated Local lifecycle writer is required')
  }
  const resourceTypes = new Map([
    ['Machine', { group: 'compute.ironcore.dev', plural: 'machines', suffix: '' }],
    ['NetworkInterface', { group: 'networking.ironcore.dev', plural: 'networkinterfaces', suffix: '-nic' }],
    ['Volume', { group: 'storage.ironcore.dev', plural: 'volumes', suffix: '-volume' }],
  ])
  function scope (namespace, name, kind = 'Machine') {
    const type = resourceTypes.get(kind)
    const approved = kind === 'Machine' ? allowedName(name) : development && type && gate.development.names.some(base => name === base + type.suffix)
    if (!enabled || namespace !== gate.machine?.namespace || !approved) {
      throw new Forbidden('Machine lifecycle mutations are disabled or this disposable identity is not approved')
    }
  }
  async function permission (attributes, mustAllow = true) {
    let allowed
    try {
      allowed = await hasAuthorization({ client: writer }, { resourceAttributes: attributes })
    } catch {
      throw new ServiceUnavailable('Lifecycle authorization is unavailable')
    }
    if (allowed !== mustAllow) {
      throw new Forbidden(mustAllow ? 'Effective lifecycle permission is required' : 'Privileged administrator or broad writer credentials are not accepted')
    }
  }
  async function verify (namespace, name, verb, kind = 'Machine') {
    scope(namespace, name, kind)
    const { group, plural: resource } = resourceTypes.get(kind)
    if (getWriter) {
      writer = await getWriter()
    }
    for (const client of [reader, writer]) {
      if (client?.cluster?.server?.href !== new URL(gate.server).href || client.cluster.insecureSkipTlsVerify !== false) {
        throw new Forbidden('Lifecycle target verification failed')
      }
    }
    try {
      const system = await writer.core.namespaces.get('kube-system')
      const ns = await writer.core.namespaces.get(namespace)
      if (system?.apiVersion !== 'v1' || system.kind !== 'Namespace' || system.metadata?.name !== 'kube-system' || system.metadata?.uid !== gate.clusterUID || ns?.apiVersion !== 'v1' || ns.kind !== 'Namespace' || ns.metadata?.name !== namespace || ns.metadata?.uid !== gate.namespaceUID || ns.metadata.deletionTimestamp) {
        throw new Forbidden('The actual Local cluster or namespace identity differs from approval')
      }
    } catch (err) {
      if (err.statusCode === 403) {
        throw err
      }
      throw new ServiceUnavailable('Actual Local cluster/namespace verification is unavailable')
    }
    await permission({ group: '*', resource: '*', verb: '*' }, false)
    if (!development) {
      await permission({ group, resource, verb: 'patch', namespace, name }, false)
      await permission({ group, resource, verb: 'update', namespace, name }, false)
    } else {
      for (const subresource of ['status', 'finalizers']) {
        await permission({ group, resource, subresource, verb: 'patch', namespace, name }, false)
        await permission({ group, resource, subresource, verb: 'update', namespace, name }, false)
      }
    }
    for (const operation of new Set(['get', verb])) {
      // RBAC CREATE cannot restrict future names: exact name is enforced by scope.
      await permission({ group, resource, verb: operation, namespace, ...(operation === 'create' ? {} : { name }) })
    }
    return writer
  }
  async function fresh (namespace, name) {
    let machine
    try {
      machine = await writer['compute.ironcore.dev'].machines.get(namespace, name)
    } catch (err) {
      if ((err.statusCode ?? err.response?.statusCode) === 404) {
        return undefined
      }
      throw apiFailure(err, 'Machine read')
    }
    if (machine?.apiVersion !== machineVersion || machine.kind !== 'Machine' || machine.metadata?.namespace !== namespace || machine.metadata?.name !== name || !text(machine.metadata.uid) || !text(machine.metadata.resourceVersion)) {
      throw new ServiceUnavailable('The API returned an invalid Machine identity')
    }
    return machine
  }
  async function creationCheck (namespace, yaml) {
    const proposed = parseCreationProposal(yaml, namespace, approvedName)
    const name = proposed.metadata.name
    await verify(namespace, name, 'create')
    if ((development ? run.attempted('Machine', name) : attempted) || await fresh(namespace, name)) {
      throw new Conflict('The approved name already exists or creation was already attempted; pre-existing resources cannot be adopted')
    }
    try {
      const group = writer['compute.ironcore.dev']
      const cls = await group.machineclasses.get('t3-small')
      const pool = await group.machinepools.get(lifecyclePool)
      if (cls.apiVersion !== machineVersion || cls.kind !== 'MachineClass' || cls.metadata?.name !== 't3-small' || cls.metadata?.namespace || cls.metadata?.deletionTimestamp || pool.apiVersion !== machineVersion || pool.kind !== 'MachinePool' || pool.metadata?.name !== lifecyclePool || pool.metadata?.namespace || pool.metadata?.deletionTimestamp || pool.spec?.providerID !== 'libvirt-provider://' + lifecyclePool || pool.status?.state !== 'Ready' || !pool.status?.availableMachineClasses?.some(ref => ref.name === 't3-small')) {
        throw new Conflict('The approved Local MachineClass/pool is unavailable or incompatible')
      }
    } catch (err) {
      throw apiFailure(err, 'Local prerequisites')
    }
    return { ...proposed, metadata: { ...proposed.metadata, annotations: { [provenanceKey]: gate.testId } } }
  }
  async function validate (namespace, yaml) {
    const proposed = parseCreationProposal(yaml, namespace, enabled ? approvedName : undefined)
    if (!enabled) {
      return { validated: true, validation: 'proposal-only', admissionValidated: false, persisted: false, proposal: proposed }
    }
    const body = await creationCheck(namespace, yaml)
    try {
      await writer['compute.ironcore.dev'].machines.dryRunCreate(namespace, body)
    } catch (err) {
      throw apiFailure(err, 'Creation admission dry-run')
    }
    return { validated: true, validation: 'server-side', admissionValidated: true, persisted: false }
  }
  async function create (namespace, yaml) {
    const name = parseCreationProposal(yaml, namespace, approvedName).metadata.name
    scope(namespace, name)
    if (inFlight) {
      throw new Conflict('A lifecycle request is in progress')
    }
    inFlight = true
    try {
      await validate(namespace, yaml)
      const body = await creationCheck(namespace, yaml)
      if (development) {
        run.attempt('Machine', name)
      } else {
        attempted = true
      }
      let machine
      try {
        machine = await writer['compute.ironcore.dev'].machines.createApproved(namespace, body)
      } catch (err) {
        throw apiFailure(err, 'Machine CREATE', true)
      }
      // eslint-disable-next-line security/detect-object-injection -- fixed backend annotation key
      if (machine?.apiVersion !== machineVersion || machine.kind !== 'Machine' || machine.metadata?.namespace !== namespace || machine.metadata?.name !== name || !text(machine.metadata.uid) || !text(machine.metadata.resourceVersion) || machine.metadata.annotations?.[provenanceKey] !== gate.testId) {
        throw new ServiceUnavailable('CREATE identity could not be verified. Operator investigation is required; deletion remains forbidden')
      }
      receipt = Object.freeze({ namespace, name, uid: machine.metadata.uid })
      if (development) {
        run.acknowledge('Machine', name, machine.metadata.uid)
      }
      return { accepted: true, runtimeVerified: false, machine }
    } finally {
      inFlight = false
    }
  }
  function approvedDeletion (namespace, name, uid) {
    scope(namespace, name)
    const owned = development ? run.receipt('Machine', name) : receipt
    if (!owned || owned.namespace !== namespace || owned.name !== name || owned.uid !== uid) {
      throw new Forbidden('Deletion requires the UID receipt of the disposable Machine created in this approved run')
    }
  }
  async function observe (namespace, name, uid) {
    approvedDeletion(namespace, name, uid)
    await verify(namespace, name, 'delete')
    const machine = await fresh(namespace, name)
    if (!machine) {
      if (development) {
        run.mark('Machine', name, { apiAbsentAt: new Date().toISOString() })
      }
      return { phase: 'api-absent', runtimeCleanupVerified: false }
    }
    // eslint-disable-next-line security/detect-object-injection -- fixed backend annotation key
    if (machine.metadata.uid !== uid || machine.metadata.annotations?.[provenanceKey] !== gate.testId) {
      throw new Conflict('Machine UID/provenance mismatch; this resource must not be deleted')
    }
    return { phase: machine.metadata.deletionTimestamp ? 'deleting' : 'present', machine, runtimeCleanupVerified: false }
  }
  async function remove (namespace, name, identity) {
    approvedDeletion(namespace, name, identity?.uid)
    if (!text(identity?.resourceVersion) || inFlight) {
      throw new Conflict('A fresh reviewed resourceVersion is required and no lifecycle request may be in progress')
    }
    inFlight = true
    try {
      const result = await observe(namespace, name, identity.uid)
      if (result.phase !== 'present') {
        return result
      }
      if (result.machine.metadata.resourceVersion !== identity.resourceVersion) {
        throw new Conflict('Machine changed since review. Reload and confirm again')
      }
      if (development) {
        const entry = run.resources().find(r => r.kind === 'Machine' && r.name === name)
        if (entry.deleteAttemptedAt) {
          throw new Conflict('Deletion was already attempted. Observe the resource before operator investigation; no retry is permitted')
        }
        run.mark('Machine', name, { deleteAttemptedAt: new Date().toISOString(), deleteResourceVersion: identity.resourceVersion })
      }
      try {
        await writer['compute.ironcore.dev'].machines.deleteApproved(namespace, name, identity.uid, identity.resourceVersion)
      } catch (err) {
        const code = err.statusCode ?? err.response?.statusCode
        if (development && [400, 403, 409, 422].includes(code)) {
          run.mark('Machine', name, { deleteAttemptedAt: null, deleteRejection: { code, resourceVersion: identity.resourceVersion } })
        }
        throw apiFailure(err, 'Machine DELETE', true)
      }
      return { phase: 'deletion-requested', runtimeCleanupVerified: false }
    } finally {
      inFlight = false
    }
  }
  function nextName () {
    return development ? gate.development.names.find(name => !run.attempted('Machine', name)) ?? gate.development.names[0] : gate.machine.name
  }
  function capability () {
    if (!enabled) {
      return { enabled: false }
    }
    const result = { enabled: true, machine: { namespace: gate.machine.namespace, name: nextName() }, created: receipt }
    if (development) {
      Object.assign(result, { development: true, resources: run.resources() })
    }
    return result
  }
  return {
    validate,
    create,
    observe,
    remove,
    run,
    verifyResource: (namespace, name, verb, kind) => {
      if (!development || !['get', 'create', 'patch', 'delete'].includes(verb)) {
        throw new Forbidden('Local resource development mode is disabled')
      }
      return verify(namespace, name, verb, kind)
    },
    proposal: namespace => machineProposal(namespace, enabled && namespace === gate.machine.namespace ? nextName() : undefined),
    capability,
  }
}
