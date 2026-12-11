// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { createMachineLifecycle } from './machineLifecycle.js'
import { createResourceLifecycle } from './resourceLifecycle.js'
import {
  createHash,
  timingSafeEqual,
} from 'node:crypto'
import express from 'express'
import cookieParser from 'cookie-parser'
import httpErrors from 'http-errors'
import createJose from '../security/jose.js'
import {
  loadEditableMachine,
  validateMachineYaml,
  saveMachineYaml,
  assertPersistenceScope,
} from './machineEditing.js'
import {
  listNetworks,
  readNetwork,
} from './network.js'
import { readMachineRelatedResources } from './related.js'
import {
  readZoneMachines,
  authorizeZoneRead,
} from './zone.js'
import { readMachinePools } from './machinePool.js'
import {
  readVolumes,
  readMachineVolumes,
} from './volume.js'
import { readVolumePools } from './volumePool.js'
import { readVolumeClasses } from './volumeClass.js'
import { readMachineClasses } from './machineClass.js'
import {
  createIroncoreTiming,
  timeIroncore,
} from './timing.js'
import {
  readNetworkInterface,
  listNetworkInterfaces,
} from './networkInterface.js'

const { Unauthorized, Forbidden, NotFound, MethodNotAllowed, ServiceUnavailable, TooManyRequests } = httpErrors
const digest = value => createHash('sha256').update(value).digest()
const loopback = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)

export const targets = Object.freeze({
  local: Object.freeze({ id: 'local', title: 'Local · IronCore-in-a-Box', context: 'kind-ironcore-in-a-box', enabled: true }),
  'dev-zone': Object.freeze({ id: 'dev-zone', title: 'Dev Zone', enabled: false }),
})

export function buildDevTarget (devTargetConfig) {
  assert.ok(devTargetConfig?.server && devTargetConfig?.context && devTargetConfig?.zone && devTargetConfig?.title, 'devTargetConfig must supply server, context, zone and title')
  return Object.freeze({ id: 'dev', title: devTargetConfig.title, context: devTargetConfig.context, zone: devTargetConfig.zone, enabled: true })
}

