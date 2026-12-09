// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { mix } from 'mixwith'
import assert from 'node:assert/strict'
import { IronCoreCompute } from '../groups.js'
import { NamespaceScoped, ClusterScoped, Readable, Observable } from '../mixins.js'
import { http } from '../symbols.js'
import { namespaceScopedUrl } from '../util.js'
import { ApprovedLifecycle } from './IronCoreLifecycle.js'

// Delegate to the original Gardener merge-patch implementation without adding
// Writable to Machine. No ordinary create/update/patch/delete method is exposed.
const mergePatch = NamespaceScoped.Writable(IronCoreCompute).prototype.mergePatch
const create = NamespaceScoped.Creatable(IronCoreCompute).prototype.create
const jsonPatch = NamespaceScoped.Writable(IronCoreCompute).prototype.jsonPatch

// Only Machine gains Gardener read-only observation for the isolated Local proof.
class Machine extends mix(IronCoreCompute).with(NamespaceScoped, Readable, Observable, ApprovedLifecycle) {
  dryRunCreate (namespace, proposal) {
    return create.call(this, namespace, proposal, { dryRun: 'All' })
  }

  createApproved (namespace, proposal) {
    return create.call(this, namespace, proposal)
  }

  deleteApproved (namespace, name, uid, resourceVersion) {
    for (const value of [namespace, name, uid, resourceVersion]) {
      assert.ok(typeof value === 'string' && value.length)
    }
    // Existing Gardener transport/URL helper, with the required atomic preconditions.
    // The generic Writable delete method cannot send a DeleteOptions body.
    return this[http.request](namespaceScopedUrl(this.constructor.names, namespace, name), {
      method: 'delete',
      endStream: false, // Keep the HTTP/2 request writable for DeleteOptions.
      json: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid, resourceVersion }, propagationPolicy: 'Background' },
    })
  }

  persistPower (namespace, name, uid, resourceVersion, power) {
    assert.equal(typeof uid, 'string')
    assert.ok(uid.length)
    assert.equal(typeof resourceVersion, 'string')
    assert.ok(resourceVersion.length)
    assert.ok(['On', 'Off'].includes(power))
    return jsonPatch.call(this, namespace, name, [
      { op: 'test', path: '/metadata/uid', value: uid },
      { op: 'test', path: '/metadata/resourceVersion', value: resourceVersion },
      { op: 'replace', path: '/spec/power', value: power },
    ])
  }

  dryRunPower (namespace, name, resourceVersion, power) {
    assert.equal(typeof resourceVersion, 'string')
    assert.ok(resourceVersion.length)
    assert.ok(['On', 'Off'].includes(power))
    return mergePatch.call(this, namespace, name, {
      metadata: { resourceVersion },
      spec: { power },
    }, { dryRun: 'All' })
  }

  static get names () {
    return { plural: 'machines', singular: 'machine', kind: 'Machine' }
  }
}

class MachineClass extends mix(IronCoreCompute).with(ClusterScoped, Readable) {
  static get names () {
    return { plural: 'machineclasses', singular: 'machineclass', kind: 'MachineClass' }
  }
}

class MachinePool extends mix(IronCoreCompute).with(ClusterScoped, Readable) {
  static get names () {
    return { plural: 'machinepools', singular: 'machinepool', kind: 'MachinePool' }
  }
}

export default { Machine, MachineClass, MachinePool }
