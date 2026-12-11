// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  constants,
  mkdirSync,
  lstatSync,
  writeFileSync,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Launcher-only local key storage. Never accepts browser input or logs keys.
export function loginKeyFile (target, directory = join(homedir(), '.config', 'ironcore-dashboard')) {
  assert.ok(['local', 'dev'].includes(target))
  // All paths are operator-local launcher configuration, never request input.
  /* eslint-disable security/detect-non-literal-fs-filename */
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const folder = lstatSync(directory)
  assert.ok(folder.isDirectory() && folder.uid === process.getuid() && !(folder.mode & 0o077), 'Login key directory must be owned by you and private (0700)')
  const path = join(directory, target + '-login-key')
  try {
    writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  } catch (err) {
    if (err.code !== 'EEXIST') {
      throw err
    }
  }
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(file)
    assert.ok(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077), 'Login key must be owned by you and private (0600)')
    assert.match(readFileSync(file, 'utf8').trim(), /^[a-f0-9]{64}$/, 'Login key must contain 32 random bytes encoded as hex')
  } finally {
    closeSync(file)
  }
  /* eslint-enable security/detect-non-literal-fs-filename */
  return path
}
