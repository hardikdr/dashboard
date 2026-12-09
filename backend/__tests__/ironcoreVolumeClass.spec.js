// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { readVolumeClasses } from '../lib/ironcore/volumeClass.js'
import { readVolumes } from '../lib/ironcore/volume.js'
vi.unmock('p-limit')
vi.mock('../lib/ironcore/volume.js', () => ({ readVolumes: vi.fn() }))
const version = 'storage.ironcore.dev/v1alpha1'
const item = (name = 'shared') => ({ apiVersion: version, kind: 'VolumeClass', metadata: { name, uid: name, managedFields: [{ manager: 'api' }] }, capabilities: { storage: '1Ti', iops: '1000' }, resizePolicy: 'ExpandOnly', unknown: { kept: true } })
const volume = (name = 'v', className = 'shared', uid = name) => ({ metadata: { name, namespace: 'dev-namespace', uid }, spec: { volumeClassRef: { name: className } } })
const scope = { namespaces: ['dev-namespace'], zone: 'dev-zone' }
let client, classes, review, read
beforeEach(() => {
  readVolumes.mockResolvedValue({ items: [volume()] })
  classes = { list: vi.fn().mockResolvedValue({ apiVersion: version, kind: 'VolumeClassList', items: [item()] }), get: vi.fn().mockImplementation(async name => item(name)) }
  review = vi.fn().mockResolvedValue({ status: { allowed: true } })
  client = { 'storage.ironcore.dev': { volumeclasses: classes }, 'authorization.k8s.io': { selfsubjectaccessreviews: { create: review } } }
  read = vi.fn((resource, method, operation) => operation())
})
it('deduplicates actual Volume references, preserves full objects and rechecks scoped Volumes and exact storage GET', async () => {
  readVolumes.mockResolvedValue({ items: [volume(), volume('second')] })
  expect(await readVolumeClasses(client, scope, read)).toEqual({ apiVersion: version, kind: 'VolumeClassList', items: [item()] })
  expect(classes.get).toHaveBeenCalledExactlyOnceWith('shared')
  expect(classes.list).not.toHaveBeenCalled()
  expect(readVolumes).toHaveBeenCalledTimes(2)
  expect(readVolumes).toHaveBeenCalledWith(client, { namespace: 'dev-namespace', zone: 'dev-zone' }, read)
  expect(review.mock.calls.map(([body]) => body.spec.resourceAttributes)).toEqual(Array(2).fill({ group: 'storage.ironcore.dev', resource: 'volumeclasses', verb: 'get', name: 'shared' }))
})
it('rejects direct unrelated classes before GET and serves referenced direct URLs', async () => {
  await expect(readVolumeClasses(client, { ...scope, name: 'unrelated' }, read)).rejects.toMatchObject({ statusCode: 404 })
  expect(classes.get).not.toHaveBeenCalled()
  expect(await readVolumeClasses(client, { ...scope, name: 'shared' }, read)).toEqual(item())
})
it.each(['reference', 'uid', 'namespace', 'authorization', 'unavailable'])('fails closed on changed %s after read', async change => {
  classes.get.mockImplementation(async () => {
    if (change === 'reference') {
      readVolumes.mockResolvedValue({ items: [volume('v', 'other')] })
    }
    if (change === 'uid') {
      readVolumes.mockResolvedValue({ items: [volume('v', 'shared', 'replacement')] })
    }
    if (change === 'namespace') {
      readVolumes.mockResolvedValue({ items: [{ ...volume(), metadata: { name: 'v', uid: 'v', namespace: 'outside' } }] })
    }
    if (change === 'authorization') {
      review.mockResolvedValue({ status: { allowed: false } })
    }
    if (change === 'unavailable') {
      readVolumes.mockRejectedValue({ statusCode: 503 })
    }
    return item()
  })
  await expect(readVolumeClasses(client, scope, read)).rejects.toHaveProperty('statusCode')
})
it.each([{ kind: 'Volume' }, { apiVersion: 'storage.ironcore.dev/v9' }, { metadata: { name: 'wrong', uid: 'uid' } }, { metadata: { name: 'shared', namespace: 'dev-namespace', uid: 'uid' } }, { metadata: { name: 'shared' } }])('rejects incorrect identity %j', async patch => {
  classes.get.mockResolvedValue({ ...item(), ...patch })
  await expect(readVolumeClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('fails on missing or denied referenced reads, invalid references and overflow without partial results', async () => {
  classes.get.mockRejectedValue({ statusCode: 404 })
  await expect(readVolumeClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 404 })
  readVolumes.mockResolvedValue({ items: [volume('v', '../bad')] })
  await expect(readVolumeClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
  readVolumes.mockResolvedValue({ items: Array.from({ length: 201 }, (_, i) => volume('v' + i, 'c' + i)) })
  await expect(readVolumeClasses(client, scope, read)).rejects.toMatchObject({ statusCode: 503 })
})
it('retains independent Local cluster LIST/GET with strict complete-list validation and authorization', async () => {
  expect((await readVolumeClasses(client, {}, read)).items).toEqual([item()])
  expect(await readVolumeClasses(client, { name: 'shared' }, read)).toEqual(item())
  expect(readVolumes).not.toHaveBeenCalled()
  classes.list.mockResolvedValue({ apiVersion: version, kind: 'VolumeClassList', items: [item()], metadata: { continue: 'next' } })
  await expect(readVolumeClasses(client, {}, read)).rejects.toMatchObject({ statusCode: 503 })
  review.mockResolvedValue({ status: { allowed: false } })
  await expect(readVolumeClasses(client, {}, read)).rejects.toMatchObject({ statusCode: 403 })
})
