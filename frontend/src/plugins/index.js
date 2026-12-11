//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import '@/sass/main.scss'

import { useConfigStore } from '@/store/config'
import { useLoginStore } from '@/store/login'

import {
  isShowcase,
  isLocal,
} from '@/ironcore/showcase/mode'
import { showcaseConfiguration } from '@/ironcore/showcase/config'

import { messagesColor } from '../directives'

import store from './store'
import router from './router'
import vuetify from './vuetify'
import notify from './notify'
import utils from './utils'
import components from './components'

export {
  store,
  router,
  vuetify,
  notify,
  utils,
  components,
}

export function registerPlugins (app) {
  app.use(store)
  if (isShowcase) {
    useConfigStore().setConfiguration(showcaseConfiguration)
    if (isLocal) {
      Object.assign(useLoginStore().branding, showcaseConfiguration.branding)
    }
  }
  app
    .use(router)
    .use(vuetify)
    .use(notify)
    .use(utils)
    .use(components)
    .directive('messagesColor', messagesColor)
}
