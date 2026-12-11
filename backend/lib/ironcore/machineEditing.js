// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from 'node:util'
import {
  load,
  JSON_SCHEMA,
} from 'js-yaml'
import httpErrors from 'http-errors'
import { hasAuthorization } from '../services/authorization.js'

const { Forbidden, Conflict, BadRequest, UnprocessableEntity, ServiceUnavailable } = httpErrors
const version = 'compute.ironcore.dev/v1alpha1'

// Power is mutable in IronCore. Other configuration is outside milestone 7A.
export function editableMachine (machine) {
  const { name, namespace, uid, resourceVersion } = machine.metadata ?? {}
  return { apiVersion: machine.apiVersion, kind: machine.kind, metadata: { name, namespace, uid, resourceVersion }, spec: machine.spec }
}

export async function authorizeMachineEditing (client, namespace, name) {
  for (const verb of ['get', 'patch']) {
    let allowed
    try {
      allowed = await hasAuthorization({ client }, { resourceAttributes: { group: 'compute.ironcore.dev', resource: 'machines', verb, namespace, name } })
    } catch {
      throw new ServiceUnavailable('Machine editing authorization is unavailable')
    }
    if (!allowed) {
      throw new Forbidden('Machine validation requires effective get and patch permission')
    }
  }
}

export async function loadEditableMachine (client, namespace, name) {
  await authorizeMachineEditing(client, namespace, name)
  let machine
  try {
    machine = await client['compute.ironcore.dev'].machines.get(namespace, name)
  } catch (err) {
    if ([403, 404].includes(err.statusCode)) {
      throw httpErrors(err.statusCode, 'Machine edit resource unavailable')
    }
    throw new ServiceUnavailable('Machine edit resource API is unavailable')
  }
  if (machine.apiVersion !== version || machine.kind !== 'Machine' || machine.metadata?.name !== name || machine.metadata?.namespace !== namespace || !machine.metadata?.uid || !machine.metadata?.resourceVersion) {
    throw new ServiceUnavailable('The API returned an invalid Machine identity')
  }
  if (machine.metadata.deletionTimestamp) {
    throw new Conflict('This Machine is being deleted')
  }
  return editableMachine(machine)
}

async function checkedProposal (client, namespace, name, yaml) {
  if (typeof yaml !== 'string' || !yaml.trim()) {
    throw new BadRequest('Provide one Machine YAML document')
  }
  let proposed
  try {
    proposed = load(yaml, { schema: JSON_SCHEMA })
  } catch (err) {
    throw new BadRequest('Invalid YAML: ' + err.message)
  }
  if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) {
    throw new BadRequest('Provide one Machine YAML object')
  }
  const current = await loadEditableMachine(client, namespace, name)
  if (proposed.apiVersion !== version || proposed.kind !== 'Machine' || proposed.metadata?.name !== name || proposed.metadata?.namespace !== namespace || proposed.metadata?.uid !== current.metadata.uid) {
    throw new Forbidden('Machine resource identity must remain unchanged')
  }
  if (proposed.metadata?.resourceVersion !== current.metadata.resourceVersion) {
    throw new Conflict('The Machine changed. Cancel and reload before validating again')
  }
  const expected = { ...current, spec: { ...current.spec, power: proposed.spec?.power } }
  if (!isDeepStrictEqual(proposed, expected)) {
    throw new Forbidden('Only spec.power may change; status, server metadata and all other fields are protected')
  }
  if (!['On', 'Off'].includes(proposed.spec.power)) {
    throw new UnprocessableEntity('spec.power must be On or Off')
  }
  return { current, proposed }
}

export async function validateMachineYaml (client, namespace, name, yaml) {
  const { current, proposed } = await checkedProposal(client, namespace, name, yaml)
  // Never forward browser bodies/options. Always use a fixed dry-run patch with
  // a resourceVersion precondition, through Gardener's existing Kubernetes client.
  try {
    await client['compute.ironcore.dev'].machines.dryRunPower(namespace, name, current.metadata.resourceVersion, proposed.spec.power)
  } catch (err) {
    const code = err.statusCode ?? err.response?.statusCode
    if ([400, 403, 404, 409, 422].includes(code)) {
      const status = err.body ?? err.response?.body
      throw httpErrors(code, typeof status?.message === 'string' ? status.message : 'Machine API rejected the server-side dry-run (' + code + ')')
    }
    throw new ServiceUnavailable('Machine server-side dry-run unavailable; no changes were saved')
  }
  return { validated: true, dryRun: 'All', persisted: false, unchanged: proposed.spec.power === current.spec.power, resourceVersion: current.metadata.resourceVersion }
}

export function assertPersistenceScope (gate, namespace, name, uid) {
  if (gate?.enabled !== true || typeof namespace !== 'string' || !namespace || typeof name !== 'string' || !name || gate.machine?.namespace !== namespace || gate.machine?.name !== name || typeof gate.machine?.uid !== 'string' || !gate.machine.uid || (uid !== undefined && gate.machine.uid !== uid)) {
    throw new Forbidden('Machine persistence is disabled or this Local Machine is not approved')
  }
}

export async function saveMachineYaml (client, namespace, name, yaml, gate) {
  assertPersistenceScope(gate, namespace, name)
  const initial = await checkedProposal(client, namespace, name, yaml)
  assertPersistenceScope(gate, namespace, name, initial.current.metadata.uid)
  if (initial.proposed.spec.power === initial.current.spec.power) {
    throw new BadRequest('No Machine power change to save')
  }
  // Earlier validation is never a write grant. Run admission again, then repeat
  // authorization and the complete proposal/identity check immediately before PATCH.
  await validateMachineYaml(client, namespace, name, yaml)
  const { current, proposed } = await checkedProposal(client, namespace, name, yaml)
  assertPersistenceScope(gate, namespace, name, current.metadata.uid)
  try {
    await client['compute.ironcore.dev'].machines.persistPower(namespace, name, current.metadata.uid, current.metadata.resourceVersion, proposed.spec.power)
  } catch (err) {
    const code = err.statusCode ?? err.response?.statusCode
    if ([400, 403, 404, 409, 422].includes(code)) {
      const status = err.body ?? err.response?.body
      throw httpErrors(code, typeof status?.message === 'string' ? status.message : 'Machine API rejected Save (' + code + ')')
    }
    throw new ServiceUnavailable('Machine Save outcome is unknown. Reload the actual resource before any further Save; the write was not retried')
  }
  return { persisted: true }
}
