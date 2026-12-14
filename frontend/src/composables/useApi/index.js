//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import { markRaw } from 'vue'

import { showcaseApi } from '@/ironcore/showcase/config'

import { registry } from './fetch'

export const useApi = () => {
  return markRaw(showcaseApi)
}

export const useInterceptors = () => {
  return markRaw(registry)
}
