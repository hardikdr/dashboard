//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import monitorModule from '@gardener-dashboard/monitor'
const { monitorHttpServer } = monitorModule

class LifecycleHooks {
  constructor () {
    // abort controller
    this.ac = new AbortController()
  }

  cleanup () {
    this.ac.abort()
    return Promise.resolve()
  }

  beforeListen (server) {
    // IronCore local mode uses explicit LIST/GET requests, without Gardener informers or sockets.
    monitorHttpServer(server)
    return Promise.resolve()
  }
}

export default () => new LifecycleHooks()
export { LifecycleHooks }
