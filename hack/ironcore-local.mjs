// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from 'node:crypto'
import {
  mkdtempSync,
  writeFileSync,
  chmodSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  spawn,
  execFileSync,
} from 'node:child_process'
import assert from 'node:assert/strict'
import { loginKeyFile } from './ironcore-login-key.mjs'

// Developer mode is the standard. The persistent dev directory is used when
// writer.json exists there; otherwise falls back to viewer-only mode.
const devDir = join(homedir(), '.config/ironcore-dashboard/development-20261109')
const writerFile = join(devDir, 'writer.json')
const readerFile = join(devDir, 'reader.json')
const devBackendFile = join(devDir, 'backend.json')
const developerMode = existsSync(writerFile) && existsSync(readerFile) && existsSync(devBackendFile)

// This launcher never installs or changes Kubernetes resources.
const context = 'kind-ironcore-in-a-box'
const raw = execFileSync('kubectl', ['--context', context, 'config', 'view', '--minify', '--raw', '-o', 'json'], { encoding: 'utf8' })
const kubeconfig = JSON.parse(raw)
assert.equal(kubeconfig['current-context'], context)
const server = kubeconfig.clusters[0].cluster.server
assert.equal(new URL(server).hostname, '127.0.0.1', 'Refusing a remote Kubernetes endpoint')
assert.equal(new URL(server).protocol, 'https:')
assert.ok(!kubeconfig.clusters[0].cluster['insecure-skip-tls-verify'])
assert.ok(kubeconfig.users[0].user['client-certificate-data'] && kubeconfig.users[0].user['client-key-data'])

let cleanupDir = null
let kubeFile, configFile

if (developerMode) {
  // Use the persistent developer config and reader identity directly.
  kubeFile = readerFile
  configFile = devBackendFile
  console.log('Local backend: http://127.0.0.1:3031 (developer mode)')
} else {
  // Viewer-only fallback: build a temporary config from the operator kubeconfig.
  const directory = mkdtempSync(join(tmpdir(), 'ironcore-local-'))
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  chmodSync(directory, 0o700)
  cleanupDir = directory
  kubeFile = join(directory, 'kubeconfig.json')
  configFile = join(directory, 'backend.json')
  const keyFile = loginKeyFile('local')
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  writeFileSync(kubeFile, raw, { mode: 0o600 })
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  writeFileSync(configFile, JSON.stringify({
    host: '127.0.0.1',
    port: 3031,
    metricsHost: '127.0.0.1',
    metricsPort: 9051,
    apiServerUrl: server,
    sessionSecret: randomBytes(64).toString('base64'),
    logLevel: 'info',
    logHttpRequestBody: false,
    websocketAllowedOrigins: ['http://127.0.0.1:8446'],
    ironcoreLocal: {
      enabled: true,
      namespaces: ['default', 'kube-public'],
      origins: ['http://127.0.0.1:8446', 'http://127.0.0.1:3031'],
      loginKeyFile: keyFile,
    },
  }), { mode: 0o600 })
  console.log('Local backend: http://127.0.0.1:3031 (viewer mode — run ironcore-local-developer.mjs renew to enable developer mode)')
  console.log('Local login key file (0600): ' + keyFile)
}
console.log('Frontend: yarn workspace @gardener-dashboard/frontend serve --mode ironcore-local')

const env = {
  PATH: process.env.PATH,
  LANG: process.env.LANG,
  NODE_OPTIONS: process.env.NODE_OPTIONS,
  NODE_ENV: 'development',
  KUBECONFIG: kubeFile,
  GARDENER_CONFIG: configFile,
}
const child = spawn(process.execPath, ['backend/server.js'], { env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
child.on('exit', code => {
  if (cleanupDir) {
    rmSync(cleanupDir, { recursive: true, force: true })
  }
  process.exitCode = code ?? 1
})
