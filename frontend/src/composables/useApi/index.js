//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import { markRaw } from 'vue'

import { isShowcase } from '@/ironcore/showcase/mode'
import { showcaseApi } from '@/ironcore/showcase/config'

import api from './api'
import { registry } from './fetch'

export const useApi = () => {
  return markRaw(isShowcase ? showcaseApi : api)
}

export const useInterceptors = () => {
  return markRaw(registry)
}
