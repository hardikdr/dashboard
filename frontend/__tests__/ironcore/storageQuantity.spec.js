// SPDX-FileCopyrightText: 2026 IronCore contributors
// SPDX-License-Identifier: Apache-2.0
import { formatStorageQuantity } from '@/ironcore/showcase/storageQuantity'
it.each([
  ['40Gi', '40 GiB'], ['42949672960', '40 GiB'], ['53687091200', '50 GiB'],
  ['1025', '1.0009765625 KiB'], ['1.5Gi', '1.5 GiB'], ['1e3', '1000 B'],
  ['9007199254740993', '8.00000000000000088817841970012523233890533447265625 PiB'],
  ['1m', '0.001 B'], ['bogus', 'bogus'], ['-1024', '-1 KiB'],
])('formats %s exactly', (value, expected) => expect(formatStorageQuantity('storage', value)).toBe(expected))
it('preserves unknown resources and unsafe numeric input', () => {
  expect(formatStorageQuantity('example.dev/storage', '1Gi')).toBe('1Gi')
  expect(formatStorageQuantity('iops', '1000')).toBe('1000')
  expect(formatStorageQuantity('storage', 9007199254740992)).toBe(9007199254740992)
})
