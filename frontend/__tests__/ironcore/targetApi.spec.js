// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { fetchWrapper } from '@/composables/useApi/fetch'

import { localApi } from '@/ironcore/showcase/localApi'
import {
  localTarget,
  setLocalTarget,
} from '@/ironcore/showcase/target'

vi.mock('@/composables/useApi/fetch', () => ({ fetchWrapper: vi.fn() }))
beforeEach(() => {
  setLocalTarget({ id: 'local' })
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:8447' } })
})
afterEach(() => vi.unstubAllGlobals())
it('uses the configured target in the existing fetch transport and encodes resource identity', async () => {
  fetchWrapper.mockResolvedValue({ data: { id: 'dev', zone: 'dev-zone', namespaces: ['dev-namespace'] } })
  await localApi.getTarget()
  await localApi.getMachineDetails('dev-namespace', 'real')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/machines/real/details')
  expect(localTarget.value.id).toBe('dev')
})
it('rejects a stale response when the target changes during a read', async () => {
  let resolveFirst
  fetchWrapper.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve
  }))
  const pending = localApi.listMachines('default')
  setLocalTarget({ id: 'dev' })
  resolveFirst({ data: { items: ['old-target'] } })
  await expect(pending).rejects.toThrow('configured target changed')
})

it('uses the configured NIC endpoint and rejects stale NIC responses', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValueOnce({ data: { kind: 'NetworkInterface' } })
  await localApi.getNetworkInterface('dev-namespace', 'actual')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/networkinterfaces/actual')
  let resolveRead
  fetchWrapper.mockImplementationOnce(() => new Promise(resolve => {
    resolveRead = resolve
  }))
  const pending = localApi.getNetworkInterface('dev-namespace', 'actual')
  setLocalTarget({ id: 'local' })
  resolveRead({ data: { kind: 'NetworkInterface' } })
  await expect(pending).rejects.toThrow('configured target changed')
})
it('uses a namespace-aware NIC LIST endpoint on the configured target', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValueOnce({ data: { items: [] } })
  await localApi.listNetworkInterfaces('dev-namespace')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/networkinterfaces')
})
it('uses a namespace-aware Network GET with the existing transport and rejects stale target replies', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValueOnce({ data: { kind: 'Network' } })
  await localApi.getNetwork('dev-namespace', 'actual')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/networks/actual')
  let resolveRead
  fetchWrapper.mockImplementationOnce(() => new Promise(resolve => {
    resolveRead = resolve
  }))
  const pending = localApi.getNetwork('dev-namespace', 'actual')
  setLocalTarget({ id: 'local' })
  resolveRead({ data: { kind: 'Network' } })
  await expect(pending).rejects.toThrow('configured target changed')
})

it('uses the protected namespace-aware Network collection endpoint', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValueOnce({ data: { kind: 'NetworkList', items: [] } })
  await localApi.listNetworks('dev-namespace')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/networks')
})

it('uses cluster-scoped MachineClass list and detail paths without namespace parameters', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValue({ data: { items: [] } })
  await localApi.listMachineClasses()
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/machineclasses')
  await localApi.getMachineClass('shared')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/machineclasses/shared')
})
it('uses namespaced Volume collection and encoded GET paths and rejects target changes', async () => {
  setLocalTarget({ id: 'dev' })
  fetchWrapper.mockResolvedValue({ data: { items: [] } })
  await localApi.listVolumes('dev-namespace')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/volumes')
  await localApi.getVolume('dev-namespace', 'actual')
  expect(fetchWrapper).toHaveBeenLastCalledWith('/api/ironcore/targets/dev/namespaces/dev-namespace/volumes/actual')
  let resolveRead
  fetchWrapper.mockImplementationOnce(() => new Promise(resolve => {
    resolveRead = resolve
  }))
  const pending = localApi.getVolume('dev-namespace', 'actual')
  setLocalTarget({ id: 'local' })
  resolveRead({ data: { kind: 'Volume' } })
  await expect(pending).rejects.toThrow('configured target changed')
})

it('fails closed on a mismatched application/backend before changing target state', async () => {
  fetchWrapper.mockResolvedValue({ data: { id: 'local', namespaces: ['default'] } })
  await expect(localApi.getTarget()).rejects.toThrow('origin and configured environment disagree')
  expect(localTarget.value).toEqual({ id: 'local' })
})
