// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

import { shallowRef } from 'vue'

export const localTarget = shallowRef({ id: 'local', title: 'Local · IronCore-in-a-Box' })
export function setLocalTarget (target) {
  const previous = localTarget.value
  if (JSON.stringify(previous) !== JSON.stringify(target)) {
    localTarget.value = target
  }
}
