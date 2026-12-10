import { expect, it } from 'vitest';
import type { SoundMapEntry } from '../../storage/soundMapRepository';
import { extractTagTrailingNumber, matchTagsByTrailingNumber, splitTagDisplay } from './tagNumberMatch';

it.each([
  ['261017-A004', 4], ['A004', 4], ['B012', 12], [' CARD-04 ', 4],
  ['Demo 01', 1], ['A000', 0], ['ABC', null], ['A4B', null], ['', null],
])('extracts the trailing number from %j', (label, expected) => {
  expect(extractTagTrailingNumber(label)).toBe(expected);
});

it.each([
  [' 261017-a004 ', 'A004', '261017'],
  ['261017-z012', 'Z012', '261017'],
  ['  A004 ', 'A004', null],
  ['26101-A004', '26101-A004', null],
  ['261017-AA004', '261017-AA004', null],
  [' CARD-04 ', 'CARD-04', null],
])('splits the display label %j', (label, primary, datePrefix) => {
  expect(splitTagDisplay(label)).toEqual({ primary, datePrefix });
});

function entry(label: string, categoryCode: SoundMapEntry['categoryCode'] = null, createdAt = '2026-10-17T00:00:00Z'): SoundMapEntry {
  return { label, categoryCode, createdAt, id: label, token: label, durationSeconds: 12, location: null };
}

const numericLabels = ['001', '004', '014', '040', '1000'];
it.each(numericLabels)('displays and matches only numeric serial %s', label => {
  const entries = numericLabels.map(value => entry(value));
  expect(extractTagTrailingNumber(label)).toBe(Number(label));
  expect(splitTagDisplay(label)).toEqual({ primary: label, datePrefix: null });
  expect(matchTagsByTrailingNumber(entries, String(Number(label)))).toEqual([entry(label)]);
});

it('matches exact positive suffixes and sorts by category, newest time, then label', () => {
  const other = entry('CARD-04');
  const d = entry('d004');
  const c = entry('A04', 'C');
  const b = entry('B004');
  const older = entry('261017-A004', 'A');
  const newer = entry('261018-A004', 'A', '2026-10-18T00:00:00Z');
  const tie = entry('A004');
  const entries = [other, d, c, b, tie, older, newer, entry('A014'), entry('A040'), entry('A000')];
  for (const digits of ['4', '004', 'A-0 04']) {
    expect(matchTagsByTrailingNumber(entries, digits)).toEqual([newer, older, tie, b, c, d, other]);
  }
  expect(entries[0]).toBe(other);
});

it.each(['', 'ABC', '４', '0', '000', '99'])('returns no matches for %j', digits => {
  expect(matchTagsByTrailingNumber([entry('A000'), entry('A004')], digits)).toEqual([]);
});
