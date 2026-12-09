// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import { PassThrough } from 'node:stream'
import {
  vi,
  it,
  expect,
  beforeEach,
  afterEach,
} from 'vitest'
import { createLocalMachineInformer } from '../lib/ironcore/localMachineInformer.js'
import { Informer } from '../../packages/kube-client/lib/cache/index.js'
import { StatusError } from '../../packages/kube-client/lib/ApiErrors.js'

const machine = (uid = 'one', rv = '10') => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { name: uid, namespace: 'default', uid, resourceVersion: rv } })
const list = (items = [machine()], resourceVersion = '10', continuation) => ({ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'MachineList', metadata: { resourceVersion, ...(continuation ? { continue: continuation } : {}) }, items })
class MachineResource {
  static group = 'compute.ironcore.dev'
  static version = 'v1alpha1'
  static names = { plural: 'machines', kind: 'Machine' }
}
let client, api, reviews, streams, proof, underlying, clock
const wait = callback => vi.waitFor(callback, { timeout: 3000, interval: 10 })
beforeEach(() => {
  clock = Date.now()
  streams = []
  api = new MachineResource()
  api.list = vi.fn().mockResolvedValue(list())
  api.watchList = vi.fn(async (namespace, options) => {
    const stream = new PassThrough({ objectMode: true })
    streams.push(stream)
    const abort = () => stream.destroy(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    options.signal.addEventListener('abort', abort, { once: true })
    stream.once('close', () => options.signal.removeEventListener('abort', abort))
    return stream
  })
  reviews = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { cluster: { server: new URL('https://127.0.0.1:6443'), insecureSkipTlsVerify: false }, 'compute.ironcore.dev': { machines: api }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: reviews } } }
  vi.spyOn(Informer, 'create').mockImplementation((watcher, options) => {
    underlying = Informer.createTestingInformer(watcher, options)
    // Only tests shorten upstream backoff; production uses it unchanged.
    underlying.reflector.backoffManager.duration = () => 0
    return underlying
  })
  proof = createLocalMachineInformer({ client, namespace: 'default', now: () => clock })
})
afterEach(() => {
  proof.close(); vi.restoreAllMocks()
})
it('reuses the real pager/informer/store for paginated initial LIST and snapshot isolation', async () => {
  api.list.mockImplementation((namespace, options) => Promise.resolve(options.searchParams.has('continue') ? list([machine('two')]) : list([machine()], '10', 'next')))
  proof.start()
  await wait(() => expect(proof.ready).toBe(true))
  expect(api.list).toHaveBeenCalledTimes(2)
  expect(api.list.mock.calls[0][1].searchParams.get('limit')).toBe('1')
  expect(api.watchList.mock.calls[0][1].searchParams.get('resourceVersion')).toBe('10')
  expect(api.watchList.mock.calls[0][1].searchParams.get('timeoutSeconds')).toBe('5')
  const snapshot = await proof.snapshot()
  expect(snapshot).toHaveLength(2)
  snapshot[0].metadata.name = 'tampered'
  expect((await proof.snapshot())[0].metadata.name).toBe('one')
  expect(proof.initialHasSynced).toBe(true)
})
it('applies updates, deletes and UID replacement; subscriptions contain no objects and dispose cleanly', async () => {
  const listener = vi.fn(); const dispose = proof.subscribe(listener)
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  streams[0].write({ type: 'MODIFIED', object: machine('one', '11') })
  await wait(() => expect(proof.stats.update).toBe(1))
  expect((await proof.snapshot())[0].metadata.resourceVersion).toBe('11')
  streams[0].write({ type: 'DELETED', object: machine('one', '12') })
  streams[0].write({ type: 'ADDED', object: { ...machine('replacement', '13'), metadata: { ...machine('replacement', '13').metadata, name: 'one' } } })
  await wait(() => expect(proof.stats.delete).toBe(1))
  expect((await proof.snapshot()).map(object => object.metadata.uid)).toEqual(['replacement'])
  expect(listener.mock.calls.every(([event]) => Object.keys(event).length === 1)).toBe(true)
  dispose(); const calls = listener.mock.calls.length
  streams[0].write({ type: 'MODIFIED', object: machine('replacement', '14') })
  await wait(() => expect(proof.stats.update).toBe(2))
  expect(listener).toHaveBeenCalledTimes(calls)
})
it('clears on stream loss and relists from the last observed resourceVersion before becoming ready', async () => {
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  streams[0].write({ type: 'MODIFIED', object: machine('one', '11') })
  await wait(() => expect(proof.stats.update).toBe(1))
  api.list.mockResolvedValue(list([], '12'))
  streams[0].destroy(new Error('private transport diagnostic'))
  await wait(() => expect(proof.ready).toBe(false))
  expect(underlying.store.list()).toEqual([])
  await expect(proof.snapshot()).rejects.toThrow('not ready')
  await wait(() => expect(proof.stats.watch).toBe(2))
  expect(api.list.mock.calls[1][1].searchParams.get('resourceVersion')).toBe('11')
  expect(await proof.snapshot()).toEqual([])
})
it('uses original expired-version recovery and publishes only the recovery snapshot', async () => {
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  api.list.mockRejectedValueOnce(new StatusError({ code: 410, reason: 'Expired', message: 'expired' })).mockResolvedValue(list([machine('fresh', '20')], '20'))
  streams[0].write({ type: 'ERROR', object: { kind: 'Status', apiVersion: 'v1', code: 410, reason: 'Expired' } })
  await wait(() => expect(proof.stats.watch).toBe(2))
  expect(api.list.mock.calls[2][1].searchParams.has('resourceVersion')).toBe(false)
  expect((await proof.snapshot()).map(object => object.metadata.uid)).toEqual(['fresh'])
})
it('fails closed on separate WATCH denial without reading or starting a stream', async () => {
  reviews.mockImplementation(body => Promise.resolve({ status: { allowed: body.spec.resourceAttributes.verb !== 'watch' } }))
  proof.start(); await wait(() => expect(proof.stats.reviews).toBe(2))
  expect(api.list).not.toHaveBeenCalled(); expect(api.watchList).not.toHaveBeenCalled()
  expect(proof.ready).toBe(false)
  reviews.mockResolvedValue({ status: { allowed: true } })
  await new Promise(resolve => setTimeout(resolve, 1100))
  expect(api.list).not.toHaveBeenCalled()
})
it('clears and stops on current snapshot permission loss without exposing objects', async () => {
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  reviews.mockResolvedValue({ status: { allowed: false } })
  await expect(proof.snapshot()).rejects.toThrow('access is unavailable')
  expect(underlying.store.list()).toEqual([])
  expect(streams[0].destroyed).toBe(true)
})
it.each(['namespace', 'uid', 'kind'])('rejects invalid watch %s and clears the snapshot', async field => {
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  const object = machine()
  if (field === 'namespace') {
    object.metadata.namespace = 'outside'
  }
  if (field === 'uid') {
    delete object.metadata.uid
  }
  if (field === 'kind') {
    object.kind = 'NetworkInterface'
  }
  streams[0].write({ type: 'ADDED', object })
  await wait(() => expect(proof.ready).toBe(false))
  expect(underlying.store.list()).toEqual([])
})
it('bounds silent-loss visibility and prevents late events or requests after close', async () => {
  const listener = vi.fn(); proof.subscribe(listener)
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  clock += 10001
  expect(proof.ready).toBe(false)
  expect(underlying.store.list()).toEqual([])
  proof.close(); proof.close()
  const calls = listener.mock.calls.length
  expect(streams[0].destroyed).toBe(true)
  expect(underlying.listenerCount('add')).toBe(0)
  await expect(proof.snapshot()).rejects.toThrow('not ready')
  await new Promise(resolve => setTimeout(resolve, 1100))
  expect(api.watchList).toHaveBeenCalledTimes(1)
  expect(listener).toHaveBeenCalledTimes(calls)
})
it('rejects remote, unconfigured namespace and insecure TLS; pre-aborted scope cannot start', () => {
  expect(() => createLocalMachineInformer({ client, namespace: 'outside' })).toThrow()
  client.cluster.server = new URL('https://dev.example')
  expect(() => createLocalMachineInformer({ client, namespace: 'default' })).toThrow()
  client.cluster.server = new URL('https://127.0.0.1:6443'); client.cluster.insecureSkipTlsVerify = true
  expect(() => createLocalMachineInformer({ client, namespace: 'default' })).toThrow()
  client.cluster.insecureSkipTlsVerify = false
  const scope = new AbortController(); scope.abort()
  const stopped = createLocalMachineInformer({ client, namespace: 'default', signal: scope.signal })
  expect(() => stopped.start()).toThrow()
})
it.each(['collection', 'namespace', 'duplicate', 'resourceVersion', 'limit'])('rejects malformed LIST %s without starting WATCH', async issue => {
  const result = list()
  if (issue === 'collection') {
    result.kind = 'SecretList'
  }
  if (issue === 'namespace') {
    result.items[0].metadata.namespace = 'outside'
  }
  if (issue === 'duplicate') {
    result.items.push(machine())
  }
  if (issue === 'resourceVersion') {
    delete result.metadata.resourceVersion
  }
  if (issue === 'limit') {
    result.items = Array.from({ length: 1001 }, (_, i) => machine('m' + i))
  }
  api.list.mockResolvedValue(result)
  proof.start(); await wait(() => expect(proof.stats.list).toBe(1))
  await wait(() => expect(proof.stats.invalidations).toBeGreaterThan(1))
  expect(proof.ready).toBe(false)
  expect(api.watchList).not.toHaveBeenCalled()
  expect(underlying.store.list()).toEqual([])
})
it('discards a late LIST completion after external scope cancellation', async () => {
  const scope = new AbortController()
  proof.close()
  proof = createLocalMachineInformer({ client, namespace: 'default', signal: scope.signal })
  let release
  api.list.mockImplementation(() => new Promise(resolve => {
    release = resolve
  }))
  proof.start(); await wait(() => expect(release).toBeTypeOf('function'))
  scope.abort(); release(list())
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(proof.ready).toBe(false)
  expect(underlying.store.list()).toEqual([])
  expect(api.watchList).not.toHaveBeenCalled()
})
it('rejects a snapshot if the connection is lost while current authorization is pending', async () => {
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  let release
  reviews.mockImplementationOnce(() => new Promise(resolve => {
    release = resolve
  }))
  const pending = proof.snapshot()
  streams[0].destroy(new Error('lost'))
  await wait(() => expect(proof.ready).toBe(false))
  release({ status: { allowed: true } })
  await expect(pending).rejects.toThrow('changed during authorization')
})
it('invalidates normal EOF and isolates throwing notification subscribers', async () => {
  proof.subscribe(() => {
    throw new Error('private subscriber error')
  })
  proof.start(); await wait(() => expect(proof.ready).toBe(true))
  expect(proof.stats.subscriberErrors).toBeGreaterThan(0)
  streams[0].end()
  await wait(() => expect(proof.ready).toBe(false))
  expect(underlying.store.list()).toEqual([])
  await wait(() => expect(proof.stats.watch).toBe(2))
  expect(proof.ready).toBe(true)
})
