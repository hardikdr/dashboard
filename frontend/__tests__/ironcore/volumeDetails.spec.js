// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import {
  mount,
  flushPromises,
} from '@vue/test-utils'
import {
  createPinia,
  setActivePinia,
} from 'pinia'
import {
  createRouter,
  createMemoryHistory,
} from 'vue-router'
import {
  effectScope,
  reactive,
  ref,
  nextTick,
} from 'vue'
import { load as yamlLoad } from 'js-yaml'

import IVolumeDetails from '@/ironcore/showcase/IVolumeDetails.vue'
import IVolumeItem from '@/ironcore/showcase/IVolumeItem.vue'
import { useVolumeDetails } from '@/ironcore/showcase/volumeDetails'
import {
  createShowcaseRoutes,
  volumeItemTabs,
} from '@/ironcore/showcase/router'
import { useMachineYaml } from '@/ironcore/showcase/useMachineYaml'
import { localApi } from '@/ironcore/showcase/localApi'
import { setLocalTarget } from '@/ironcore/showcase/target'
vi.mock('@/ironcore/showcase/mode', () => ({ isShowcase: true, isLocal: true }))
vi.mock('@/ironcore/showcase/localApi', () => ({ localApi: { getVolume: vi.fn(), getVolumeClass: vi.fn(), getVolumePool: vi.fn() } }))
const cm = vi.hoisted(() => ({ useCodemirror: vi.fn() }))
vi.mock('@/composables/useCodemirror', () => cm)
const { createVuetifyPlugin } = global.fixtures.helper
function plugins (router) {
  const pinia = createPinia(); setActivePinia(pinia)
  return { plugins: [pinia, ...(router ? [router] : []), createVuetifyPlugin()], directives: { tooltip: () => {} } }
}
const volume = () => ({ apiVersion: 'storage.ironcore.dev/v1alpha1', kind: 'Volume', metadata: { namespace: 'dev-namespace', name: 'disk', uid: 'volume-uid', generation: 7, resourceVersion: '42', labels: { technical: 'value' }, annotations: { note: 'api' }, ownerReferences: [{ apiVersion: 'compute.ironcore.dev/v1alpha1', kind: 'Machine', name: 'm', uid: 'machine-uid' }], finalizers: ['cleanup'], managedFields: [{ manager: 'actual' }] }, spec: { volumeClassRef: { name: 'class' }, volumePoolRef: { name: 'pool' }, claimRef: { name: 'm', uid: 'machine-uid' }, resources: { storage: '40Gi', 'example.dev/iops': '1000' }, unclaimable: false, dataSource: { osImage: { image: 'image', architecture: 'amd64' } }, encryption: { secretRef: { name: 'key' } } }, status: { state: 'FutureState', volumeID: 'provider-only', access: { driver: 'actual-driver', handle: 'actual-handle', secretRef: { name: 'access' }, volumeAttributes: { transport: 'reported' } }, resources: { storage: '42949672960' }, conditions: [{ type: 'Ready', status: 'Unknown', reason: 'Reported', message: 'Actual condition', observedGeneration: 6, lastTransitionTime: '2026-11-05T12:00:00Z' }] }, unknown: { kept: true } })
it('presents literal resources, configuration, references and conditions while disclosing technical metadata', async () => {
  const item = volume(); const before = JSON.stringify(item)
  const wrapper = mount(IVolumeDetails, { props: { volume: item }, global: plugins() })
  for (const text of ['FutureState', 'Requested · storage40 GiBAPI quantity: 40Gi', 'Reported effective · storage40 GiBAPI quantity: 42949672960', 'example.dev/iops1000', 'VolumeClassclass', 'VolumePoolpool', 'dev-namespace/m', 'Unclaimablefalse', 'image', 'amd64', 'dev-namespace/key', 'Unknown', 'Actual condition']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(wrapper.text()).not.toMatch(/provider-only|actual-driver|actual-handle|technical|machine-uid|volume-uid/)
  expect(wrapper.find('a').exists()).toBe(false)
  await wrapper.find('[data-test="advanced-volume-details"] button').trigger('click'); await flushPromises()
  for (const text of ['provider-only', 'actual-driver', 'actual-handle', 'dev-namespace/access', 'transport: reported', 'technical: value', 'note: api', 'cleanup', 'machine-uid', 'volume-uid', 'Ready: 6']) {
    expect(wrapper.text()).toContain(text)
  }
  expect(JSON.stringify(item)).toBe(before)
  wrapper.unmount()
})
it('keeps absent state, capacity, references and conditions neutral', () => {
  const wrapper = mount(IVolumeDetails, { props: { volume: {} }, global: plugins() })
  expect(wrapper.text()).toContain('Reported stateNot reported')
  expect(wrapper.text()).toContain('RequestedNot reported')
  expect(wrapper.text()).not.toMatch(/Healthy|Available|Attached|Ceph/)
  wrapper.unmount()
})
it('loads direct namespaced URLs, handles NotFound and retry without fixture fallback', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/dev-namespace/volumes/disk')
  localApi.getVolume.mockResolvedValue({ data: volume() })
  const wrapper = mount(IVolumeItem, { global: plugins(router) }); await flushPromises()
  expect(localApi.getVolume).toHaveBeenCalledWith('dev-namespace', 'disk')
  expect(wrapper.text()).toContain('Namespacedev-namespace')
  expect(volumeItemTabs(router.currentRoute.value)[1].to).toMatchObject({ name: 'VolumeItemYaml', params: { namespace: 'dev-namespace', name: 'disk' } })
  cm.useCodemirror.mockReturnValue({ destroy: vi.fn(), setDocValue: vi.fn(), dispatchWhitespaceEffect: vi.fn() })
  await router.push('/namespace/dev-namespace/volumes/disk/yaml'); await flushPromises()
  expect(wrapper.findComponent({ name: 'IMachineYaml' }).props('machine')).toEqual(volume())
  expect(wrapper.findComponent({ name: 'IMachineYaml' }).props('resourceKind')).toBe('volume')
  localApi.getVolume.mockRejectedValueOnce({ statusCode: 404, response: { data: { message: 'Not found' } } })
  await router.push('/namespace/dev-namespace/volumes/missing'); await flushPromises()
  expect(wrapper.text()).toContain('Not Found')
  await wrapper.find('button').trigger('click'); await flushPromises()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('VolumeList'))
  localApi.getVolume.mockRejectedValueOnce({ statusCode: 503, message: 'Unavailable' })
  await router.push('/namespace/default/volumes/disk'); await flushPromises()
  expect(wrapper.text()).toContain('Retry')
  localApi.getVolume.mockResolvedValueOnce({ data: { ...volume(), metadata: { name: 'disk', namespace: 'default' } } })
  await wrapper.find('button').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('Namespacedefault')
  wrapper.unmount()
})
it('preserves complete unknown and managed fields in read-only Gardener YAML', async () => {
  setActivePinia(createPinia())
  cm.useCodemirror.mockReturnValue({ destroy: vi.fn(), setDocValue: vi.fn(), dispatchWhitespaceEffect: vi.fn() })
  const item = ref(volume()); const scope = effectScope()
  const editor = scope.run(() => useMachineYaml(item, { resourceKind: 'volume', theme: { global: { current: ref({ dark: false }) } }, logger: { error: vi.fn() }, localStorageStore: reactive({ renderEditorWhitespaces: false }) }))
  await editor.loadEditor(document.createElement('div'))
  const options = cm.useCodemirror.mock.calls.at(-1)[1]
  expect(yamlLoad(options.doc)).toEqual(item.value)
  expect(options.readOnly).toBe(true)
  expect(editor.filename.value).toBe('volume--disk.yaml')
  scope.stop()
})
it('discards stale detail replies after namespace, name, target and disposal changes', async () => {
  setLocalTarget({ id: 'dev' })
  const route = reactive({ name: 'VolumeItem', params: { namespace: 'dev-namespace', name: 'disk' }, query: {} })
  let oldResolve
  localApi.getVolume.mockImplementationOnce(() => new Promise(resolve => {
    oldResolve = resolve
  }))
  const scope = effectScope(); const detail = scope.run(() => useVolumeDetails(route))
  localApi.getVolume.mockResolvedValueOnce({ data: { ...volume(), metadata: { namespace: 'default', name: 'new' } } })
  route.params = { namespace: 'default', name: 'new' }; await flushPromises()
  oldResolve({ data: volume() }); await flushPromises()
  expect(detail.volume.value.metadata.namespace).toBe('default')
  let targetResolve
  localApi.getVolume.mockImplementationOnce(() => new Promise(resolve => {
    targetResolve = resolve
  }))
  setLocalTarget({ id: 'local' })
  expect(detail.volume.value).toBeNull()
  scope.stop(); targetResolve({ data: volume() }); await nextTick(); await flushPromises()
  expect(detail.volume.value).toBeNull()
})
it.each([['VolumeClass', 'getVolumeClass'], ['VolumePool', 'getVolumePool']])('keeps denied %s links plain and discards old target authorization', async (kind, apiMethod) => {
  const component = kind === 'VolumeClass' ? (await import('@/ironcore/showcase/IVolumeClassReference.vue')).default : (await import('@/ironcore/showcase/IVolumePoolReference.vue')).default
  const router = createRouter({ history: createMemoryHistory(), routes: createShowcaseRoutes() })
  await router.push('/namespace/dev-namespace/volumes/disk')
  setLocalTarget({ id: 'dev' })
  const read = localApi[apiMethod]
  read.mockRejectedValueOnce({ statusCode: 403 })
  const wrapper = mount(component, { props: { name: 'shared' }, global: plugins(router) })
  await flushPromises()
  expect(wrapper.text()).toBe('shared')
  expect(wrapper.find('a').exists()).toBe(false)
  let resolveOld
  read.mockImplementationOnce(() => new Promise(resolve => {
    resolveOld = resolve
  }))
  await wrapper.setProps({ name: 'next' })
  read.mockRejectedValueOnce({ statusCode: 404 })
  setLocalTarget({ id: 'local' }); await flushPromises()
  resolveOld({ data: { kind, metadata: { name: 'next' } } }); await flushPromises()
  expect(wrapper.find('a').exists()).toBe(false)
  wrapper.unmount()
})
