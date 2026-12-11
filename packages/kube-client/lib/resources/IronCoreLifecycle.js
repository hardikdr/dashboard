// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { Mixin } from 'mixwith'
import { NamespaceScoped } from '../mixins.js'
import { http } from '../symbols.js'
import { namespaceScopedUrl } from '../util.js'

// This transport seam exposes only approved operations, not generic Writable.
// Backend services own authorization, ownership and API-spec validation.
export const ApprovedLifecycle = Mixin(Super => class extends Super {
  dryRunCreate (namespace, proposal) {
    return NamespaceScoped.Creatable(Super).prototype.create.call(this, namespace, proposal, { dryRun: 'All' })
  }

  createApproved (namespace, proposal) {
    return NamespaceScoped.Creatable(Super).prototype.create.call(this, namespace, proposal)
  }

  deleteApproved (namespace, name, uid, resourceVersion) {
    for (const value of [namespace, name, uid, resourceVersion]) assert.ok(typeof value === 'string' && value.length)
    return this[http.request](namespaceScopedUrl(this.constructor.names, namespace, name), {
      method: 'delete',
      endStream: false,
      json: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid, resourceVersion }, propagationPolicy: 'Background' },
    })
  }

  patchApprovedSpec (namespace, name, uid, resourceVersion, changes, dryRun = false) {
    for (const value of [namespace, name, uid, resourceVersion]) assert.ok(typeof value === 'string' && value.length)
    const fields = new Map([['Machine', ['networkInterfaces', 'volumes']], ['NetworkInterface', ['ips']], ['Volume', ['resources']]])
    const allowed = fields.get(this.constructor.names.kind)
    assert.ok(Object.keys(changes).length > 0 && Object.keys(changes).every(key => allowed?.includes(key)))
    const patch = [
      { op: 'test', path: '/metadata/uid', value: uid },
      { op: 'test', path: '/metadata/resourceVersion', value: resourceVersion },
      ...Object.entries(changes).map(([key, value]) => ({ op: 'add', path: '/spec/' + key, value })),
    ]
    return NamespaceScoped.Writable(Super).prototype.jsonPatch.call(this, namespace, name, patch, dryRun ? { dryRun: 'All' } : {})
  }
})