export function createLocalBoundary ({ client, getClient, target = targets.local, devTargetConfig, identity = 'local-developer', sessionSecrets, loginSecret, namespaces, origins, server, host, persistence, persistenceClient, lifecycle, lifecycleClient, getLifecycleClient, transportMeasurements = {} }) {
  const isDevTarget = target.id === 'dev'
  assert.ok(target === targets.local || isDevTarget, 'Only approved configured targets are supported')
  const cookieName = target === targets.local ? 'ironcore-local-session' : 'ironcore-dev-session'
  const audience = target === targets.local ? 'ironcore-local-dashboard' : 'ironcore-dev-dashboard'
  assert.equal(host, '127.0.0.1', 'Local backend must bind exclusively to IPv4 loopback')
  const endpoint = new URL(server)
  assert.equal(endpoint.protocol, 'https:')
  if (target === targets.local) {
    assert.equal(endpoint.hostname, '127.0.0.1', 'Local API must use loopback')
    assert.equal(client.cluster.server.href, endpoint.href, 'Kubeconfig and explicit target disagree')
    assert.equal(client.cluster.insecureSkipTlsVerify, false, 'Kubernetes TLS verification is required')
  } else {
    assert.ok(devTargetConfig?.server, 'Dev target requires devTargetConfig with server')
    assert.equal(server, devTargetConfig.server)
    assert.ok(getClient && !client, 'Dev must use its separate viewer provider')
    assert.match(identity, /^gardener\.cloud:viewer:/)
  }
  assert.equal(endpoint.pathname, '/')
  // Snapshot trusted startup configuration; no browser field can enable writes.
  const gate = Object.freeze({ enabled: persistence?.enabled === true, machine: Object.freeze({ ...persistence?.machine }) })
  if (gate.enabled) {
    assert.equal(target, targets.local, 'Dev persistence is forbidden')
    assertPersistenceScope(gate, gate.machine.namespace, gate.machine.name)
    assert.ok(namespaces.includes(gate.machine.namespace))
    assert.ok(persistenceClient && persistenceClient !== client, 'A separate Local persistence identity is required')
    assert.equal(persistenceClient.cluster.server.href, endpoint.href)
    assert.equal(persistenceClient.cluster.insecureSkipTlsVerify, false)
  }
  assert.ok(target === targets.local || lifecycle?.enabled !== true, 'Dev lifecycle mutations are forbidden')
  if (lifecycle?.enabled === true) {
    assert.ok(namespaces.includes(lifecycle.machine?.namespace))
  }
  const machineLifecycle = createMachineLifecycle({ configuration: lifecycle, reader: client, writer: lifecycleClient, getWriter: getLifecycleClient, server })
  const resourceLifecycle = createResourceLifecycle({ machineLifecycle, configuration: lifecycle, reader: client })
  assert.ok(!endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash)
  assert.ok(loginSecret?.length >= 32, 'A generated local login key is required')
  assert.ok(namespaces?.length && namespaces.every(n => n.length <= 63 && /^[a-z0-9-]+$/.test(n) && /^[a-z0-9]/.test(n) && /[a-z0-9]$/.test(n)))
  assert.ok(origins?.length && origins.every(o => {
    const url = new URL(o)
    return url.hostname === '127.0.0.1' && ['http:', 'https:'].includes(url.protocol) && url.origin === o
  }))
  const { sign, verify } = createJose(sessionSecrets)
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: origins.every(o => o.startsWith('https:')), path: '/', maxAge: 3600000 }
  const measurements = { list: 0, get: 0, succeeded: 0, failed: 0 }
  const resourceReads = new Map()
  const timing = createIroncoreTiming()
  async function read (resource, method, operation) {
    measurements[method]++ // eslint-disable-line security/detect-object-injection -- fixed list/get operations
    const count = resourceReads.get(resource) ?? { list: 0, get: 0 }
    count[method]++ // eslint-disable-line security/detect-object-injection -- fixed list/get operations
    resourceReads.set(resource, count)
    try {
      const result = await timeIroncore(resource + '.' + method, operation)
      measurements.succeeded++
      return result
    } catch (err) {
      measurements.failed++
      if ([403, 404].includes(err.statusCode)) {
        throw err.statusCode === 403 ? new Forbidden() : new NotFound()
      }
      throw new ServiceUnavailable('The configured IronCore resource API is unavailable')
    }
  }
  let failures = 0
  let blockedUntil = 0

  function protectTransport (req, res, next) {
    res.set('Cache-Control', 'no-store')
    res.set('Vary', 'Cookie')
    const allowedHosts = origins.map(o => new URL(o).host)
    if (!loopback(req.socket.remoteAddress) || !allowedHosts.includes(req.headers.host) ||
        (req.headers.origin && !origins.includes(req.headers.origin)) ||
        req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      return next(new Forbidden('Local request boundary rejected the request'))
    }
    next()
  }

  async function authenticate (req, res, next) {
    try {
      // Cookie name is selected from two fixed internal target constants.
      // eslint-disable-next-line security/detect-object-injection
      const token = req.cookies[cookieName]
      if (!token) {
        throw new Unauthorized('Sign in to the local dashboard')
      }
      const session = await verify(token, { audience, issuer: audience, algorithms: ['HS256'] })
      if (session.target !== target.id || session.sub !== identity) {
        throw new Unauthorized('Invalid local session')
      }
      req.user = { id: session.sub, target: target.id, client }
      // Explicit Local development mode extends a valid active session. An
      // expired session still requires the login key; transport/CSRF checks stay.
      if (target === targets.local && lifecycle?.enabled === true && lifecycle.development?.enabled === true) {
        const renewed = await sign({ target: target.id }, { subject: identity, audience, issuer: audience, expiresIn: '1h', algorithm: 'HS256' })
        res.cookie(cookieName, renewed, cookieOptions)
      }
      next()
    } catch {
      res.clearCookie(cookieName, cookieOptions)
      next(new Unauthorized('Sign in to the local dashboard'))
    }
  }

  const authRouter = express.Router()
  authRouter.use(cookieParser(), express.json({ limit: '2kb' }), protectTransport)
  authRouter.post('/local/session', async (req, res) => {
    if (Date.now() < blockedUntil) {
      throw new TooManyRequests('Wait before trying local sign-in again')
    }
    const candidate = typeof req.body?.key === 'string' ? req.body.key : ''
    if (!timingSafeEqual(digest(candidate), digest(loginSecret))) {
      if (++failures >= 5) {
        blockedUntil = Date.now() + 60000
        failures = 0
      }
      throw new Unauthorized('Invalid local login key')
    }
    failures = 0
    const token = await sign({ target: target.id }, { subject: identity, audience, issuer: audience, expiresIn: '1h', algorithm: 'HS256' })
    res.cookie(cookieName, token, cookieOptions).send({ target: target.id })
  })
  authRouter.post('/local/logout', (req, res) => {
    res.clearCookie(cookieName, cookieOptions).sendStatus(204)
  })
  authRouter.use((req, res, next) => next(new NotFound()))

  const routes = express.Router()
  routes.use(timing.middleware)
  const editPath = '/ironcore/targets/:target/namespaces/:namespace/machines/:name'
  function editingScope (req) {
    const { target: requestedTarget, namespace, name } = req.params
    if (target !== targets.local || requestedTarget !== 'local' || !namespaces.includes(namespace) || Object.keys(req.query).length || !name || name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)) {
      throw new Forbidden('Machine editing is restricted to the configured Local Machine scope')
    }
    assert.equal(req.user.client.cluster.server.href, endpoint.href)
    assert.equal(req.user.client.cluster.insecureSkipTlsVerify, false)
    return { namespace, name }
  }
  const lifecyclePath = '/ironcore/targets/:target/namespaces/:namespace/machine-lifecycle'
  function lifecycleScope (req) {
    if (target !== targets.local || req.params.target !== 'local' || !namespaces.includes(req.params.namespace) || Object.keys(req.query).length) {
      throw new Forbidden('Machine lifecycle is restricted to the configured Local environment and namespace')
    }
    return req.params.namespace
  }
  function lifecycleBody (req, keys) {
    if (!req.body || Object.keys(req.body).length !== keys.length || !keys.every(key => Object.hasOwn(req.body, key))) {
      throw new Forbidden('Unsupported lifecycle request body')
    }
  }
  routes.get(lifecyclePath + '/proposal', (req, res) => res.send(machineLifecycle.proposal(lifecycleScope(req))))
  routes.post(lifecyclePath + '/validate', express.json({ limit: '256kb' }), async (req, res) => {
    const namespace = lifecycleScope(req)
    lifecycleBody(req, ['yaml'])
    res.send(await machineLifecycle.validate(namespace, req.body.yaml))
  })
  routes.post(lifecyclePath + '/create', express.json({ limit: '256kb' }), async (req, res) => {
    const namespace = lifecycleScope(req)
    lifecycleBody(req, ['yaml'])
    res.send(await machineLifecycle.create(namespace, req.body.yaml))
  })
  routes.post(lifecyclePath + '/:name/observe', express.json({ limit: '2kb' }), async (req, res) => {
    const namespace = lifecycleScope(req)
    lifecycleBody(req, ['uid'])
    res.send(await machineLifecycle.observe(namespace, req.params.name, req.body.uid))
  })
  routes.post(lifecyclePath + '/:name/delete', express.json({ limit: '2kb' }), async (req, res) => {
    const namespace = lifecycleScope(req)
    lifecycleBody(req, ['uid', 'resourceVersion'])
    res.send(await machineLifecycle.remove(namespace, req.params.name, req.body))
  })
  const resourcePath = '/ironcore/targets/:target/namespaces/:namespace/resource-lifecycle/:resource'
  function resourceScope (req) {
    const namespace = lifecycleScope(req)
    const kind = new Map([['networkinterfaces', 'NetworkInterface'], ['volumes', 'Volume']]).get(req.params.resource)
    if (!kind || !machineLifecycle.run) {
      throw new Forbidden('Local resource development mode is disabled')
    }
    return { namespace, kind }
  }
  routes.get(resourcePath + '/configuration', (req, res) => {
    const { namespace, kind } = resourceScope(req)
    const suffix = kind === 'Volume' ? '-volume' : '-nic'
    res.send({ namespace, kind, names: lifecycle.development.names.map(name => name + suffix), networkNames: lifecycle.development.networkNames ?? [], volumeClassNames: lifecycle.development.volumeClassNames ?? [], volumePoolNames: lifecycle.development.volumePoolNames ?? [] })
  })
  for (const operation of ['validate', 'create']) {
    routes.post(resourcePath + '/' + operation, express.json({ limit: '256kb' }), async (req, res) => {
      const { namespace, kind } = resourceScope(req)
      lifecycleBody(req, ['yaml'])
      // eslint-disable-next-line security/detect-object-injection -- fixed validate/create operations
      res.send(await resourceLifecycle[operation](kind, namespace, req.body.yaml))
    })
  }
  for (const operation of ['observe', 'delete']) {
    routes.post(resourcePath + '/:name/' + operation, express.json({ limit: '2kb' }), async (req, res) => {
      const { namespace, kind } = resourceScope(req)
      lifecycleBody(req, operation === 'observe' ? ['uid'] : ['uid', 'resourceVersion'])
      res.send(operation === 'observe' ? await resourceLifecycle.observe(kind, namespace, req.params.name, req.body.uid) : await resourceLifecycle.remove(kind, namespace, req.params.name, req.body))
    })
  }
  for (const operation of ['validate-edit', 'save']) {
    routes.post(resourcePath + '/:name/' + operation, express.json({ limit: '256kb' }), async (req, res) => {
      const { namespace, kind } = resourceScope(req)
      lifecycleBody(req, ['yaml'])
      res.send(await resourceLifecycle.edit(kind, namespace, req.params.name, req.body.yaml, operation === 'save'))
    })
  }
  routes.post(resourcePath + '/:name/attachment', express.json({ limit: '4kb' }), async (req, res) => {
    const { namespace, kind } = resourceScope(req)
    lifecycleBody(req, ['uid', 'resourceVersion', 'machine', 'slot', 'action'])
    if (!req.body.machine || Object.keys(req.body.machine).length !== 3 || !['name', 'uid', 'resourceVersion'].every(key => Object.hasOwn(req.body.machine, key))) {
      throw new Forbidden('A reviewed Machine name/UID/version is required')
    }
    res.send(await resourceLifecycle.attachment(kind, namespace, req.params.name, req.body))
  })
  routes.get(editPath + '/edit', async (req, res) => {
    const { namespace, name } = editingScope(req)
    res.send(await loadEditableMachine(req.user.client, namespace, name))
  })
  routes.post(editPath + '/validate', express.json({ limit: '256kb' }), async (req, res) => {
    const { namespace, name } = editingScope(req)
    if (!req.body || Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'yaml')) {
      throw new Forbidden('Only a YAML validation document is accepted')
    }
    res.send(await validateMachineYaml(req.user.client, namespace, name, req.body.yaml))
  })
  routes.post(editPath + '/save', express.json({ limit: '256kb' }), async (req, res) => {
    const { namespace, name } = editingScope(req)
    assertPersistenceScope(gate, namespace, name)
    if (!req.body || Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'yaml')) {
      throw new Forbidden('Only the reviewed Machine YAML document is accepted')
    }
    res.send(await saveMachineYaml(persistenceClient, namespace, name, req.body.yaml, gate))
  })
  routes.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.set('Allow', 'GET, HEAD')
      return next(new MethodNotAllowed('Local resource access is read-only'))
    }
    next()
  })
  routes.get('/ironcore/target', (req, res) => res.send({
    ...target,
    namespaces,
    credentialMode: target === targets.local ? 'explicitly authorized local administrator' : 'approved operator viewer',
    readOnly: true,
    machineLifecycle: machineLifecycle.capability(),
    machinePersistence: gate.enabled ? { enabled: true, machine: gate.machine } : { enabled: false },
  }))
  routes.get('/info', (req, res) => res.send({ version: '1.86.3 · IronCore ' + target.id }))
  routes.get('/ironcore/measurements', (req, res) => res.send({ ...measurements, resources: Object.fromEntries(resourceReads), transport: transportMeasurements, timings: timing.samples, synchronization: 'request-based; no watch/cache' }))
  routes.get('/ironcore/targets/:target/namespaces/:namespace/networkinterfaces{/:name}', async (req, res) => {
    const { target: requestedTarget, namespace, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (!namespaces.includes(namespace)) {
      throw new Forbidden('Namespace is outside the explicitly configured local scope')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported NetworkInterface request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    const operation = name ? readNetworkInterface : listNetworkInterfaces
    res.send(await operation(resourceClient, { namespace, name, zone: target.zone }, read))
  })
  routes.get('/ironcore/targets/:target/namespaces/:namespace/networks{/:name}', async (req, res) => {
    const { target: requestedTarget, namespace, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (!namespaces.includes(namespace)) {
      throw new Forbidden('Namespace is outside the explicitly configured local scope')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported Network request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    const operation = name ? readNetwork : listNetworks
    res.send(await operation(resourceClient, { namespace, name, zone: target.zone }, read))
  })
  routes.get('/ironcore/targets/:target/namespaces/:namespace/volumes{/:name}', async (req, res) => {
    const { target: requestedTarget, namespace, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (!namespaces.includes(namespace)) {
      throw new Forbidden('Namespace is outside the explicitly configured local scope')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported Volume request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    const owned = target === targets.local ? machineLifecycle.run?.resources().filter(r => r.kind === 'Volume' && r.namespace === namespace && r.receipt) ?? [] : []
    const receipt = owned.find(r => r.name === name)?.receipt
    if (receipt) {
      const result = await resourceLifecycle.owned('Volume', namespace, name, receipt.uid)
      if (!result.resource) {
        throw new NotFound('Volume is absent from the API')
      }
      res.send(result.resource)
    } else {
      const result = await readVolumes(resourceClient, { namespace, name, zone: target.zone }, read)
      if (!name && owned.length) {
        const entries = await Promise.all(owned.map(entry => resourceLifecycle.owned('Volume', namespace, entry.name, entry.receipt.uid)))
        result.items.push(...entries.map(entry => entry.resource).filter(resource => resource && !result.items.some(item => item.metadata.uid === resource.metadata.uid)))
      }
      res.send(result)
    }
  })
  routes.get('/ironcore/targets/:target/machineclasses{/:name}', async (req, res) => {
    const { target: requestedTarget, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported MachineClass request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    res.send(await readMachineClasses(resourceClient, { namespaces, name, zone: target.zone }, read))
  })
  routes.get('/ironcore/targets/:target/volumeclasses{/:name}', async (req, res) => {
    const { target: requestedTarget, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported VolumeClass request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    res.send(await readVolumeClasses(resourceClient, { namespaces, name, zone: target.zone }, read))
  })
  routes.get('/ironcore/targets/:target/volumepools{/:name}', async (req, res) => {
    const { target: requestedTarget, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported VolumePool request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    res.send(await readVolumePools(resourceClient, { namespaces, name, zone: target.zone }, read))
  })
  routes.get('/ironcore/targets/:target/machinepools{/:name}', async (req, res) => {
    const { target: requestedTarget, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported MachinePool request')
    }
    const resourceClient = isDevTarget ? await timeIroncore('credentials.acquire', getClient) : req.user.client
    assert.equal(resourceClient.cluster.server.href, endpoint.href)
    assert.equal(resourceClient.cluster.insecureSkipTlsVerify, false)
    res.send(await readMachinePools(resourceClient, { namespaces, name, zone: target.zone }, read))
  })
  const machinePath = '/ironcore/targets/:target/namespaces/:namespace/machines'
  routes.get([machinePath + '{/:name}', machinePath + '/:name/details'], async (req, res) => {
    const { target: requestedTarget, namespace, name } = req.params
    if (requestedTarget !== target.id) {
      throw new NotFound('This cluster target is disabled or unavailable')
    }
    if (!namespaces.includes(namespace)) {
      throw new Forbidden('Namespace is outside the explicitly configured local scope')
    }
    if (Object.keys(req.query).length || (name && (name.length > 253 || !/^[a-z0-9.-]+$/.test(name) || !/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)))) {
      throw new Forbidden('Unsupported Machine request')
    }
    if (isDevTarget) {
      const viewer = await timeIroncore('credentials.acquire', getClient)
      assert.equal(viewer.cluster.server.href, endpoint.href)
      assert.equal(viewer.cluster.insecureSkipTlsVerify, false)
      const result = await readZoneMachines(viewer, { namespace, name, zone: target.zone }, read)
      if (name && req.path.endsWith('/machines/' + name + '/details')) {
        const authorizedRead = async (resource, method, operation) => {
          if (resource === 'machinepools') {
            return result.pools[0]
          }
          await authorizeZoneRead(viewer, resource, method, ['networks', 'networkinterfaces'].includes(resource) ? namespace : undefined, resource === 'machineclasses' ? result.machine.spec?.machineClassRef?.name : undefined)
          const value = await read(resource, method, operation)
          if (resource === 'machineclasses' && (value.apiVersion !== 'compute.ironcore.dev/v1alpha1' || value.kind !== 'MachineClass' || value.metadata?.namespace || value.metadata?.name !== result.machine.spec?.machineClassRef?.name)) {
            throw new ServiceUnavailable('The API returned a different MachineClass identity')
          }
          return value
        }
        const relatedResources = await readMachineRelatedResources(viewer, result.machine, authorizedRead, () => readMachineVolumes(viewer, { machine: result.machine, zone: target.zone }, read))
        return res.send({ machine: result.machine, relatedResources })
      }
      return res.send(name ? result.machine : result.list)
    }
    const resource = req.user.client['compute.ironcore.dev'].machines
    const result = name
      ? await read('machines', 'get', () => resource.get(namespace, name))
      : await read('machines', 'list', () => resource.list(namespace))
    if (name && req.path.endsWith('/machines/' + name + '/details')) {
      if (result.metadata?.namespace !== namespace || result.metadata?.name !== name) {
        throw new ServiceUnavailable('The local API returned a different Machine identity')
      }
      const relatedResources = await readMachineRelatedResources(req.user.client, result, read, () => readMachineVolumes(req.user.client, { machine: result }, read))
      return res.send({ machine: result, relatedResources })
    }
    res.send(result)
  })
  return { authRouter, routes, authenticate, protectTransport, measurements }
}
