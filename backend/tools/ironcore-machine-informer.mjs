// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
// One bounded, read-only Local proof. No Dev startup or resource mutation.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import kubeClient from '@gardener-dashboard/kube-client'
import kubeConfig from '@gardener-dashboard/kube-config'
import request from '@gardener-dashboard/request'
import { globalLogger } from '@gardener-dashboard/logger'
import { createLocalMachineInformer } from '../lib/ironcore/localMachineInformer.js'

globalLogger.setLogLevel('error')
globalLogger.setLogHttpRequestBody(false)
const raw = execFileSync('kubectl', ['--context', 'kind-ironcore-in-a-box', 'config', 'view', '--minify', '--raw', '-o', 'json'], { encoding: 'utf8' })
let requests = 0
const agent = new request.Agent()
const client = kubeClient.createConfiguredClient(kubeConfig.fromKubeconfig(kubeConfig.parseKubeconfig(raw)), { agent, requestTimeout: 10000, hooks: { beforeRequest: [() => requests++] } })
assert.equal(client.cluster.server.hostname, '127.0.0.1')
const api = client['compute.ironcore.dev'].machines
const watchList = api.watchList.bind(api)
let dropped = false
// Drop only this proof's first client-side stream; never change the API server.
api.watchList = async (...args) => {
  const response = await watchList(...args)
  if (!dropped) {
    dropped = true
    setTimeout(() => response.destroy(new Error('bounded Local proof connection loss')), 300)
  }
  return response
}
const scope = new AbortController()
const proof = createLocalMachineInformer({ client, namespace: 'default', signal: scope.signal })
let syncs = 0
const events = []
let initialResolve, reconnectResolve
const initial = new Promise(resolve => {
  initialResolve = resolve
})
const reconnected = new Promise(resolve => {
  reconnectResolve = resolve
})
const dispose = proof.subscribe(({ type }) => {
  if (events.length < 30) {
    events.push(type)
  }
  if (type === 'sync') {
    syncs++
    if (syncs === 1) {
      initialResolve()
    } else {
      reconnectResolve()
    }
  }
})
const deadline = setTimeout(() => scope.abort(), 20000)
const onSignal = () => scope.abort()
process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal)
try {
  const start = performance.now()
  proof.start()
  await Promise.race([initial, new Promise((resolve, reject) => scope.signal.addEventListener('abort', () => reject(new Error('Local proof deadline')), { once: true }))])
  const initialMs = performance.now() - start
  const initialRequests = requests
  const snapshots = []
  for (let i = 0; i < 3; i++) {
    const before = requests; const started = performance.now()
    const objects = await proof.snapshot()
    snapshots.push({ ms: Math.round((performance.now() - started) * 100) / 100, items: objects.length, requests: requests - before })
  }
  await Promise.race([reconnected, new Promise((resolve, reject) => scope.signal.addEventListener('abort', () => reject(new Error('Local proof deadline')), { once: true }))])
  const fresh = await proof.snapshot()
  assert.ok(events.includes('invalidate'))
  assert.ok(proof.stats.list >= 2 && proof.stats.watch >= 2)
  const reconnect = { items: fresh.length, requests, ...proof.stats }
  dispose()
  const notifications = events.length
  proof.close()
  const atClose = requests
  await new Promise(resolve => setTimeout(resolve, 1200))
  assert.equal(proof.ready, false)
  assert.equal(events.length, notifications)
  assert.equal(requests, atClose)
  const receipt = { verifiedAt: new Date().toISOString(), target: 'local', namespace: 'default', initialMs: Math.round(initialMs * 100) / 100, initialRequests, snapshots, reconnect, disposed: true, readyAfterClose: proof.ready, requestsAfterClose: requests - atClose, events, limitation: 'Live stream loss/relist verified; updates/deletes/410 covered with controlled streams, no cluster mutations' }
  // Operator-controlled output, not an HTTP input; receipt has no resource data.
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted CLI output path
  writeFileSync(process.argv[2] ?? '/tmp/ironcore-local-informer.json', JSON.stringify(receipt, null, 2) + '\n')
  process.stdout.write(JSON.stringify(receipt) + '\n')
} finally {
  clearTimeout(deadline)
  proof.close()
  agent.destroy()
  process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal)
}
