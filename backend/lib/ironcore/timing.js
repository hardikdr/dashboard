// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'

// Protected development diagnostics. Fixed call sites supply labels; never
// retain request inputs, names, bodies, headers, credentials or error messages.
const context = new AsyncLocalStorage()
export async function timeIroncore (label, operation) {
  const sample = context.getStore()
  const start = performance.now()
  try {
    return await operation()
  } finally {
    if (sample && sample.spans.length < 64) {
      sample.spans.push({ label, ms: Math.round((performance.now() - start) * 100) / 100 })
    }
  }
}

export function createIroncoreTiming () {
  const samples = []
  return {
    samples,
    middleware (req, res, next) {
      const parts = req.path.split('/')
      const resource = parts.find(part => ['machines', 'networkinterfaces'].includes(part))
      if (!resource) {
        return next()
      }
      let operation = 'get'
      if (parts.at(-1) === resource) {
        operation = 'list'
      } else if (parts.at(-1) === 'details') {
        operation = 'details'
      }
      const sample = { workflow: resource + '.' + operation, spans: [] }
      const start = performance.now()
      res.once('finish', () => {
        sample.ms = Math.round((performance.now() - start) * 100) / 100
        sample.status = res.statusCode
        samples.push(sample)
        if (samples.length > 20) {
          samples.shift()
        }
      })
      context.run(sample, next)
    },
  }
}
