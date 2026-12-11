// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { createServer } from 'node:http'
import { dump } from 'js-yaml'
import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import {
  createLocalBoundary,
  targets,
} from '../lib/ironcore/local.js'
import { editableMachine } from '../lib/ironcore/machineEditing.js'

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

const path = '/api/ironcore/targets/local/namespaces/default/machines/real'
const key = 'test-local-key-with-at-least-32-characters'
let server, machine, resource, review, client, cookie
function send (method, url = path + '/validate') {
  return request(server)[method](url).set('Host', '127.0.0.1:8446').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie ?? '')
}
async function setup (target = targets.local, persistence) {
  const isDevTarget = target.id === 'dev'
  const boundary = createLocalBoundary({
    client: !isDevTarget ? client : undefined,
    getClient: isDevTarget ? vi.fn(() => client) : undefined,
    target,
    devTargetConfig: isDevTarget ? testDevTarget : undefined,
    persistence,
    persistenceClient: persistence?.enabled ? { ...client } : undefined,
    identity: isDevTarget ? 'gardener.cloud:viewer:test' : 'local-developer',
    sessionSecrets: ['test-session-secret-with-at-least-64-characters-abcdefghijklmopqrstuvwxyz'],
    loginSecret: key,
    namespaces: ['default'],
    origins: ['http://127.0.0.1:8446'],
    server: !isDevTarget ? 'https://127.0.0.1:52682' : testDevTarget.server,
    host: '127.0.0.1',
  })
  const app = express()
  app.use('/auth', boundary.authRouter)
  app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
  app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
  server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const login = await send('post', '/auth/local/session').send({ key }).expect(200)
  cookie = login.headers['set-cookie'][0].split(';')[0]
}
beforeEach(async () => {
  cookie = undefined
  machine = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { name: 'real', namespace: 'default', uid: 'uid', resourceVersion: '42', managedFields: [{ manager: 'controller' }], labels: { test: 'yes' } }, spec: { power: 'Off', machineClassRef: { name: 'small' }, futureField: { retained: true } }, status: { state: 'Running' } }
  resource = { get: vi.fn(async () => structuredClone(machine)), dryRunPower: vi.fn().mockResolvedValue(machine), persistPower: vi.fn().mockResolvedValue(machine) }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { cluster: { server: new URL('https://127.0.0.1:52682'), insecureSkipTlsVerify: false }, 'compute.ironcore.dev': { machines: resource }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  await setup()
})
afterEach(() => new Promise(resolve => server.close(resolve)))
function proposal (change = value => {
  value.spec.power = 'On'
}) {
  const value = structuredClone(editableMachine(machine))
  change(value)
  return { yaml: dump(value) }
}
it('loads only edit configuration and uses fresh named get/patch SSAR checks', async () => {
  const result = await send('get', path + '/edit').expect(200)
  expect(result.body).toEqual(editableMachine(machine))
  expect(result.body.status).toBeUndefined()
  expect(result.body.metadata.managedFields).toBeUndefined()
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toEqual(['get', 'patch'].map(verb => ({ group: 'compute.ironcore.dev', resource: 'machines', namespace: 'default', name: 'real', verb })))
})
it('uses fixed dryRun All and resourceVersion, without server-owned fields or mutation', async () => {
  const original = structuredClone(machine)
  const result = await send('post').send(proposal()).expect(200)
  expect(result.body).toMatchObject({ validated: true, persisted: false, dryRun: 'All', unchanged: false })
  expect(resource.dryRunPower).toHaveBeenCalledExactlyOnceWith('default', 'real', '42', 'On')
  expect(machine).toEqual(original)
})
it('validates unchanged configuration without persisting', async () => {
  const result = await send('post').send(proposal(() => {})).expect(200)
  expect(result.body.unchanged).toBe(true)
  expect(machine.spec.power).toBe('Off')
})
const protectedChanges = [
  value => {
    value.kind = 'Volume'
  },
  value => {
    value.apiVersion = 'v1'
  },
  value => {
    value.metadata.name = 'other'
  },
  value => {
    value.metadata.namespace = 'other'
  },
  value => {
    value.metadata.uid = 'other'
  },
  value => {
    value.metadata.labels = { admin: 'yes' }
  },
  value => {
    value.metadata.managedFields = []
  },
  value => {
    value.status = { state: 'Running' }
  },
  value => {
    value.spec.machineClassRef.name = 'large'
  },
  value => {
    delete value.spec.futureField
  },
  value => {
    value.spec.futureField.retained = false
  },
  value => {
    value.spec.networkInterfaces = []
  },
  value => {
    value.extra = true
  },
]
it.each(protectedChanges)('denies identity, server fields and non-allowed spec changes', async change => {
  await send('post').send(proposal(change)).expect(403)
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})
it.each(['', 'spec: [', '---\nkind: Machine\n---\nkind: Machine', 'kind: Machine\nkind: Volume', 'null', '[]'])('rejects malformed/empty/multiple/duplicate YAML: %s', async yaml => {
  await send('post').send({ yaml }).expect(400)
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})
it('rejects invalid power, stale versions, recreated and deleting Machines', async () => {
  await send('post').send(proposal(value => {
    value.spec.power = 'Restart'
  })).expect(422)
  await send('post').send(proposal(value => {
    value.metadata.resourceVersion = '41'
  })).expect(409)
  await send('post').send(proposal(value => {
    value.metadata.uid = 'old'
  })).expect(403)
  machine.metadata.deletionTimestamp = '2026-11-07T00:00:00Z'
  await send('post').send(proposal()).expect(409)
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})
it.each([400, 403, 404, 409, 422, 503])('presents API errors and never retries without dry-run: %s', async statusCode => {
  resource.dryRunPower.mockRejectedValue({ statusCode, body: { message: 'API field error' } })
  const result = await send('post').send(proposal()).expect(statusCode)
  expect(result.body.message).toContain(statusCode === 503 ? 'unavailable' : 'API field error')
  expect(resource.dryRunPower).toHaveBeenCalledTimes(1)
})
it('fails closed on RBAC denial or unavailable authorization', async () => {
  review.mockResolvedValue({ status: { allowed: false } })
  await send('post').send(proposal()).expect(403)
  await send('get', path + '/edit').expect(403)
  review.mockRejectedValue(new Error('unavailable'))
  await send('post').send(proposal()).expect(503)
  expect(resource.get).not.toHaveBeenCalled()
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})
it('enforces session, transport, target, namespace, resource and option restrictions', async () => {
  await send('post').set('Cookie', '').send(proposal()).expect(401)
  await send('post').set('Origin', 'https://attacker.example').send(proposal()).expect(403)
  for (const url of [path.replace('/local/', '/dev/') + '/validate', path.replace('/default/', '/other/') + '/validate', path + '/validate?dryRun=false']) {
    await send('post', url).send(proposal()).expect(403)
  }
  for (const url of [path.replace('/machines/', '/volumes/') + '/validate', path, path + '/status', path + '/validate/extra']) {
    await send('post', url).send(proposal()).expect(405)
  }
  for (const method of ['put', 'patch', 'delete']) {
    await send(method).send(proposal()).expect(405)
  }
  await send('post').send({ ...proposal(), dryRun: false }).expect(403)
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})
it('denies local and dev validation on the Dev backend before acquiring credentials', async () => {
  await new Promise(resolve => server.close(resolve))
  await setup(devTarget)
  await send('post').send(proposal()).expect(403)
  await send('post', path.replace('/local/', '/dev/') + '/validate').send(proposal()).expect(403)
  await send('get', path.replace('/local/', '/dev/') + '/edit').expect(403)
  expect(review).not.toHaveBeenCalled()
  expect(resource.get).not.toHaveBeenCalled()
  expect(resource.dryRunPower).not.toHaveBeenCalled()
})

