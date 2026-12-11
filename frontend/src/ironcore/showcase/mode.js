// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

// An explicit build mode; never inferred from cookies or Kubernetes configuration.
export const isLocal = import.meta.env.MODE === 'ironcore-local'
// Shared IronCore shell adapters; data selection uses isLocal explicitly.
export const isShowcase = import.meta.env.MODE === 'showcase' || isLocal
