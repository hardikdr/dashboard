// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import { isLocal } from './mode'
import { localApi } from './localApi'
import { localTarget } from './target'

// Color values and logo come from the preserved IronCore Dashboard.
// Only Gardener's supported customization tokens are mapped; no legacy CSS.
// Primary color can be overridden at runtime via localStorage:
//   localStorage.setItem('ironcore/primary-color', '#4177aa'); location.reload()
// Reset:
//   localStorage.removeItem('ironcore/primary-color'); location.reload()
const DEFAULT_PRIMARY_LIGHT = '#1565c0'
const DEFAULT_PRIMARY_DARK = '#90caf9'

function getStoredPrimary () {
  try {
    const v = localStorage.getItem('ironcore/primary-color')
    return v && /^#[a-f0-9]{6}$/i.test(v) ? v : null
  } catch {
    return null
  }
}

// Lighten a hex color by mixing it toward white by `amount` (0–1).
function lightenHex (hex, amount) {
  const [r, g, b] = hex.replace('#', '').match(/../g).map(x => parseInt(x, 16))
  const mix = v => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')
  return '#' + mix(r) + mix(g) + mix(b)
}

// Darken a hex color by mixing it toward black by `amount` (0–1).
function darkenHex (hex, amount) {
  const [r, g, b] = hex.replace('#', '').match(/../g).map(x => parseInt(x, 16))
  const mix = v => Math.round(v * (1 - amount)).toString(16).padStart(2, '0')
  return '#' + mix(r) + mix(g) + mix(b)
}

function makeThemes () {
  const stored = getStoredPrimary()
  const lightPrimary = stored ?? DEFAULT_PRIMARY_LIGHT
  const darkPrimary = stored ? lightenHex(stored, 0.45) : DEFAULT_PRIMARY_DARK
  // When a custom primary is set, derive sidebar from it (deep navy); otherwise keep near-black default.
  const lightSidebar = stored ? darkenHex(stored, 0.55) : '#191c23'
  const darkSidebar = stored ? darkenHex(stored, 0.65) : '#191c23'
  return {
    light: {
      primary: lightPrimary,
      anchor: lightPrimary,
      secondary: '#475569',
      info: '#2563eb',
      success: '#16865b',
      warning: '#b45309',
      error: '#c2413b',
      unknown: '#5f6b7a',
      background: '#f6f7f9',
      surface: '#ffffff',
      'surface-variant': '#f1f3f6',
      'on-surface-variant': '#5f6b7a',
      'on-surface': '#17202a',
      'main-background': lightSidebar,
      'main-navigation-title': '#f1f5f9',
      'toolbar-background': lightPrimary,
      'toolbar-title': '#ffffff',
    },
    dark: {
      primary: darkPrimary,
      anchor: darkPrimary,
      secondary: '#94a3b8',
      info: '#60a5fa',
      success: '#4ade9a',
      warning: '#fbbf24',
      error: '#fb7185',
      unknown: '#aab2c0',
      background: '#111318',
      surface: '#191c23',
      'surface-variant': '#222630',
      'on-surface-variant': '#aab2c0',
      'on-surface': '#f1f5f9',
      'main-background': darkSidebar,
      'main-navigation-title': '#f1f5f9',
      'toolbar-background': darkPrimary,
      'toolbar-title': '#17202a',
    },
  }
}

export const showcaseConfiguration = {
  avatarSource: 'none',
  branding: {
    productName: 'IronCore',
    productTitle: 'IronCore',
    documentTitle: 'IronCore Dashboard',
    productLogoUrl: '/ironcore-logo.png',
    productSlogan: 'Infrastructure at Scale',
    get productTitleSuperscript () {
      return isLocal ? localTarget.value.id : 'showcase'
    },
  },
  get themes () {
    return makeThemes()
  },
}

// These are namespace contexts, not Gardener Project objects or live targets.
export const namespaceContexts = isLocal
  ? []
  : Object.freeze([
    { name: 'default', title: 'Local fixtures' },
    { name: 'lab', title: 'Lab fixtures' },
  ])

export const showcaseApi = Object.freeze({
  async getInfo () {
    if (isLocal) {
      return localApi.getInfo()
    }
    return { data: { version: '1.86.3 · IronCore fixture showcase' } }
  },
  async getConfiguration () {
    return { data: showcaseConfiguration }
  },
})
