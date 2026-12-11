// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

// Opt-in verification against an existing Local Machine. This never creates a
// resource and asserts dryRun=All on every PATCH at the transport boundary.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dump } from 'js-yaml'
import kubeConfig from '@gardener-dashboard/kube-config'
import kubeClient from '@gardener-dashboard/kube-client'
import request from '@gardener-dashboard/request'
import {
  loadEditableMachine,
  validateMachineYaml,
} from '../lib/ironcore/machineEditing.js'

assert.equal(process.argv.length, 4, 'Pass existing namespace and Machine name')
const [, , namespace, name] = process.argv
assert.equal(namespace, 'default')
assert.ok(['dashboard-e2e-machine', 'dashboard-e2e-image-machine'].includes(name))
const raw = execFileSync('kubectl', ['--context', 'kind-ironcore-in-a-box', 'config', 'view', '--minify', '--raw', '-o', 'json'], { encoding: 'utf8' })
const config = kubeConfig.fromKubeconfig(raw)
let dryRuns = 0
const client = kubeClient.createConfiguredClient(config, {
  requestTimeout: 15000,
  hooks: {
    beforeRequest: [options => {
      if (options.method === 'PATCH') {
        assert.equal(options.url.hostname, '127.0.0.1')
        assert.equal(options.url.searchParams.get('dryRun'), 'All')
        assert.equal(options.url.pathname, '/apis/compute.ironcore.dev/v1alpha1/namespaces/' + namespace + '/machines/' + name)
        dryRuns++
      }
      assert.ok(['GET', 'POST', 'PATCH'].includes(options.method))
      if (options.method === 'POST') {
        assert.equal(options.url.pathname, '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews')
      }
    }],
  },
})
assert.equal(client.cluster.server.hostname, '127.0.0.1')
assert.equal(client.cluster.insecureSkipTlsVerify, false)
const before = await loadEditableMachine(client, namespace, name)
const proposed = structuredClone(before)
proposed.spec.power = before.spec.power === 'On' ? 'Off' : 'On'
const changed = await validateMachineYaml(client, namespace, name, dump(proposed))
const unchanged = await validateMachineYaml(client, namespace, name, dump(before))
const after = await loadEditableMachine(client, namespace, name)
assert.deepEqual(after, before, 'Machine changed during verification; inspect before repeating')
assert.equal(dryRuns, 2)
process.stdout.write(JSON.stringify({ namespace, name, effectiveGetAndPatch: true, changed, unchanged, dryRuns, identitySpecAndResourceVersionUnchanged: true }, null, 2))
kubeClient.abortWatcher()
request.globalAgent.destroy()
