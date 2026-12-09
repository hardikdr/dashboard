// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import cookieParser from 'cookie-parser'
import request from 'supertest'
import { createServer } from 'node:http'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dump } from 'js-yaml'
import {
  beforeEach,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest'
import {
  createMachineLifecycle,
  machineProposal,
  parseCreationProposal,
  provenanceKey,
  lifecyclePool,
} from '../lib/ironcore/machineLifecycle.js'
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

const endpoint = 'https://127.0.0.1:52682'
const path = '/api/ironcore/targets/local/namespaces/default/machine-lifecycle'
let gate, reader, writer, resource, current, service, review, nsGet, server, cookie, directory
const key = 'test-local-login-key-at-least-32-characters'
const proposal = () => dump(machineProposal('default', 'disposable'))
function error (statusCode, message = 'rejected') {
  return Object.assign(new Error(message), { statusCode, body: { message } })
}
beforeEach(() => {
  server = undefined
  cookie = undefined
  current = undefined
  gate = { enabled: true, server: endpoint, clusterUID: 'cluster-uid', namespaceUID: 'namespace-uid', testId: 'approved-test-run', machine: { namespace: 'default', name: 'disposable' } }
  review = vi.fn(async body => ({ status: { allowed: !['*', 'patch', 'update'].includes(body.spec.resourceAttributes.verb) } }))
  nsGet = vi.fn(async name => ({ apiVersion: 'v1', kind: 'Namespace', metadata: { name, uid: name === 'kube-system' ? 'cluster-uid' : 'namespace-uid' } }))
  resource = {
    get: vi.fn(async () => {
      if (!current) {
        throw error(404)
      }
      return structuredClone(current)
    }),
    dryRunCreate: vi.fn(async () => ({})),
    createApproved: vi.fn(async (namespace, body) => {
      current = { ...structuredClone(body), metadata: { ...body.metadata, uid: 'created-uid', resourceVersion: '42' }, status: { state: 'Pending' } }
      return current
    }),
    deleteApproved: vi.fn(async () => ({})),
  }
  writer = {
    cluster: { server: new URL(endpoint), insecureSkipTlsVerify: false },
    core: { namespaces: { get: nsGet } },
    'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } },
    'compute.ironcore.dev': {
      machines: resource,
      machineclasses: { get: vi.fn(async () => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 't3-small' } })) },
      machinepools: { get: vi.fn(async () => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: lifecyclePool }, spec: { providerID: 'libvirt-provider://' + lifecyclePool }, status: { state: 'Ready', availableMachineClasses: [{ name: 't3-small' }] } })) },
    },
  }
  reader = { cluster: writer.cluster }
  service = createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })
})
afterEach(async () => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
    directory = undefined
  }
  if (server) {
    await new Promise(resolve => server.close(resolve))
  }
})
function development () {
  directory = mkdtempSync(join(tmpdir(), 'dashboard-development-test-'))
  gate.testId = 'unit'
  gate.recordFile = join(directory, 'run.json')
  gate.development = { enabled: true, names: [1, 2, 3].map(n => 'dashboard-dev-e2e-unit-' + n) }
  return createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })
}
it('durable Local mode survives restart and permits three distinct acknowledged creates', async () => {
  const dev = development()
  for (const name of gate.development.names) {
    current = undefined
    await dev.create('default', dump(machineProposal('default', name)))
    const restarted = createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })
    expect(await restarted.observe('default', name, 'created-uid')).toMatchObject({ phase: 'present' })
    await restarted.remove('default', name, { uid: 'created-uid', resourceVersion: '42' })
    current = undefined
    expect(await restarted.observe('default', name, 'created-uid')).toMatchObject({ phase: 'api-absent' })
  }
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- isolated test file
  expect(JSON.parse(readFileSync(gate.recordFile)).resources).toHaveLength(3)
  await expect(dev.create('default', dump(machineProposal('default', 'dashboard-dev-e2e-unit-4')))).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.createApproved).toHaveBeenCalledTimes(3)
})
it('durable mode never adopts uncertain creates after restart or repeats uncertain deletes', async () => {
  const dev = development()
  const name = gate.development.names[0]
  resource.createApproved.mockRejectedValue(error(503))
  await expect(dev.create('default', dump(machineProposal('default', name)))).rejects.toMatchObject({ statusCode: 503 })
  const restarted = createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })
  await expect(restarted.create('default', dump(machineProposal('default', name)))).rejects.toMatchObject({ statusCode: 409 })
  await expect(restarted.observe('default', name, 'created-uid')).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.createApproved).toHaveBeenCalledTimes(1)
})
it('durable mode does not repeat an uncertain deletion after restart', async () => {
  const dev = development()
  const name = gate.development.names[0]
  await dev.create('default', dump(machineProposal('default', name)))
  resource.deleteApproved.mockRejectedValue(error(503))
  await expect(dev.remove('default', name, { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 503 })
  const restarted = createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })
  await expect(restarted.remove('default', name, { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 409 })
  expect(resource.deleteApproved).toHaveBeenCalledTimes(1)
})
it('durable mode rejects changed cluster records and public record files', async () => {
  const dev = development()
  await dev.create('default', dump(machineProposal('default', gate.development.names[0])))
  expect(() => createMachineLifecycle({ configuration: { ...gate, clusterUID: 'different' }, writer, reader, server: endpoint })).toThrow('scope')
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- isolated test file
  chmodSync(gate.recordFile, 0o644)
  expect(() => createMachineLifecycle({ configuration: gate, writer, reader, server: endpoint })).toThrow('private')
})
it.each([undefined, {}, { enabled: false }, { enabled: 'true' }])('default-off permits proposal validation without API requests: %s', configuration => {
  const offline = createMachineLifecycle({ configuration, reader, server: endpoint })
  expect(offline.capability()).toEqual({ enabled: false })
  expect(offline.proposal('default').spec.volumes[0].localDisk.image).toBe('ghcr.io/ironcore-dev/gardenlinux/gardener@sha256:a01156110b74b86b77bc84a8eb1edda5ceb9fdd76f5436576be94308bea04631')
  return expect(offline.validate('default', proposal())).resolves.toMatchObject({ validation: 'proposal-only', admissionValidated: false, persisted: false }).then(() => {
    expect(resource.dryRunCreate).not.toHaveBeenCalled()
    expect(review).not.toHaveBeenCalled()
  })
})
it('default-off rejects create/delete before any client request', async () => {
  const offline = createMachineLifecycle({ reader, server: endpoint })
  await expect(offline.create('default', proposal())).rejects.toMatchObject({ statusCode: 403 })
  await expect(offline.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 403 })
  expect(nsGet).not.toHaveBeenCalled()
})
it.each([
  ['kind', m => {
    m.kind = 'Volume'
  }],
  ['version', m => {
    m.apiVersion = 'v1'
  }],
  ['namespace', m => {
    m.metadata.namespace = 'other'
  }],
  ['DNS name', m => {
    m.metadata.name = 'bad.name'
  }],
  ['empty name', m => {
    delete m.metadata.name
  }],
  ['class', m => {
    delete m.spec.machineClassRef
  }],
  ['pool', m => {
    m.spec.machinePoolRef.name = 'other'
  }],
  ['power', m => {
    m.spec.power = 'Off'
  }],
  ['root disk', m => {
    m.spec.volumes = []
  }],
  ['image', m => {
    delete m.spec.volumes[0].localDisk.image
  }],
  ['mutable image tag', m => {
    m.spec.volumes[0].localDisk.image = 'ghcr.io/ironcore-dev/gardenlinux/gardener:2150.1.0-kvm'
  }],
  ['different architecture image', m => {
    m.spec.volumes[0].localDisk.image = 'ghcr.io/ironcore-dev/gardenlinux/gardener@sha256:7024ca02b784f0c317bac5e700fdc05849975a2f9d14b93a61c585043f489e06'
  }],
  ['previous unverified image', m => {
    m.spec.volumes[0].localDisk.image = 'ghcr.io/ironcore-dev/os-images/virtualization/gardenlinux:latest'
  }],
  ['multiple disk sources', m => {
    m.spec.volumes[0].volumeRef = { name: 'existing' }
  }],
  ['attachments', m => {
    m.spec.networkInterfaces = [{ name: 'existing' }]
  }],
  ['status', m => {
    m.status = { state: 'Running' }
  }],
  ['UID', m => {
    m.metadata.uid = 'other'
  }],
  ['finalizers', m => {
    m.metadata.finalizers = []
  }],
  ['provenance', m => {
    m.metadata.annotations = { [provenanceKey]: 'spoof' }
  }],
])('rejects invalid/protected creation %s', (field, change) => {
  const m = machineProposal('default', 'disposable')
  change(m)
  expect(() => parseCreationProposal(dump(m), 'default', 'disposable')).toThrow()
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it.each(['', 'kind: [', 'kind: Machine\nkind: Volume', '---\n{}\n---\n{}', '[]', 'null'])('rejects malformed/multiple/non-object YAML: %s', yaml => {
  expect(() => parseCreationProposal(yaml, 'default')).toThrow()
})
it('rejects unapproved names and namespaces before authorization', async () => {
  await expect(service.create('other', dump(machineProposal('other', 'disposable')))).rejects.toMatchObject({ statusCode: 403 })
  await expect(service.create('default', dump(machineProposal('default', 'existing')))).rejects.toMatchObject({ statusCode: 403 })
  expect(review).not.toHaveBeenCalled()
})
it.each(['clusterUID', 'namespaceUID', 'endpoint', 'tls'])('fails closed when actual %s differs', async field => {
  if (field === 'endpoint') {
    writer.cluster = { server: new URL('https://remote.invalid'), insecureSkipTlsVerify: false }
  } else if (field === 'tls') {
    writer.cluster = { server: new URL(endpoint), insecureSkipTlsVerify: true }
  } else {
    nsGet.mockImplementation(async name => ({ kind: 'Namespace', metadata: { name, uid: 'wrong' } }))
  }
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.dryRunCreate).not.toHaveBeenCalled()
})
it('snapshots approval and rejects missing/separate writer or wrong configured endpoint', () => {
  gate.machine.name = 'attacker'
  expect(service.capability().machine.name).toBe('disposable')
  expect(() => createMachineLifecycle({ configuration: gate, reader, writer: reader, server: endpoint })).toThrow('dedicated')
  expect(() => createMachineLifecycle({ configuration: { ...gate, server: testDevTarget.server }, reader, writer, server: endpoint })).toThrow()
})
it.each(['admin', 'denied', 'unavailable'])('rejects %s credentials/authorization', async reason => {
  review.mockImplementation(async () => {
    if (reason === 'unavailable') {
      throw new Error('transport')
    }
    return { status: { allowed: reason === 'admin' } }
  })
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: reason === 'unavailable' ? 503 : 403 })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('does not adopt a pre-existing Machine even with matching test annotation', async () => {
  current = { ...machineProposal('default', 'disposable'), metadata: { namespace: 'default', name: 'disposable', uid: 'old', resourceVersion: '41', annotations: { [provenanceKey]: gate.testId } } }
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
  await expect(service.remove('default', 'disposable', { uid: 'old', resourceVersion: '41' })).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('runs fresh authorization/admission then creates exact proposal and records UID, without runtime success', async () => {
  const result = await service.create('default', proposal())
  expect(result).toMatchObject({ accepted: true, runtimeVerified: false, machine: { status: { state: 'Pending' } } })
  expect(resource.dryRunCreate).toHaveBeenCalledExactlyOnceWith('default', { ...machineProposal('default', 'disposable'), metadata: { namespace: 'default', name: 'disposable', annotations: { [provenanceKey]: gate.testId } } })
  expect(resource.createApproved).toHaveBeenCalledExactlyOnceWith(...resource.dryRunCreate.mock.calls[0])
  const attrs = review.mock.calls.map(([body]) => body.spec.resourceAttributes)
  expect(attrs.filter(a => a.verb === 'create')).toEqual([{ group: 'compute.ironcore.dev', resource: 'machines', verb: 'create', namespace: 'default' }, { group: 'compute.ironcore.dev', resource: 'machines', verb: 'create', namespace: 'default' }])
  expect(service.capability().created).toEqual({ namespace: 'default', name: 'disposable', uid: 'created-uid' })
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
})
it('rechecks conflicting creation after admission', async () => {
  resource.dryRunCreate.mockImplementation(async () => {
    current = { ...machineProposal('default', 'disposable'), metadata: { namespace: 'default', name: 'disposable', uid: 'other', resourceVersion: '1' } }
  })
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it.each([400, 403, 409, 422, 503])('admission error %s cannot fall back to real create', async code => {
  resource.dryRunCreate.mockRejectedValue(error(code, 'admission failure'))
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: code })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it.each([403, 409, 422, 503])('create API error %s never grants deletion or retries', async code => {
  resource.createApproved.mockRejectedValue(error(code, 'create error'))
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: code })
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
  expect(service.capability().created).toBeUndefined()
  expect(resource.createApproved).toHaveBeenCalledTimes(1)
})
it('rejects unverified CREATE response UID', async () => {
  resource.createApproved.mockResolvedValue({})
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 503 })
  expect(service.capability().created).toBeUndefined()
})
it('rejects deletion without provenance receipt, UID mismatch, changed version and recreated object', async () => {
  await expect(service.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 403 })
  await service.create('default', proposal())
  await expect(service.remove('default', 'disposable', { uid: 'wrong', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 403 })
  await expect(service.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: 'old' })).rejects.toMatchObject({ statusCode: 409 })
  current.metadata.uid = 'recreated'
  await expect(service.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 409 })
  expect(resource.deleteApproved).not.toHaveBeenCalled()
})
it('rejects changed provenance or lost process receipt', async () => {
  await service.create('default', proposal())
  current.metadata.annotations[provenanceKey] = 'other'
  await expect(service.observe('default', 'disposable', 'created-uid')).rejects.toMatchObject({ statusCode: 409 })
  const restarted = createMachineLifecycle({ configuration: gate, reader, writer, server: endpoint })
  await expect(restarted.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 403 })
})
it('deletes only recorded UID/version and observes pending finalizers then API absence, never cleanup success', async () => {
  await service.create('default', proposal())
  const identity = { uid: 'created-uid', resourceVersion: '42' }
  expect(await service.remove('default', 'disposable', identity)).toEqual({ phase: 'deletion-requested', runtimeCleanupVerified: false })
  expect(resource.deleteApproved).toHaveBeenCalledExactlyOnceWith('default', 'disposable', 'created-uid', '42')
  current.metadata.deletionTimestamp = '2026-11-07T12:00:00Z'
  current.metadata.finalizers = ['machinepoollet.ironcore.dev/machine']
  expect(await service.remove('default', 'disposable', identity)).toMatchObject({ phase: 'deleting', machine: { metadata: { finalizers: ['machinepoollet.ironcore.dev/machine'] } }, runtimeCleanupVerified: false })
  current = undefined
  expect(await service.observe('default', 'disposable', 'created-uid')).toEqual({ phase: 'api-absent', runtimeCleanupVerified: false })
  expect(resource.deleteApproved).toHaveBeenCalledTimes(1)
})
it.each([403, 404, 409, 422, 503])('preserves DELETE error %s and makes no retry', async code => {
  await service.create('default', proposal())
  resource.deleteApproved.mockRejectedValue(error(code))
  await expect(service.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: code })
  expect(resource.deleteApproved).toHaveBeenCalledTimes(1)
})
it('serializes concurrent CREATE requests', async () => {
  let finish
  resource.dryRunCreate.mockImplementation(() => new Promise(resolve => {
    finish = resolve
  }))
  const creating = service.create('default', proposal())
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
  finish({})
  await creating
  expect(resource.createApproved).toHaveBeenCalledTimes(1)
})
async function setup (target = targets.local, enabled = false) {
  const isDevTarget = target.id === 'dev'
  const boundary = createLocalBoundary({ client: !isDevTarget ? reader : undefined, getClient: isDevTarget ? vi.fn() : undefined, target, devTargetConfig: isDevTarget ? testDevTarget : undefined, identity: isDevTarget ? 'gardener.cloud:viewer:test' : 'local-developer', lifecycle: enabled ? gate : undefined, lifecycleClient: enabled ? writer : undefined, sessionSecrets: ['test-session-secret-with-at-least-64-characters-abcdefghijklmnopqrstuvwxyz'], loginSecret: key, namespaces: ['default'], origins: ['http://127.0.0.1:8446'], server: !isDevTarget ? endpoint : testDevTarget.server, host: '127.0.0.1' })
  const app = express()
  app.use('/auth', boundary.authRouter)
  app.use('/api', cookieParser(), boundary.protectTransport, boundary.authenticate, boundary.routes)
  app.use((err, req, res, next) => res.status(err.statusCode ?? 500).send({ message: err.message }))
  server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const login = await send('post', '/auth/local/session').send({ key }).expect(200)
  cookie = login.headers['set-cookie'][0].split(';')[0]
}
function send (method, url) {
  return request(server)[method](url).set('Host', '127.0.0.1:8446').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie ?? '')
}
it('authenticated routes offer offline proposal, default-off create/delete, no credentials', async () => {
  await setup()
  await send('get', path + '/proposal').expect(200)
  const result = await send('post', path + '/validate').send({ yaml: proposal() }).expect(200)
  expect(result.body.admissionValidated).toBe(false)
  await send('post', path + '/create').send({ yaml: proposal() }).expect(403)
  await send('post', path + '/disposable/delete').send({ uid: 'created-uid', resourceVersion: '42' }).expect(403)
  const target = await send('get', '/api/ironcore/target').expect(200)
  expect(target.body.machineLifecycle).toEqual({ enabled: false })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('authenticated enabled routes run bounded mocked create/delete with exact body restrictions', async () => {
  await setup(targets.local, true)
  await send('post', path + '/create').send({ yaml: proposal(), target: 'dev' }).expect(403)
  await send('post', path + '/create').send({ yaml: proposal() }).expect(200)
  await send('post', path + '/disposable/observe').send({ uid: 'created-uid' }).expect(200)
  await send('post', path + '/disposable/delete').send({ uid: 'created-uid', resourceVersion: '42', force: true }).expect(403)
  await send('post', path + '/disposable/delete').send({ uid: 'created-uid', resourceVersion: '42' }).expect(200)
  expect(resource.deleteApproved).toHaveBeenCalledTimes(1)
})
it('only explicitly enabled Local development mode extends a valid authenticated session', async () => {
  development()
  await setup(targets.local, true)
  const response = await send('get', '/api/ironcore/target').expect(200)
  expect(response.headers['set-cookie'][0]).toContain('ironcore-local-session=')
  expect(response.headers['set-cookie'][0]).toContain('HttpOnly')
  expect(response.headers['set-cookie'][0]).toContain('SameSite=Strict')
  cookie = 'ironcore-local-session=expired-invalid-token'
  await send('post', path + '/create').send({ yaml: dump(machineProposal('default', gate.development.names[0])) }).expect(401)
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it.each(['create', 'validate', 'disposable/delete', 'disposable/observe'])('Dev denies %s through both target paths without acquiring a client', async suffix => {
  await setup(devTarget)
  for (const target of ['local', 'dev']) {
    await send('post', path.replace('/targets/local/', '/targets/' + target + '/') + '/' + suffix).send({ yaml: proposal(), uid: 'created-uid', resourceVersion: '42' }).expect(403)
  }
  expect(review).not.toHaveBeenCalled()
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('rejects unauthenticated/cross-origin, wrong namespace, queries, generic mutations and unsupported kinds', async () => {
  await setup()
  const remembered = cookie
  cookie = undefined
  await send('post', path + '/create').send({ yaml: proposal() }).expect(401)
  cookie = remembered
  await send('post', path + '/validate').set('Origin', 'http://attacker.invalid').send({ yaml: proposal() }).expect(403)
  await send('post', path.replace('/default/', '/other/') + '/validate').send({ yaml: proposal() }).expect(403)
  await send('post', path + '/validate?dryRun=false').send({ yaml: proposal() }).expect(403)
  await send('delete', '/api/ironcore/targets/local/namespaces/default/machines/disposable').expect(405)
  await send('post', path.replace('machine-lifecycle', 'volume-lifecycle') + '/create').send({ yaml: proposal() }).expect(405)
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('rechecks authorization after admission and refuses revoked create permission', async () => {
  resource.dryRunCreate.mockImplementation(async () => {
    review.mockImplementation(async body => ({ status: { allowed: body.spec.resourceAttributes.verb === 'get' } }))
  })
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.createApproved).not.toHaveBeenCalled()
})
it('denies deletion when authorization changes, without issuing DELETE', async () => {
  await service.create('default', proposal())
  review.mockImplementation(async body => ({ status: { allowed: body.spec.resourceAttributes.verb === 'get' } }))
  await expect(service.remove('default', 'disposable', { uid: 'created-uid', resourceVersion: '42' })).rejects.toMatchObject({ statusCode: 403 })
  expect(resource.deleteApproved).not.toHaveBeenCalled()
})
it('refuses unavailable prerequisites, read transport and missing resourceVersion', async () => {
  writer['compute.ironcore.dev'].machinepools.get.mockRejectedValue(error(503))
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 503 })
  expect(resource.createApproved).not.toHaveBeenCalled()
  resource.get.mockRejectedValue(new Error('uncertain read'))
  await expect(service.validate('default', proposal())).rejects.toMatchObject({ statusCode: 503 })
})
it('Dev cannot start with an enabled lifecycle gate', () => {
  expect(() => createLocalBoundary({ client: undefined, getClient: vi.fn(), target: devTarget, devTargetConfig: testDevTarget, identity: 'gardener.cloud:viewer:test', server: testDevTarget.server, host: '127.0.0.1', lifecycle: gate })).toThrow('Dev lifecycle')
})

it.each(['class-version', 'class-deleting', 'pool-version', 'pool-provider', 'pool-not-ready'])('refuses incompatible prerequisite %s', async scenario => {
  const group = writer['compute.ironcore.dev']
  if (scenario.startsWith('class')) {
    group.machineclasses.get.mockResolvedValue({ apiVersion: scenario === 'class-version' ? 'v1' : 'compute.ironcore.dev/v1alpha1', kind: 'MachineClass', metadata: { name: 't3-small', ...(scenario === 'class-deleting' ? { deletionTimestamp: '2026-11-07' } : {}) } })
  } else {
    group.machinepools.get.mockResolvedValue({ apiVersion: scenario === 'pool-version' ? 'v1' : 'compute.ironcore.dev/v1alpha1', kind: 'MachinePool', metadata: { name: lifecyclePool }, spec: { providerID: scenario === 'pool-provider' ? 'different-provider://pool' : 'libvirt-provider://' + lifecyclePool }, status: { state: scenario === 'pool-not-ready' ? 'Pending' : 'Ready', availableMachineClasses: [{ name: 't3-small' }] } })
  }
  await expect(service.create('default', proposal())).rejects.toMatchObject({ statusCode: 409 })
  expect(resource.dryRunCreate).not.toHaveBeenCalled()
  expect(resource.createApproved).not.toHaveBeenCalled()
})
