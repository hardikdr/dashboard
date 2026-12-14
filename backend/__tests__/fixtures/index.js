//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import testUtils from '@gardener-dashboard/test-utils'
import config from './config.js'
import * as helper from './helper.js'
import * as env from './env.js'

const { matchers } = testUtils

const fixtures = {
  matchers,
  config,
  helper,
  env,
}

export default fixtures
