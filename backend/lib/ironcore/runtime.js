// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import config from '../config/index.js'
import kubeClientModule from '@gardener-dashboard/kube-client'
import {
  createLocalBoundary,
  targets,
  buildDevTarget,
} from './local.js'
import { createViewerProvider } from './viewer.js'
import {
  createPersistenceClient,
  createReloadingPersistenceProvider,
} from './machinePersistence.js'

export const localEnabled = config.ironcoreLocal?.enabled === true
if (localEnabled) {
  assert.equal(config.isProd, false, 'Local administrator credentials are for development only')
  assert.equal(config.metricsHost, '127.0.0.1', 'Local metrics must bind to loopback')
  assert.equal(config.logHttpRequestBody, false, 'Local login bodies must never be logged')
}
const transportMeasurements = { requests: 0, responses: 0, statusCodes: {} }
const devEnabled = localEnabled && config.ironcoreLocal.target === 'dev'
if (localEnabled) {
  assert.ok(!config.ironcoreLocal.target || ['local', 'dev'].includes(config.ironcoreLocal.target))
  assert.ok(!devEnabled || config.ironcoreLocal.machinePersistence?.enabled !== true, 'Dev persistence is forbidden')
  assert.ok(!devEnabled || config.ironcoreLocal.machineLifecycle?.enabled !== true, 'Dev lifecycle mutations are forbidden')
}

let devTargetConfig
if (devEnabled) {
  assert.ok(config.ironcoreLocal.devTargetConfigFile, 'Dev target requires ironcoreLocal.devTargetConfigFile pointing to a JSON config')
  // Path is trusted local startup configuration, never supplied by a browser.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  devTargetConfig = JSON.parse(readFileSync(config.ironcoreLocal.devTargetConfigFile, 'utf8'))
  assert.ok(devTargetConfig?.server && devTargetConfig?.context && devTargetConfig?.zone && devTargetConfig?.namespace && devTargetConfig?.gardenClusterIdentity && devTargetConfig?.shootName && devTargetConfig?.shootNamespace && devTargetConfig?.title, 'devTargetConfigFile must contain server, context, zone, namespace, gardenClusterIdentity, shootName, shootNamespace, title')
}

const options = {
  requestTimeout: 15000,
  hooks: {
    beforeRequest: [() => {
      transportMeasurements.requests++
    }],
    afterResponse: [response => {
      transportMeasurements.responses++
      const code = response.statusCode
      // Numeric transport result, not request input.
      // eslint-disable-next-line security/detect-object-injection
      transportMeasurements.statusCodes[code] = (transportMeasurements.statusCodes[code] ?? 0) + 1
    }],
  },
}
export const localBoundary = localEnabled
  ? createLocalBoundary({
    client: devEnabled ? undefined : kubeClientModule.createDashboardClient(options),
    getClient: devEnabled ? createViewerProvider({ kubeconfigFile: config.ironcoreLocal.viewerKubeconfigFile, identity: config.ironcoreLocal.identity, devTarget: devTargetConfig, options }) : undefined,
    target: devEnabled ? buildDevTarget(devTargetConfig) : targets.local,
    devTargetConfig: devEnabled ? devTargetConfig : undefined,
    identity: devEnabled ? config.ironcoreLocal.identity : 'local-developer',
    transportMeasurements,
    sessionSecrets: config.sessionSecrets,
    // The path is local startup configuration, never supplied by a browser.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    loginSecret: readFileSync(config.ironcoreLocal.loginKeyFile, 'utf8').trim(),
    namespaces: config.ironcoreLocal.namespaces,
    origins: config.ironcoreLocal.origins,
    server: config.apiServerUrl,
    host: config.host,
    lifecycle: config.ironcoreLocal.machineLifecycle,
    lifecycleClient: devEnabled ? undefined : createPersistenceClient({ ...config.ironcoreLocal.machineLifecycle, tokenOnly: true }, config.apiServerUrl, options),
    getLifecycleClient: devEnabled ? undefined : createReloadingPersistenceProvider(config.ironcoreLocal.machineLifecycle, config.apiServerUrl, options),
    persistence: config.ironcoreLocal.machinePersistence,
    persistenceClient: devEnabled ? undefined : createPersistenceClient(config.ironcoreLocal.machinePersistence, config.apiServerUrl, options),
  })
  : null
