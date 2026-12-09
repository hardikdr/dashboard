// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import express from 'express'
import cookieParser from 'cookie-parser'
import { createServer } from 'node:http'
import request from 'supertest'
import {
  createLocalBoundary,
  targets,
} from '../lib/ironcore/local.js'

const testDevTarget = {
  server: 'https://api.dev-cluster.example.com',
  context: 'garden-example--dev-cluster-external',
  zone: 'dev-zone',
  namespace: 'dev-namespace',
  gardenClusterIdentity: 'example-landscape',
  shootName: 'dev-cluster',
  shootNamespace: 'garden-example',
  title: 'Dev · dev-zone',
}
const devTarget = { id: 'dev', title: testDevTarget.title, context: testDevTarget.context, zone: testDevTarget.zone, enabled: true }
const secret = 'shared-test-secret-with-at-least-64-characters-abcdefghijklmnopqrstuv'
const localKey = 'local-login-key-with-at-least-32-characters'
const devKey = 'dev-login-key-with-at-least-32-characters'
let instances
beforeEach(async () => {
  instances = []
  for (const target of [targets.local, devTarget]) {
    const local = target === targets.local
    const origin = local ? 'http://127.0.0.1:8446' : 'http://127.0.0.1:8447'
    const client = { cluster: { server: new URL(local ? 'https://127.0.0.1:6443' : testDevTarget.server), insecureSkipTlsVerify: false } }
    const getClient = vi.fn().mockResolvedValue(client)
    const boundary = createLocalBoundary({
      target,
      devTargetConfig: local ? undefined : testDevTarget,
      client: local ? client : undefined,
      getClient: local ? undefined : getClient,
      identity: local ? 'local-developer' : 'gardener.cloud:viewer:approved@example.org',
      sessionSecrets: [secret],
      loginSecret: local ? localKey : devKey,
      namespaces: [local ? 'default' : testDevTarget.namespace],
      origins: [origin],
      server: local ? client.cluster.server.href : testDevTarget.server,
      host: '127.0.0.1',
    })
    const app = express()
    app.use('/auth', boundary.authRouter)
    app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
    app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
    const server = createServer(app)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    instances.push({ server, target, origin, getClient, boundary })
  }
})
afterEach(async () => {
  await Promise.all(instances.map(({ server }) => new Promise(resolve => server.close(resolve))))
})
function send (instance, method, path) {
  return request(instance.server)[method](path).set('Host', new URL(instance.origin).host).set('X-Requested-With', 'XMLHttpRequest')
}
async function login (instance, key) {
  const response = await send(instance, 'post', '/auth/local/session').set('Origin', instance.origin).send({ key }).expect(200)
  expect(response.headers['set-cookie'][0]).toContain('HttpOnly')
  expect(response.headers['set-cookie'][0]).toContain('SameSite=Strict')
  return response.headers['set-cookie'][0].split(';')[0]
}
it('isolates login keys and cookies even with identical signing secrets and port-shared browser cookies', async () => {
  const [local, dev] = instances
  await send(local, 'post', '/auth/local/session').send({ key: devKey }).expect(401)
  await send(dev, 'post', '/auth/local/session').send({ key: localKey }).expect(401)
  const localCookie = await login(local, localKey)
  const devCookie = await login(dev, devKey)
  for (const [destination, sourceCookie, ownCookie] of [[dev, localCookie, devCookie], [local, devCookie, localCookie]]) {
    await send(destination, 'get', '/api/ironcore/target').set('Cookie', sourceCookie).expect(401)
    const renamed = ownCookie.split('=')[0] + '=' + sourceCookie.split('=')[1]
    await send(destination, 'get', '/api/ironcore/target').set('Cookie', renamed).expect(401)
    const result = await send(destination, 'get', '/api/ironcore/target').set('Cookie', localCookie + '; ' + devCookie).expect(200)
    expect(result.body.id).toBe(destination.target.id)
    expect(result.headers['cache-control']).toBe('no-store')
    expect(JSON.stringify(result.body)).not.toMatch(/https:|token|private-key|certificate-data|kubeconfig|login-key/)
    expect(destination.getClient).not.toHaveBeenCalled()
  }
})
it('rejects cross-origin, wrong-target, arbitrary target and write requests before acquiring any credential provider', async () => {
  for (const instance of instances) {
    const cookie = await login(instance, instance.target === targets.local ? localKey : devKey)
    const other = instances.find(candidate => candidate !== instance)
    await send(instance, 'get', '/api/ironcore/target').set('Origin', other.origin).set('Cookie', cookie).expect(403)
    for (const target of [other.target.id, 'dev-zone', 'arbitrary']) {
      for (const suffix of ['/machineclasses', '/machinepools', '/namespaces/default/machines', '/namespaces/default/networkinterfaces', '/namespaces/default/networks']) {
        await send(instance, 'get', '/api/ironcore/targets/' + target + suffix).set('Cookie', cookie).expect(404)
      }
    }
    for (const method of ['post', 'put', 'patch', 'delete']) {
      await send(instance, method, '/api/ironcore/targets/' + instance.target.id + '/machinepools').set('Cookie', cookie).expect(405)
    }
    expect(instance.getClient).not.toHaveBeenCalled()
    expect(instance.boundary.measurements).toEqual({ list: 0, get: 0, succeeded: 0, failed: 0 })
  }
})
