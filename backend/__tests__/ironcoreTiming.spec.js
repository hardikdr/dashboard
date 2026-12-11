// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import { EventEmitter } from 'node:events'
import {
  it,
  expect,
} from 'vitest'
import {
  createIroncoreTiming,
  timeIroncore,
} from '../lib/ironcore/timing.js'

it('bounds spans and samples, including failures, without retaining inputs or errors', async () => {
  const timing = createIroncoreTiming()
  for (let i = 0; i < 25; i++) {
    const res = Object.assign(new EventEmitter(), { statusCode: 503 })
    await new Promise(resolve => timing.middleware({ path: '/ironcore/targets/dev/namespaces/private/machines/secret/details' }, res, async () => {
      for (let j = 0; j < 70; j++) {
        await expect(timeIroncore('machines.get', () => Promise.reject(new Error('secret credential')))).rejects.toThrow()
      }
      res.emit('finish'); resolve()
    }))
  }
  expect(timing.samples).toHaveLength(20)
  expect(timing.samples[0].spans).toHaveLength(64)
  expect(timing.samples[0].workflow).toBe('machines.details')
  expect(JSON.stringify(timing.samples)).not.toMatch(/secret|private|credential/)
})
it('isolates interleaved requests and does not measure diagnostic endpoint reads', async () => {
  const timing = createIroncoreTiming()
  const requests = ['machines', 'networkinterfaces'].map(resource => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 })
    return new Promise(resolve => timing.middleware({ path: '/' + resource }, res, async () => {
      await timeIroncore(resource + '.list', () => Promise.resolve())
      res.emit('finish'); resolve()
    }))
  })
  await Promise.all(requests)
  expect(timing.samples.map(sample => sample.spans[0].label)).toEqual(['machines.list', 'networkinterfaces.list'])
  timing.middleware({ path: '/ironcore/measurements' }, new EventEmitter(), () => {})
  expect(timing.samples).toHaveLength(2)
})
