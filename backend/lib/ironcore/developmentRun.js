// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import {
  dirname,
  isAbsolute,
} from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readFileSync,
  openSync,
  writeFileSync,
  fsyncSync,
  closeSync,
  renameSync,
  unlinkSync,
} from 'node:fs'

// Trusted backend configuration only. Receipts originate exclusively in an
// acknowledged CREATE response; matching object names/annotations never adopt.
export function createDevelopmentRun (gate) {
  const path = gate.recordFile
  assert.ok(isAbsolute(path), 'An absolute development record path is required')
  const check = filename => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- backend-owned paths
    const stat = lstatSync(filename)
    assert.ok(!stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0, 'Development records must be private and owned by the backend user')
  }
  check(dirname(path))
  const scope = { server: gate.server, clusterUID: gate.clusterUID, namespaceUID: gate.namespaceUID, namespace: gate.machine.namespace, testId: gate.testId, names: gate.development.names }
  const empty = () => ({ version: 1, scope, resources: [] })
  const read = () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup path
    if (!existsSync(path)) {
      return empty()
    }
    check(path)
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup path
    const record = JSON.parse(readFileSync(path, 'utf8'))
    assert.ok(record.version === 1 && isDeepStrictEqual(record.scope, scope) && Array.isArray(record.resources), 'Development record scope differs from configuration')
    return record
  }
  read()
  function change (edit) {
    // An exclusive short-lived lock prevents two backend processes from racing.
    // A stale lock fails closed and requires operator inspection, never takeover.
    const lock = path + '.lock'
    const temp = path + '.' + randomUUID()
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- private backend paths
    const fd = openSync(lock, 'wx', 0o600)
    try {
      const record = read()
      edit(record)
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const out = openSync(temp, 'wx', 0o600)
      try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- private open file descriptor
        writeFileSync(out, JSON.stringify(record, null, 2) + '\n')
        fsyncSync(out)
      } finally {
        closeSync(out)
      }
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      renameSync(temp, path)
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const directory = openSync(dirname(path), 'r')
      try {
        fsyncSync(directory)
      } finally {
        closeSync(directory)
      }
    } finally {
      closeSync(fd)
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      unlinkSync(lock)
    }
  }
  const find = (record, kind, name) => record.resources.find(r => r.kind === kind && r.name === name)
  return {
    resources: () => structuredClone(read().resources),
    attempted: (kind, name) => !!find(read(), kind, name),
    receipt: (kind, name) => find(read(), kind, name)?.receipt,
    attempt (kind, name) {
      change(record => {
        assert.ok(!find(record, kind, name), 'Creation was already attempted')
        record.resources.push({ kind, namespace: scope.namespace, name, attemptedAt: new Date().toISOString() })
      })
    },
    acknowledge (kind, name, uid) {
      change(record => {
        const entry = find(record, kind, name)
        assert.ok(entry && !entry.receipt && typeof uid === 'string' && uid)
        entry.receipt = { namespace: scope.namespace, kind, name, uid }
      })
    },
    mark (kind, name, details) {
      change(record => {
        const entry = find(record, kind, name)
        assert.ok(entry?.receipt)
        Object.assign(entry, details)
      })
    },
  }
}
