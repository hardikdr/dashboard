//
// SPDX-FileCopyrightText: Contributors to the Gardener project
// SPDX-FileCopyrightText: 2026 IronCore contributors
//
// SPDX-License-Identifier: Apache-2.0
//

import {
  ref,
  toRef,
  shallowRef,
  computed,
  reactive,
  unref,
  watch,
} from 'vue'
import { useTheme } from 'vuetify'
import { dump as yamlDump } from 'js-yaml'

import { useLocalStorageStore } from '@/store/localStorage'

import { useLogger } from '@/composables/useLogger'

import get from 'lodash/get'

export function useMachineYaml (initialValue, options = {}) {
  const {
    logger = useLogger(),
    theme = useTheme(),
    localStorageStore = useLocalStorageStore(),
  } = options

  const touched = ref(false)
  const clean = ref(true)
  const showManagedFields = ref(false)
  const renderWhitespaces = toRef(localStorageStore, 'renderEditorWhitespaces')
  const historySize = shallowRef({
    undo: 0,
    redo: 0,
  })
  const helpTooltip = reactive({
    visible: false,
    posX: 0,
    posY: 0,
    property: undefined,
    type: undefined,
    description: undefined,
  })

  const isReadOnly = computed(() => {
    return !unref(options.editing) || !!unref(options.saving)
  })

  const isDarkMode = computed(() => {
    return !!theme.global.current.value?.dark
  })

  const machineItem = computed(() => {
    const value = unref(initialValue)
    if (!value) {
      return null
    }
    // Serialize the complete received object, including unknown and managed fields.
    return value
  })

  const filename = computed(() => {
    const name = get(machineItem.value, ['metadata', 'name'], 'unnamed')
    return (options.resourceKind ?? 'machine') + '--' + name + '.yaml'
  })
  const schemaDefinition = shallowRef(null) // No Shoot/Seed schema or API requests.
  const ready = ref(false)
  const error = ref(null)
  let loadId = 0

  let cm = null

  async function loadEditor (element) {
    const id = ++loadId
    ready.value = false
    error.value = null
    try {
      const { useCodemirror } = await import('@/composables/useCodemirror')
      if (id !== loadId) {
        return
      }
      cm = useCodemirror(element, {
        ...options,
        schemaDefinition,
        doc: yamlDump(machineItem.value),
        onDocChanged ({ modified, undoDepth, redoDepth }) {
          if (!touched.value && modified) {
            touched.value = true
          }
          clean.value = !modified
          historySize.value = {
            undo: undoDepth,
            redo: redoDepth,
          }
          options.onDocumentChanged?.(cm?.getDocValue())
        },
        showTooltip (props) {
          Object.assign(helpTooltip, props)
          helpTooltip.visible = true
        },
        hideTooltip () {
          helpTooltip.visible = false
        },
        readOnly: isReadOnly.value,
        darkMode: isDarkMode.value,
      })
      cm.dispatchWhitespaceEffect(renderWhitespaces.value)
      ready.value = true
    } catch (err) {
      if (id !== loadId) {
        return
      }
      error.value = 'The YAML viewer could not be loaded.'
      logger.error('Failed to create codemirror instance: %s', err.message)
    }
  }

  function destroyEditor () {
    loadId++
    cm?.destroy()
    cm = null
  }

  function setEditorValue (value) {
    if (value) {
      cm?.setDocValue(yamlDump(value))
      cm?.clearDocHistory?.()
      touched.value = false
      clean.value = true
      historySize.value = { undo: 0, redo: 0 }
    }
  }

  function refreshEditor () {
    setEditorValue(machineItem.value)
  }

  function focusEditor () {
    cm?.focus()
  }

  function getDocumentValue () {
    return cm?.getDocValue()
  }

  function execUndo () {
    cm?.undo()
  }

  function execRedo () {
    cm?.redo()
  }

  watch(renderWhitespaces, value => {
    cm?.dispatchWhitespaceEffect(value)
  })

  watch(isReadOnly, value => {
    cm?.dispatchReadOnlyEffect(value)
  })

  watch(isDarkMode, value => {
    cm?.dispatchThemeEffect(value)
  })

  watch(machineItem, newValue => {
    setEditorValue(newValue)
  })

  return {
    ready,
    error,
    touched,
    clean,
    showManagedFields,
    renderWhitespaces,
    historySize,
    helpTooltip,
    loadEditor,
    destroyEditor,
    getDocumentValue,
    setEditorValue,
    updateDocumentValue (value) {
      cm?.updateDocValue(value)
    },
    refreshEditor,
    focusEditor,
    execUndo,
    execRedo,
    isReadOnly,
    filename,
  }
}