async function enableSave (machineScope = { namespace: 'default', name: 'real', uid: 'uid' }) {
  await new Promise(resolve => server.close(resolve))
  await setup(targets.local, { enabled: true, machine: machineScope })
}
function save (body = proposal(), url = path + '/save') {
  return send('post', url).send(body)
}
it('rejects Save by default before Kubernetes access, even after validation', async () => {
  await send('post').send(proposal()).expect(200)
  review.mockClear(); resource.get.mockClear()
  await save().expect(403)
  expect(review).not.toHaveBeenCalled()
  expect(resource.get).not.toHaveBeenCalled()
  expect(resource.persistPower).not.toHaveBeenCalled()
  const target = await send('get', '/api/ironcore/target').expect(200)
  expect(target.body.machinePersistence).toEqual({ enabled: false })
})
it('simulates Save with fresh dry-run, repeated named authorization and UID/version preconditions', async () => {
  await enableSave()
  const result = await save().expect(200)
  expect(result.body).toEqual({ persisted: true })
  expect(resource.get).toHaveBeenCalledTimes(3)
  expect(review).toHaveBeenCalledTimes(6)
  expect(resource.dryRunPower).toHaveBeenCalledExactlyOnceWith('default', 'real', '42', 'On')
  expect(resource.persistPower).toHaveBeenCalledExactlyOnceWith('default', 'real', 'uid', '42', 'On')
  expect(resource.persistPower.mock.invocationCallOrder[0]).toBeGreaterThan(resource.dryRunPower.mock.invocationCallOrder[0])
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toEqual(Array.from({ length: 3 }, () => ['get', 'patch'].map(verb => ({ group: 'compute.ironcore.dev', resource: 'machines', namespace: 'default', name: 'real', verb }))).flat())
})
it.each(protectedChanges)('rejects all protected fields at Save time', async change => {
  await enableSave()
  await save(proposal(change)).expect(403)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it.each(['', 'spec: [', '---\nkind: Machine\n---\nkind: Machine', 'kind: Machine\nkind: Volume', 'null', '[]'])('rejects invalid Save YAML: %s', async yaml => {
  await enableSave()
  await save({ yaml }).expect(400)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it('rejects stale versions, UID mismatch, deletion, invalid power and no-op Save', async () => {
  await enableSave()
  await save(proposal(value => {
    value.metadata.resourceVersion = '41'
  })).expect(409)
  await save(proposal(value => {
    value.metadata.uid = 'recreated'
  })).expect(403)
  await save(proposal(value => {
    value.spec.power = 'Restart'
  })).expect(422)
  await save(proposal(() => {})).expect(400)
  machine.metadata.deletionTimestamp = '2026-11-07T00:00:00Z'
  await save().expect(409)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it('rejects an unapproved gate UID independently of the proposed identity', async () => {
  await enableSave({ namespace: 'default', name: 'real', uid: 'other' })
  await save().expect(403)
  expect(resource.dryRunPower).not.toHaveBeenCalled()
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it.each([400, 403, 404, 409, 422, 503])('never persists after a failed fresh Save dry-run: %s', async statusCode => {
  await enableSave()
  resource.dryRunPower.mockRejectedValue({ statusCode })
  await save().expect(statusCode)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it.each(['resourceVersion', 'uid', 'deletion', 'authorization'])('rejects changed %s between dry-run and persistence', async field => {
  await enableSave()
  const body = proposal()
  resource.dryRunPower.mockImplementation(async () => {
    if (field === 'resourceVersion') {
      machine.metadata.resourceVersion = '43'
    }
    if (field === 'uid') {
      machine.metadata.uid = 'recreated'
    }
    if (field === 'deletion') {
      machine.metadata.deletionTimestamp = '2026-11-07T00:00:00Z'
    }
    if (field === 'authorization') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
  })
  await save(body).expect(['resourceVersion', 'deletion'].includes(field) ? 409 : 403)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it('rechecks revoked authorization after an earlier successful validation', async () => {
  await enableSave()
  await send('post').send(proposal()).expect(200)
  review.mockResolvedValue({ status: { allowed: false } })
  await save().expect(403)
  review.mockRejectedValue(new Error('authorization unavailable'))
  await save().expect(503)
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it.each([400, 403, 404, 409, 422, 503])('reports persistence rejection or unknown outcome without retry: %s', async statusCode => {
  await enableSave()
  resource.persistPower.mockRejectedValue({ statusCode, body: { message: 'API conflict' } })
  const result = await save().expect(statusCode)
  expect(resource.persistPower).toHaveBeenCalledTimes(1)
  expect(result.body.message).toContain(statusCode === 503 ? 'outcome is unknown' : 'API conflict')
})
it('enforces exact named gate, sessions, transport, resource, verbs and options on Save', async () => {
  await enableSave()
  await send('post', path + '/save').set('Cookie', '').send(proposal()).expect(401)
  await send('post', path + '/save').set('Origin', 'https://attacker.example').send(proposal()).expect(403)
  for (const url of [path.replace('/local/', '/dev/') + '/save', path.replace('/default/', '/other/') + '/save', path.replace('/real', '/other') + '/save', path + '/save?dryRun=false']) {
    await save(proposal(), url).expect(403)
  }
  for (const url of [path.replace('/machines/', '/volumes/') + '/save', path + '/status/save', path + '/save/extra']) {
    await save(proposal(), url).expect(405)
  }
  for (const method of ['put', 'patch', 'delete']) {
    await send(method, path + '/save').send(proposal()).expect(405)
  }
  for (const extra of [{ target: 'local' }, { kubeconfig: 'attacker' }, { endpoint: 'https://attacker' }, { enabled: true }, { patch: {} }]) {
    await save({ ...proposal(), ...extra }).expect(403)
  }
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it('denies Save on Dev without acquiring its viewer or the Local identity', async () => {
  await new Promise(resolve => server.close(resolve))
  await setup(devTarget)
  await save().expect(403)
  await save(proposal(), path.replace('/local/', '/dev/') + '/save').expect(403)
  expect(review).not.toHaveBeenCalled()
  expect(resource.get).not.toHaveBeenCalled()
  expect(resource.persistPower).not.toHaveBeenCalled()
})
it('reloads the simulated persisted result through the existing resource GET', async () => {
  await enableSave()
  resource.persistPower.mockImplementation(async (namespace, name, uid, resourceVersion, power) => {
    expect({ namespace, name, uid, resourceVersion }).toEqual({ namespace: machine.metadata.namespace, name: machine.metadata.name, uid: machine.metadata.uid, resourceVersion: machine.metadata.resourceVersion })
    machine.spec.power = power
    machine.metadata.resourceVersion = '43'
  })
  await save().expect(200)
  const result = await send('get', path).expect(200)
  expect(result.body.spec.power).toBe('On')
  expect(result.body.metadata.resourceVersion).toBe('43')
  expect(result.body.status).toEqual({ state: 'Running' })
})
