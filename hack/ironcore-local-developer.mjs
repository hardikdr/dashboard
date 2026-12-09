// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import {
  createHash,
  X509Certificate,
} from 'node:crypto'
import {
  localDeveloper,
  privateFile,
} from './local-dashboard/internal/localDeveloper.mjs'

// Explicit operator config and exact current context; no inherited kubectl target,
// credential plugins, proxy, remote endpoint or administrator backend fallback.
const [action, configFile, directory] = process.argv.slice(2)
assert.ok(['provision', 'renew'].includes(action) && configFile && directory, 'Usage: node hack/ironcore-local-developer.mjs provision|renew PRIVATE_CONFIG PRIVATE_DIRECTORY')
privateFile(configFile)
// eslint-disable-next-line security/detect-non-literal-fs-filename -- explicit private operator configuration
const settings = JSON.parse(readFileSync(configFile, 'utf8'))
privateFile(settings.readerFile)
// eslint-disable-next-line security/detect-non-literal-fs-filename -- verified private operator reader, never browser input
const config = JSON.parse(readFileSync(settings.readerFile, 'utf8'))
assert.equal(config['current-context'], 'kind-ironcore-in-a-box')
const context = config.contexts.find(c => c.name === config['current-context']).context
const cluster = config.clusters.find(c => c.name === context.cluster).cluster
const user = config.users.find(u => u.name === context.user).user
assert.ok(Object.keys(cluster).every(key => ['server', 'certificate-authority-data'].includes(key)))
assert.ok(Object.keys(user).every(key => ['client-certificate-data', 'client-key-data'].includes(key)))
assert.equal(cluster.server, settings.scope.server)
assert.ok(new URL(cluster.server).hostname === '127.0.0.1' && new URL(cluster.server).protocol === 'https:')
const ca = Buffer.from(cluster['certificate-authority-data'], 'base64')
assert.equal(createHash('sha256').update(new X509Certificate(ca).raw).digest('hex'), settings.caSHA256)
const cert = Buffer.from(user['client-certificate-data'], 'base64')
const key = Buffer.from(user['client-key-data'], 'base64')
const request = (path, method = 'GET', body) => new Promise((resolve, reject) => {
  assert.ok(path.startsWith('/api/') || path.startsWith('/apis/'))
  const req = httpsRequest(new URL(path, cluster.server), { method, ca, cert, key, rejectUnauthorized: true, timeout: 15000, headers: { 'Content-Type': 'application/json' } }, res => {
    let content = ''
    res.setEncoding('utf8'); res.on('data', chunk => {
      content += chunk
    }); res.on('error', reject)
    res.on('end', () => {
      if (res.statusCode >= 300) {
        reject(Object.assign(new Error('Local API rejected request (' + res.statusCode + ')'), { statusCode: res.statusCode })); return
      }
      try {
        resolve(JSON.parse(content))
      } catch (err) {
        reject(err)
      }
    })
  })
  req.on('timeout', () => req.destroy(new Error('Local API request timed out'))); req.on('error', reject)
  req.end(body === undefined ? undefined : JSON.stringify(body))
})
const result = await localDeveloper({ action, scope: settings.scope, cluster, request, directory })
console.log(JSON.stringify(result, null, 2))
