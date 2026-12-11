// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { mix } from 'mixwith'
import { IronCoreNetworking } from '../groups.js'
import { NamespaceScoped, Readable } from '../mixins.js'
import { ApprovedLifecycle } from './IronCoreLifecycle.js'

class NetworkInterface extends mix(IronCoreNetworking).with(NamespaceScoped, Readable, ApprovedLifecycle) {
  static get names () {
    return { plural: 'networkinterfaces', singular: 'networkinterface', kind: 'NetworkInterface' }
  }
}

class Network extends mix(IronCoreNetworking).with(NamespaceScoped, Readable) {
  static get names () {
    return { plural: 'networks', singular: 'network', kind: 'Network' }
  }
}

export default { NetworkInterface, Network }
