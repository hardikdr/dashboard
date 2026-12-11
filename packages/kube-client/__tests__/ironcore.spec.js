// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import Compute from '../lib/resources/IronCoreCompute.js'
import Networking from '../lib/resources/IronCoreNetworking.js'
import Storage from '../lib/resources/IronCoreStorage.js'
import { Resources } from '../lib/resources/index.js'
import { http } from '../lib/symbols.js'

const { default: { mockClient } } = await import('@gardener-dashboard/request')

it.each([
  [Compute.Machine, 'compute', 'machines', 'Namespaced'],
  [Compute.MachineClass, 'compute', 'machineclasses', 'Cluster'],
  [Compute.MachinePool, 'compute', 'machinepools', 'Cluster'],
  [Networking.NetworkInterface, 'networking', 'networkinterfaces', 'Namespaced'],
  [Networking.Network, 'networking', 'networks', 'Namespaced'],
  [Storage.VolumePool, 'storage', 'volumepools', 'Cluster'],
  [Storage.VolumeClass, 'storage', 'volumeclasses', 'Cluster'],
  [Storage.Volume, 'storage', 'volumes', 'Namespaced'],
])('registers %s with the served identity, scope and read-only transport', async (Ctor, group, plural, scope) => {
  expect(Ctor.scope).toBe(scope)
  expect(Ctor[http.relativeUrl]).toBe('apis/' + group + '.ironcore.dev/v1alpha1')
  expect(Resources[Ctor.names.kind]).toMatchObject({ apiVersion: group + '.ironcore.dev/v1alpha1', name: plural })
  const resource = new Ctor({ url: 'http://example.org' })
  for (const method of ['create', 'update', 'patch', 'delete']) expect(resource[method]).toBeUndefined()
  expect(typeof resource.watch).toBe(Ctor === Compute.Machine ? 'function' : 'undefined')
  mockClient.request.mockImplementation((...args) => args)
  const result = scope === 'Namespaced' ? await resource.get('default', 'real') : await resource.get('real')
  expect(result).toEqual([scope === 'Namespaced' ? 'namespaces/default/' + plural + '/real' : plural + '/real', { method: 'get' }])
})

it('uses the original namespace-scoped Machine watch and informer without writable methods', async () => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  mockClient.stream.mockResolvedValue({})
  await resource.watchList('default', { resourceVersion: '10', timeoutSeconds: 5 })
  expect(mockClient.stream.mock.calls.at(-1)[0]).toBe('namespaces/default/machines')
  const options = mockClient.stream.mock.calls.at(-1)[1]
  expect(options.searchParams.get('watch')).toBe('true')
  expect(options.searchParams.get('resourceVersion')).toBe('10')
  const informer = resource.informer('default')
  expect(informer.names.kind).toBe('Machine')
  expect(informer.hasSynced).toBe(false)
  informer.abort()
})
