// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0

// Exact decimal arithmetic: never coerce Kubernetes quantities through Number.
// Unknown resource names and unrecognized quantities remain verbatim.
export function formatStorageQuantity (key, value) {
  if (key !== 'storage' || !['string', 'number'].includes(typeof value) || (typeof value === 'number' && !Number.isSafeInteger(value))) {
    return value
  }
  if (String(value).length > 253) {
    return value
  }
  // Bounded input and disjoint suffix alternatives.
  // eslint-disable-next-line security/detect-unsafe-regex
  const match = String(value).match(/^([+-]?)(\d+)(?:\.(\d+))?([KMGTPE]i|[numkMGTPE]|[eE][+-]?\d+)?$/)
  if (!match) {
    return value
  }
  const [, sign, integer, fraction = '', suffix = ''] = match
  const decimal = { n: -9, u: -6, m: -3, '': 0, k: 3, M: 6, G: 9, T: 12, P: 15, E: 18 }
  const binary = ['Ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei']
  let exponent = 0
  if (!suffix.endsWith('i')) {
    exponent = /^[eE][+-]?\d+$/.test(suffix) ? Number(suffix.slice(1)) : decimal[suffix] // eslint-disable-line security/detect-object-injection -- matched SI suffix
  }
  if (fraction.length > 100 || Math.abs(exponent) > 100) {
    return value
  }
  let numerator = BigInt(integer + fraction)
  let denominator = 10n ** BigInt(fraction.length)
  if (suffix.endsWith('i')) {
    numerator *= 1024n ** BigInt(binary.indexOf(suffix) + 1)
  } else if (exponent >= 0) {
    numerator *= 10n ** BigInt(exponent)
  } else {
    denominator *= 10n ** BigInt(-exponent)
  }
  let unit = 0
  while (unit < binary.length && numerator >= denominator * 1024n ** BigInt(unit + 1)) {
    unit++
  }
  denominator *= 1024n ** BigInt(unit)
  const whole = numerator / denominator
  let remainder = numerator % denominator
  let digits = ''
  while (remainder) {
    remainder *= 10n
    digits += String(remainder / denominator)
    remainder %= denominator
  }
  return (sign === '-' && numerator ? '-' : '') + whole + (digits ? '.' + digits : '') + ' ' + (unit ? binary[unit - 1] + 'B' : 'B')
}
