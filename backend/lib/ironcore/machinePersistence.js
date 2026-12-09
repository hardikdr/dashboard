// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import {
  readFileSync,
  statSync,
} from 'node:fs'
import kubeConfig from '@gardener-dashboard/kube-config'
import kubeClient from '@gardener-dashboard/kube-client'
import { isDeepStrictEqual } from 'node:util'
import httpErrors from 'http-errors'

function loadPersistenceConfig (persistence, server) {
  const path = persistence.kubeconfigFile
  assert.equal(typeof path, 'string', 'An explicit dedicated persistence kubeconfig is required')
  // Trusted backend startup path only. Never execute kubeconfig credential plugins.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  assert.equal(statSync(path).mode & 0o077, 0, 'Persistence kubeconfig must be private')
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const config = kubeConfig.parseKubeconfig(readFileSync(path, 'utf8'))
  const cluster = config.currentCluster
  assert.equal(cluster.server, server)
  assert.equal(new URL(server).hostname, '127.0.0.1')
  assert.equal(new URL(server).protocol, 'https:')
  assert.ok(cluster['certificate-authority-data'])
  assert.ok(!cluster['insecure-skip-tls-verify'] && !cluster['proxy-url'] && !cluster['tls-server-name'])
  const user = config.currentUser
  assert.ok(user && Object.keys(user).every(key => ['token', 'client-certificate-data', 'client-key-data'].includes(key)), 'Only explicit static Local persistence credentials are accepted')
  assert.ok(user.token || (user['client-certificate-data'] && user['client-key-data']))
  if (persistence.tokenOnly === true) {
    assert.ok(user.token && Object.keys(user).every(key => key === 'token'), 'Lifecycle requires a dedicated static token credential')
  }
  return config
}

export function createPersistenceClient (persistence, server, options) {
  if (persistence?.enabled !== true) {
    return undefined
  }
  return kubeClient.createConfiguredClient(new kubeConfig.ClientConfig(loadPersistenceConfig(persistence, server)), options)
}

// Operator renews a short-lived SA token into the same private file atomically.
// Reload between requests, retaining the initial endpoint/CA and expected identity.
// No shell, exec plugin, administrator fallback or mutation retry is involved.
export function createReloadingPersistenceProvider (configuration, server, options) {
  if (configuration?.enabled !== true || configuration.development?.enabled !== true) {
    return undefined
  }
  const load = () => {
    const parsed = loadPersistenceConfig({ ...configuration, tokenOnly: true }, server)
    const token = parsed.currentUser.token
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    assert.equal(claims.sub, configuration.development.serviceAccountSubject)
    assert.match(claims.sub, /^system:serviceaccount:[a-z0-9-]+:[a-z0-9-]+$/)
    assert.ok(Number.isFinite(claims.exp) && claims.exp * 1000 > Date.now() + 30000, 'Renew the Local developer token')
    return { client: kubeClient.createConfiguredClient(new kubeConfig.ClientConfig(parsed), options), cluster: parsed.currentCluster }
  }
  const initial = load()
  return async () => {
    try {
      const fresh = load()
      assert.ok(isDeepStrictEqual(fresh.cluster, initial.cluster), 'Developer credential cluster/CA changed')
      return fresh.client
    } catch {
      throw new httpErrors.ServiceUnavailable('Local developer credentials are unavailable. Renew the dedicated ServiceAccount token into its private kubeconfig; no mutation was retried')
    }
  }
}
