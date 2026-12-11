// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  mkdtempSync,
  readFileSync,
  statSync,
  chmodSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterEach,
  beforeEach,
  expect,
  it,
} from 'vitest'
import { loginKeyFile } from '../../ironcore-login-key.mjs'

let directory
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'ironcore-login-test-'))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('keeps the same private key across launcher runs and separates targets', () => {
  const path = loginKeyFile('dev', directory)
  const key = readFileSync(path, 'utf8')
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  expect(statSync(path).mode & 0o777).toBe(0o600)
  expect(loginKeyFile('dev', directory)).toBe(path)
  expect(readFileSync(path, 'utf8')).toBe(key)
  expect(readFileSync(loginKeyFile('local', directory), 'utf8')).not.toBe(key)
})
it('rejects a public directory or key without silently replacing it', () => {
  const path = loginKeyFile('dev', directory)
  chmodSync(path, 0o644)
  expect(() => loginKeyFile('dev', directory)).toThrow('private (0600)')
  chmodSync(directory, 0o755)
  expect(() => loginKeyFile('dev', directory)).toThrow('private (0700)')
})
it('rejects symlinked key files', () => {
  const source = join(directory, 'source')
  writeFileSync(source, 'a'.repeat(64), { mode: 0o600 })
  symlinkSync(source, join(directory, 'dev-login-key'))
  expect(() => loginKeyFile('dev', directory)).toThrow()
})
it('rejects weak existing keys and unsupported targets', () => {
  writeFileSync(join(directory, 'dev-login-key'), 'too-short', { mode: 0o600 })
  expect(() => loginKeyFile('dev', directory)).toThrow('32 random bytes')
  expect(() => loginKeyFile('other', directory)).toThrow()
})
