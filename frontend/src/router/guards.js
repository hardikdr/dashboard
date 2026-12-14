//
// SPDX-FileCopyrightText: Contributors to the Gardener project
//
// SPDX-License-Identifier: Apache-2.0
//

import {
  createShowcaseBeforeGuards,
  createShowcaseAfterHooks,
} from '@/ironcore/showcase/router'

export function createGlobalBeforeGuards () {
  return createShowcaseBeforeGuards()
}

export function createGlobalResolveGuards () {
  return []
}

export function createGlobalAfterHooks () {
  return createShowcaseAfterHooks()
}
