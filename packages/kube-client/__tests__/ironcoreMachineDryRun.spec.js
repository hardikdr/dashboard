// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import Compute from '../lib/resources/IronCoreCompute.js'
const { default: { mockClient } } = await import('@gardener-dashboard/request')

it('reuses Gardener merge-patch transport while exposing only the power dry-run', async () => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  for (const method of ['create', 'update', 'mergePatch', 'jsonPatch', 'delete']) {
    expect(resource[method]).toBeUndefined()
  }
  mockClient.request.mockImplementation((...args) => args)
  const result = await resource.dryRunPower('default', 'real', '42', 'Off', { dryRun: false, status: {} })
  expect(result[0]).toBe('namespaces/default/machines/real')
  expect(result[1].method).toBe('patch')
  expect(result[1].searchParams.get('dryRun')).toBe('All')
  expect(result[1].json).toEqual({ metadata: { resourceVersion: '42' }, spec: { power: 'Off' } })
  expect(result[1].headers['content-type']).toBe('application/merge-patch+json')
})
it.each(['Restart', undefined, null, { power: 'On' }])('rejects non-power input %s before transport', power => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  expect(() => resource.dryRunPower('default', 'real', '42', power)).toThrow()
  expect(() => resource.dryRunPower('default', 'real', '', 'On')).toThrow()
})

it('persists only power using Gardener JSON patch with atomic UID/version tests and no caller options', async () => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  mockClient.request.mockImplementation((...args) => args)
  const result = await resource.persistPower('default', 'real', 'uid', '42', 'On', { status: {}, dryRun: 'All' })
  expect(result[0]).toBe('namespaces/default/machines/real')
  expect(result[1].method).toBe('patch')
  expect(result[1].headers['content-type']).toBe('application/json-patch+json')
  expect(result[1].json).toEqual([
    { op: 'test', path: '/metadata/uid', value: 'uid' },
    { op: 'test', path: '/metadata/resourceVersion', value: '42' },
    { op: 'replace', path: '/spec/power', value: 'On' },
  ])
  expect(result[1].searchParams).toBeUndefined()
})
it.each([
  ['', '42', 'On'], [undefined, '42', 'On'], ['uid', '', 'On'], ['uid', 42, 'On'], ['uid', '42', 'Restart'],
])('rejects invalid persistence arguments before transport: %s %s %s', (...args) => {
  const resource = new Compute.Machine({ url: 'http://example.org' })
  expect(() => resource.persistPower('default', 'real', ...args)).toThrow()
})
