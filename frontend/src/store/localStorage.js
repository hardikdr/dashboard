//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import {
  defineStore,
  acceptHMRUpdate,
} from 'pinia'
import { toRef } from 'vue'
import { useLocalStorage } from '@vueuse/core'

import { useLogger } from '@/composables/useLogger'

import { StorageSerializers } from '@/utils/storageSerializers'

export const useLocalStorageStore = defineStore('localStorage', () => {
  const logger = useLogger()
  const logLevel = toRef(logger, 'logLevel')

  const initialColorScheme = 'auto'
  const colorSchemes = ['light', 'dark', 'auto']
  const colorSchemeSerializer = StorageSerializers.enum(colorSchemes, () => colorScheme.value, initialColorScheme)
  const colorScheme = useLocalStorage('global/color-scheme', initialColorScheme, {
    serializer: colorSchemeSerializer,
    writeDefaults: false,
  })

  const autoLogin = useLocalStorage('global/auto-login', false, {
    serializer: StorageSerializers.flag,
    writeDefaults: false,
  })

  const hiddenMessages = useLocalStorage('global/alert-banner/hidden-messages', {}, {
    serializer: StorageSerializers.json,
    writeDefaults: false,
  })

  return { colorScheme, autoLogin, logLevel, hiddenMessages }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useLocalStorageStore, import.meta.hot))
}
