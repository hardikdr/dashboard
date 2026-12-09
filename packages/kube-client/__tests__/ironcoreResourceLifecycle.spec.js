// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import Compute from '../lib/resources/IronCoreCompute.js'
import Networking from '../lib/resources/IronCoreNetworking.js'
import Storage from '../lib/resources/IronCoreStorage.js'
const { default: { mockClient } } = await import('@gardener-dashboard/request')

it.each([[Networking.NetworkInterface, 'networkinterfaces', 'ips'], [Storage.Volume, 'volumes', 'resources'], [Compute.Machine, 'machines', 'networkInterfaces']])('uses narrow UID/version-conditioned transport for %s', async (Resource, plural, field) => {
  mockClient.request.mockImplementation((...args) => args)
  const resource = new Resource({ url: 'http://example.org' })
  const create = await resource.dryRunCreate('default', { kind: Resource.names.kind })
  expect(create[0]).toBe('namespaces/default/' + plural)
  expect(create[1].searchParams.get('dryRun')).toBe('All')
  const result = await resource.patchApprovedSpec('default', 'owned', 'uid', '42', { [field]: [] }, true)
  expect(result[0]).toBe('namespaces/default/' + plural + '/owned')
  expect(result[1].json).toEqual([{ op: 'test', path: '/metadata/uid', value: 'uid' }, { op: 'test', path: '/metadata/resourceVersion', value: '42' }, { op: 'add', path: '/spec/' + field, value: [] }])
  expect(result[1].searchParams.get('dryRun')).toBe('All')
  expect(() => resource.patchApprovedSpec('default', 'owned', 'uid', '42', { power: 'Off' })).toThrow()
  expect(() => resource.patchApprovedSpec('default', 'owned', '', '42', { [field]: [] })).toThrow()
  for (const method of ['create', 'delete', 'update', 'mergePatch', 'jsonPatch']) expect(resource[method]).toBeUndefined()
})
