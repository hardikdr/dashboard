// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import Compute from '../lib/resources/IronCoreCompute.js'
const { default: { mockClient } } = await import('@gardener-dashboard/request')
const body = { apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', metadata: { name: 'disposable', namespace: 'default' }, spec: { machineClassRef: { name: 't3-small' } } }
it('uses original Gardener create transport with fixed dryRun and no caller options', async () => {
  mockClient.request.mockImplementation((...args) => args)
  const resource = new Compute.Machine({ url: 'http://example.org' })
  const dry = await resource.dryRunCreate('default', body, { dryRun: false })
  expect(dry[0]).toBe('namespaces/default/machines')
  expect(dry[1]).toMatchObject({ method: 'post', json: body })
  expect(dry[1].searchParams.get('dryRun')).toBe('All')
  const real = await resource.createApproved('default', body, { dryRun: 'All', status: {} })
  expect(real[0]).toBe('namespaces/default/machines')
  expect(real[1]).toMatchObject({ method: 'post', json: body })
  expect(real[1].searchParams).toBeUndefined()
  for (const method of ['create', 'delete', 'update', 'deleteCollection', 'mergePatch', 'jsonPatch']) {
    expect(resource[method]).toBeUndefined()
  }
})
it('sends atomic DeleteOptions through existing request transport, ignoring force/options', async () => {
  mockClient.request.mockImplementation((...args) => args)
  const resource = new Compute.Machine({ url: 'http://example.org' })
  const result = await resource.deleteApproved('default', 'disposable', 'uid', '42', { gracePeriodSeconds: 0, dryRun: 'All' })
  expect(result[0]).toBe('namespaces/default/machines/disposable')
  expect(result[1]).toMatchObject({ method: 'delete', endStream: false, json: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: 'uid', resourceVersion: '42' }, propagationPolicy: 'Background' } })
  expect(result[1].searchParams).toBeUndefined()
})
it.each([['', '42'], [undefined, '42'], ['uid', ''], ['uid', 42]])('requires UID/version before deletion transport: %s %s', (uid, version) => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  expect(() => resource.deleteApproved('default', 'disposable', uid, version)).toThrow()
})
