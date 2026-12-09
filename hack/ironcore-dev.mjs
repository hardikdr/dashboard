// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs'
import {
  tmpdir,
  homedir,
} from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { loginKeyFile } from './ironcore-login-key.mjs'

// Uses the prepared viewer file in place. Never copies Kubernetes credentials.
const identity = process.argv[2]
assert.ok(identity, 'Usage: yarn node hack/ironcore-dev.mjs gardener.cloud:viewer:YOUR_IDENTITY')
assert.match(identity, /^gardener\.cloud:viewer:[^\s]+$/)

// Load dev target config from the gitignored local file (copy from .example to configure).
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const devTargetConfigFile = join(repoRoot, 'hack', 'ironcore-dev-target.json')
const exampleFile = devTargetConfigFile + '.example'
assert.ok(existsSync(devTargetConfigFile), `Dev target config not found: ${devTargetConfigFile}\nCopy ${exampleFile} and fill in your cluster details.`)
// eslint-disable-next-line security/detect-non-literal-fs-filename
const devTarget = JSON.parse(readFileSync(devTargetConfigFile, 'utf8'))

const kubeFile = join(homedir(), '.kube', 'ironcore-landscape', 'dev.yaml')
const directory = mkdtempSync(join(tmpdir(), 'ironcore-dev-'))
const keyFile = loginKeyFile('dev')
const configFile = join(directory, 'backend.json')
// Generated private runtime paths, never supplied by a browser.
// eslint-disable-next-line security/detect-non-literal-fs-filename
writeFileSync(configFile, JSON.stringify({
  host: '127.0.0.1',
  port: 3032,
  metricsHost: '127.0.0.1',
  metricsPort: 9052,
  apiServerUrl: devTarget.server,
  sessionSecret: randomBytes(64).toString('base64'),
  logLevel: 'info',
  logHttpRequestBody: false,
  websocketAllowedOrigins: ['http://127.0.0.1:8447'],
  ironcoreLocal: {
    enabled: true,
    target: 'dev',
    identity,
    viewerKubeconfigFile: kubeFile,
    devTargetConfigFile,
    namespaces: [devTarget.namespace],
    origins: ['http://127.0.0.1:8447', 'http://127.0.0.1:3032'],
    loginKeyFile: keyFile,
  },
}), { mode: 0o600 })
console.log('Dev viewer backend: http://127.0.0.1:3032 · Zone ' + devTarget.zone + ' · namespace ' + devTarget.namespace)
console.log('Local login key file (0600): ' + keyFile)
console.log('Frontend: IRONCORE_BACKEND_PORT=3032 yarn workspace @gardener-dashboard/frontend serve --mode ironcore-local')
const child = spawn(process.execPath, ['backend/server.js'], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG, NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_ENV: 'development', KUBECONFIG: kubeFile, GARDENER_CONFIG: configFile },
  stdio: 'inherit',
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
child.on('exit', code => {
  // Generated temporary directory; never request input.

  rmSync(directory, { recursive: true, force: true })
  process.exitCode = code ?? 1
})
