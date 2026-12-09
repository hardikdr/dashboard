// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import {
  lstatSync,
  readFileSync,
  openSync,
  writeFileSync,
  fsyncSync,
  closeSync,
  renameSync,
  unlinkSync,
  existsSync,
} from 'node:fs'

const rbac = 'rbac.authorization.k8s.io/v1'
const ownershipKey = 'dashboard.ironcore.dev/lifecycle-test'
const label = name => typeof name === 'string' && name.length <= 63 && /^[a-z0-9-]+$/.test(name) && /^[a-z0-9]/.test(name) && /[a-z0-9]$/.test(name)
export function privateFile (path, directory = false) {
  const stat = lstatSync(path)
  assert.ok(!stat.isSymbolicLink() && stat.uid === process.getuid() && !(stat.mode & 0o077))
  assert.ok(directory ? stat.isDirectory() : stat.isFile())
}
export function atomicJSON (path, value) {
  privateFile(dirname(path), true)
  if (existsSync(path)) {
    privateFile(path)
  }
  const temporary = path + '.' + randomUUID()
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, path)
  const directory = openSync(dirname(path), 'r')
  try {
    fsyncSync(directory)
  } finally {
    closeSync(directory)
  }
}
export function developerRBAC (scope) {
  const { name, namespace, names, testId } = scope
  assert.ok(label(name) && label(namespace) && label(testId))
  assert.ok(Array.isArray(names) && names.length > 0 && names.length <= 3 && new Set(names).size === names.length)
  assert.ok(names.every(n => label(n) && n.length <= 56 && n.startsWith('dashboard-dev-e2e-' + testId + '-')))
  for (const field of ['networkNames', 'volumeClassNames', 'volumePoolNames']) {
    assert.ok(Array.isArray(scope[field]) && scope[field].every(label))
  }
  const metadata = { name, namespace, annotations: { [ownershipKey]: testId } }
  const subject = { kind: 'ServiceAccount', name, namespace }
  const writeRules = [['compute', 'machines', ''], ['networking', 'networkinterfaces', '-nic'], ['storage', 'volumes', '-volume']].flatMap(([group, resource, suffix]) => [
    { apiGroups: [group + '.ironcore.dev'], resources: [resource], verbs: ['create'] },
    { apiGroups: [group + '.ironcore.dev'], resources: [resource], resourceNames: names.map(n => n + suffix), verbs: ['get', 'patch', 'delete'] },
  ])
  if (scope.networkNames.length) {
    writeRules.push({ apiGroups: ['networking.ironcore.dev'], resources: ['networks'], resourceNames: scope.networkNames, verbs: ['get'] })
  }
  const readRules = [
    { apiGroups: [''], resources: ['namespaces'], resourceNames: ['kube-system', namespace], verbs: ['get'] },
    { apiGroups: ['compute.ironcore.dev'], resources: ['machineclasses'], resourceNames: ['t3-small'], verbs: ['get'] },
    { apiGroups: ['compute.ironcore.dev'], resources: ['machinepools'], resourceNames: ['ironcore-in-a-box-control-plane'], verbs: ['get'] },
    { apiGroups: ['authorization.k8s.io'], resources: ['selfsubjectaccessreviews'], verbs: ['create'] },
  ]
  for (const [resource, field] of [['volumeclasses', 'volumeClassNames'], ['volumepools', 'volumePoolNames']]) {
    if (scope[field].length) {
      readRules.push({ apiGroups: ['storage.ironcore.dev'], resources: [resource], resourceNames: scope[field], verbs: ['get'] })
    }
  }
  return [
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata, automountServiceAccountToken: false },
    { apiVersion: rbac, kind: 'Role', metadata, rules: writeRules },
    { apiVersion: rbac, kind: 'RoleBinding', metadata, subjects: [subject], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name } },
    { apiVersion: rbac, kind: 'ClusterRole', metadata: { name, annotations: metadata.annotations }, rules: readRules },
    { apiVersion: rbac, kind: 'ClusterRoleBinding', metadata: { name, annotations: metadata.annotations }, subjects: [subject], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name } },
  ]
}
export function collection (object) {
  const plural = new Map([['ServiceAccount', 'serviceaccounts'], ['Role', 'roles'], ['RoleBinding', 'rolebindings'], ['ClusterRole', 'clusterroles'], ['ClusterRoleBinding', 'clusterrolebindings']]).get(object.kind)
  assert.ok(plural)
  const root = object.kind === 'ServiceAccount' ? '/api/v1' : '/apis/' + rbac
  return root + (object.metadata.namespace ? '/namespaces/' + object.metadata.namespace : '') + '/' + plural
}
async function absent (request, path) {
  try {
    await request(path)
  } catch (err) {
    if (err.statusCode === 404) {
      return
    }
    throw err
  }
  throw new Error('Existing object cannot be adopted: ' + path)
}
async function verifyObjects (request, objects, receipts) {
  assert.equal(receipts.length, objects.length)
  for (const [index, object] of objects.entries()) {
    const actual = await request(collection(object) + '/' + object.metadata.name)
    assert.equal(actual.metadata.uid, receipts[index].uid, 'Provisioned UID changed')
    assert.ok(actual.metadata.resourceVersion && !actual.metadata.deletionTimestamp)
    for (const field of ['apiVersion', 'kind', 'rules', 'subjects', 'roleRef', 'automountServiceAccountToken']) {
      if (object[field] !== undefined) {
        assert.ok(isDeepStrictEqual(actual[field], object[field]), 'Provisioned permissions or identity changed')
      }
    }
    assert.equal(actual.metadata.namespace, object.metadata.namespace)
    assert.equal(actual.metadata.name, object.metadata.name)
    assert.equal(actual.metadata.annotations?.[ownershipKey], object.metadata.annotations[ownershipKey])
  }
}
// An operator-only helper. The dashboard never receives administrator credentials,
// provisions RBAC or invokes this tool. Renewal keeps all grants and the SA UID.
export async function localDeveloper ({ action, scope, cluster, request, directory }) {
  assert.ok(['provision', 'renew'].includes(action))
  privateFile(directory, true)
  assert.ok(new URL(scope.server).protocol === 'https:' && new URL(scope.server).hostname === '127.0.0.1')
  assert.equal(cluster.server, scope.server)
  assert.ok(cluster['certificate-authority-data'] && !cluster['insecure-skip-tls-verify'] && !cluster['proxy-url'] && !cluster['tls-server-name'])
  const objects = developerRBAC(scope)
  for (const [name, uid] of [['kube-system', scope.clusterUID], [scope.namespace, scope.namespaceUID]]) {
    assert.ok(typeof uid === 'string' && uid)
    const ns = await request('/api/v1/namespaces/' + name)
    assert.equal(ns.kind, 'Namespace'); assert.equal(ns.metadata.name, name); assert.equal(ns.metadata.uid, uid)
    assert.ok(!ns.metadata.deletionTimestamp)
  }
  const path = directory + '/provisioning.json'
  const writer = directory + '/writer.json'
  const lock = openSync(directory + '/credential.lock', 'wx', 0o600)
  try {
    let record
    if (action === 'provision') {
      assert.ok(!existsSync(path), 'Provisioning was already attempted; inspect actual state instead of retrying')
      for (const object of objects) {
        await absent(request, collection(object) + '/' + object.metadata.name)
      }
      record = { version: 1, scope, cluster, objects, receipts: [], attemptedAt: new Date().toISOString() }
      atomicJSON(path, record)
      for (const object of objects) {
        record.pending = { kind: object.kind, name: object.metadata.name }; atomicJSON(path, record)
        const actual = await request(collection(object), 'POST', object)
        assert.equal(actual.kind, object.kind); assert.equal(actual.metadata.name, object.metadata.name); assert.equal(actual.metadata.namespace, object.metadata.namespace)
        assert.ok(actual.metadata.uid && actual.metadata.resourceVersion)
        record.receipts.push({ kind: actual.kind, namespace: actual.metadata.namespace, name: actual.metadata.name, uid: actual.metadata.uid, resourceVersion: actual.metadata.resourceVersion })
        delete record.pending; atomicJSON(path, record)
      }
    } else {
      privateFile(path)
      record = JSON.parse(readFileSync(path, 'utf8'))
      assert.ok(record.version === 1 && isDeepStrictEqual(record.scope, scope) && isDeepStrictEqual(record.cluster, cluster) && isDeepStrictEqual(record.objects, objects) && !record.pending)
    }
    await verifyObjects(request, objects, record.receipts)
    const token = (await request(collection(objects[0]) + '/' + scope.name + '/token', 'POST', { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec: { expirationSeconds: 31536000 } })).status
    const claims = JSON.parse(Buffer.from(token.token.split('.')[1], 'base64url').toString())
    assert.equal(claims.sub, 'system:serviceaccount:' + scope.namespace + ':' + scope.name)
    assert.equal(claims['kubernetes.io']?.serviceaccount?.uid, record.receipts[0].uid)
    assert.ok(Number.isFinite(claims.exp) && claims.exp * 1000 > Date.now() + 30000)
    assert.equal(new Date(token.expirationTimestamp).getTime(), claims.exp * 1000)
    await verifyObjects(request, objects, record.receipts)
    atomicJSON(writer, { apiVersion: 'v1', kind: 'Config', 'current-context': scope.name, clusters: [{ name: scope.name, cluster }], contexts: [{ name: scope.name, context: { cluster: scope.name, user: scope.name, namespace: scope.namespace } }], users: [{ name: scope.name, user: { token: token.token } }] })
    record.tokenExpirationTimestamp = token.expirationTimestamp; record.renewedAt = new Date().toISOString(); atomicJSON(path, record)
    return { writerFile: writer, expires: token.expirationTimestamp, receipts: record.receipts }
  } finally {
    closeSync(lock); unlinkSync(directory + '/credential.lock')
  }
}
