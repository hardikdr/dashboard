// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { mix } from 'mixwith'
import { IronCoreStorage } from '../groups.js'
import { NamespaceScoped, ClusterScoped, Readable } from '../mixins.js'
import { ApprovedLifecycle } from './IronCoreLifecycle.js'

class Volume extends mix(IronCoreStorage).with(NamespaceScoped, Readable, ApprovedLifecycle) {
  static get names () {
    return { plural: 'volumes', singular: 'volume', kind: 'Volume' }
  }
}

class VolumeClass extends mix(IronCoreStorage).with(ClusterScoped, Readable) {
  static get names () {
    return { plural: 'volumeclasses', singular: 'volumeclass', kind: 'VolumeClass' }
  }
}

class VolumePool extends mix(IronCoreStorage).with(ClusterScoped, Readable) {
  static get names () {
    return { plural: 'volumepools', singular: 'volumepool', kind: 'VolumePool' }
  }
}

export default { Volume, VolumeClass, VolumePool }
