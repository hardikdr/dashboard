// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import httpErrors from 'http-errors'
import {
  ListWatcher,
  Informer,
} from '../../../packages/kube-client/lib/cache/index.js'
import {
  isExpiredError,
  isTooLargeResourceVersionError,
  StatusError,
} from '../../../packages/kube-client/lib/ApiErrors.js'
import { hasAuthorization } from '../services/authorization.js'

// Isolated, opt-in Local proof. No server startup hook, route, shared store,
// Dev client, socket room or browser consumer is registered by this module.
export function createLocalMachineInformer ({ client, namespace, signal, now = Date.now }) {
  assert.equal(client.cluster.server.hostname, '127.0.0.1')
  assert.equal(client.cluster.server.protocol, 'https:')
  assert.equal(client.cluster.insecureSkipTlsVerify, false)
  assert.ok(['default', 'kube-public'].includes(namespace))
  const resource = client['compute.ironcore.dev'].machines
  const controller = new AbortController()
  const stats = { list: 0, watch: 0, reviews: 0, add: 0, update: 0, delete: 0, invalidations: 0, subscriberErrors: 0 }
  const subscribers = new Set()
  let connected = false; let openedAt = 0; let generation = 0; let started = false; let closed = false
  let response; let pageVersion; let seenNames = new Set(); let seenUIDs = new Set()
  function notify (type) {
    // Notifications deliberately contain no resource objects. Consumers obtain
    // objects only through a freshly authorized snapshot, never these events.
    for (const listener of subscribers) {
      try {
        listener({ type })
      } catch {
        stats.subscriberErrors++
      }
    }
  }
  function invalidate () {
    connected = false
    generation++
    informer?.store.clear()
    stats.invalidations++
    notify('invalidate')
  }
  async function authorize () {
    try {
      for (const verb of ['list', 'watch']) {
        stats.reviews++
        if (!await hasAuthorization({ client }, { resourceAttributes: { group: 'compute.ironcore.dev', resource: 'machines', namespace, verb } })) {
          throw new Error('denied')
        }
      }
    } catch {
      close()
      throw new httpErrors.Forbidden('Local Machine synchronization access is unavailable')
    }
  }
  function validMachine (object) {
    return object?.apiVersion === 'compute.ironcore.dev/v1alpha1' && object.kind === 'Machine' &&
      object.metadata?.namespace === namespace && typeof object.metadata.name === 'string' &&
      /^[a-z0-9][a-z0-9.-]*$/.test(object.metadata.name) && object.metadata.name.length <= 253 && /[a-z0-9]$/.test(object.metadata.name) &&
      typeof object.metadata.uid === 'string' && object.metadata.uid.length > 0 &&
      typeof object.metadata.resourceVersion === 'string' && object.metadata.resourceVersion.length > 0
  }
  const listWatcher = new ListWatcher(async options => {
    invalidate()
    await authorize()
    if (controller.signal.aborted) {
      throw controller.signal.reason
    }
    stats.list++
    try {
      const list = await resource.list(namespace, { ...options, signal: AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) })
      if (controller.signal.aborted) {
        throw controller.signal.reason
      }
      if (!options.searchParams.has('continue')) {
        pageVersion = list.metadata?.resourceVersion
        seenNames = new Set(); seenUIDs = new Set()
      }
      if (list.apiVersion !== 'compute.ironcore.dev/v1alpha1' || list.kind !== 'MachineList' || typeof list.metadata?.resourceVersion !== 'string' || !list.metadata.resourceVersion || list.metadata.resourceVersion !== pageVersion || !Array.isArray(list.items)) {
        throw new Error('invalid list')
      }
      for (const object of list.items) {
        if (!validMachine(object) || seenNames.has(object.metadata.name) || seenUIDs.has(object.metadata.uid)) {
          throw new Error('invalid identity')
        }
        seenNames.add(object.metadata.name); seenUIDs.add(object.metadata.uid)
      }
      if (seenUIDs.size > 1000) {
        throw new Error('proof limit')
      }
      return list
    } catch (error) {
      invalidate()
      if (isExpiredError(error)) {
        throw new StatusError({ code: 410, reason: 'Expired', message: 'Local Machine resourceVersion expired' })
      }
      if (isTooLargeResourceVersionError(error)) {
        throw new StatusError({ code: 504, message: 'Local Machine resourceVersion unavailable' })
      }
      throw new httpErrors.ServiceUnavailable('Local Machine synchronization LIST is unavailable')
    }
  }, async options => {
    await authorize()
    if (controller.signal.aborted) {
      throw controller.signal.reason
    }
    stats.watch++
    try {
      const searchParams = new URLSearchParams(options.searchParams)
      searchParams.set('timeoutSeconds', '5')
      response = await resource.watchList(namespace, {
        ...options,
        // Bound both normal watch lifetime and silent loss. Gardener still owns
        // LIST, reconnect, backoff and resourceVersion/410 recovery.
        searchParams,
        signal: AbortSignal.any([options.signal, AbortSignal.timeout(10000)]),
      })
      if (controller.signal.aborted) {
        response.destroy(); throw controller.signal.reason
      }
      connected = true; openedAt = now()
      notify('sync')
      const active = response
      return {
        destroy: error => active.destroy(error),
        async * [Symbol.asyncIterator] () {
          try {
            for await (const event of active) {
              if (controller.signal.aborted) {
                return
              }
              if (event instanceof Error || !['ADDED', 'MODIFIED', 'DELETED', 'BOOKMARK', 'ERROR'].includes(event.type)) {
                throw new Error('invalid event')
              }
              if (event.type !== 'ERROR' && (event.type === 'BOOKMARK'
                ? event.object?.apiVersion !== 'compute.ironcore.dev/v1alpha1' || event.object.kind !== 'Machine' || !event.object.metadata?.resourceVersion
                : !validMachine(event.object))) {
                throw new Error('invalid identity')
              }
              yield event.type === 'ERROR'
                ? { type: 'ERROR', object: { code: event.object?.code === 410 ? 410 : 503, message: 'Local Machine watch status error' } }
                : event
            }
            // Even normal EOF requires a new LIST before serving objects. Do
            // not reuse upstream hasSynced as a connection freshness indicator.
            throw new Error('watch ended')
          } catch (error) {
            // Preserve Kubernetes ERROR/410 events for the original Reflector;
            // sanitize transport errors before they reach its logger.
            if (error.name === 'AbortError') {
              throw error
            }
            throw new httpErrors.ServiceUnavailable('Local Machine synchronization WATCH ended')
          } finally {
            invalidate()
            active.destroy()
            if (response === active) {
              response = undefined
            }
          }
        },
      }
    } catch {
      invalidate()
      throw new httpErrors.ServiceUnavailable('Local Machine synchronization WATCH is unavailable')
    }
  }, resource.constructor)
  const informer = Informer.create(listWatcher, { strategy: 'mostRecentPaginated', pageSize: 1 })
  const handlers = new Map(['add', 'update', 'delete'].map(type => [type, () => {
    stats[type]++ // eslint-disable-line security/detect-object-injection -- fixed event names
    if (connected) {
      notify(type)
    }
  }]))
  for (const [type, handler] of handlers) {
    informer.on(type, handler)
  }
  function available () {
    if (connected && now() - openedAt >= 10000) {
      invalidate()
    }
    return !closed && connected && informer.hasSynced
  }
  function close () {
    if (closed) {
      return
    }
    closed = true
    controller.abort()
    informer.abort()
    response?.destroy()
    response = undefined
    invalidate()
    for (const [type, handler] of handlers) {
      informer.off(type, handler)
    }
    subscribers.clear()
    signal?.removeEventListener('abort', close)
  }
  signal?.addEventListener('abort', close, { once: true })
  if (signal?.aborted) {
    close()
  }
  return {
    stats,
    get ready () {
      return available()
    },
    get initialHasSynced () {
      return informer.hasSynced
    },
    start () {
      assert.ok(!started && !closed, 'Proof must start once with a live scope')
      started = true
      informer.run(controller.signal)
    },
    async snapshot () {
      if (!available()) {
        throw new httpErrors.ServiceUnavailable('Local Machine synchronization is not ready')
      }
      const observedGeneration = generation
      await authorize()
      if (!available() || generation !== observedGeneration) {
        throw new httpErrors.ServiceUnavailable('Local Machine synchronization changed during authorization')
      }
      return structuredClone(informer.store.list())
    },
    subscribe (listener) {
      assert.ok(!closed && typeof listener === 'function')
      subscribers.add(listener)
      return () => subscribers.delete(listener)
    },
    close,
  }
}
