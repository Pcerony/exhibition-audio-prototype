import { describe, expect, it } from 'vitest';
import { displayTagCode, formatMemorySerial, memoryBatchDate } from './classification';

describe('recording identity display', () => {
  it.each([
    ['A', '026', 'Inventory 1', 'A026'],
    ['D', '1000', 'Inventory 1', 'D1000'],
    [null, '026', 'Inventory 1', '026'],
    ['E', '026', 'Inventory 1', '026'],
    ['A', 'A026', 'Inventory 1', 'A026'],
    ['A', '026-1', 'Inventory 1', '026-1'],
    [null, null, 'Inventory 1', 'Inventory 1'],
  ])('displays %s / %s / %s as %s', (category, serial, label, expected) => {
    expect(displayTagCode(category, serial, label)).toBe(expected);
  });
  it('uses the submission date in Japan, including the UTC midnight boundary', () => {
    expect(memoryBatchDate('2026-10-16T15:00:00Z')).toBe('2026-10-17');
    expect(memoryBatchDate('2026-10-16T14:59:59Z')).toBe('2026-10-16');
  });
  it('does not truncate a sequence after 999', () => {
    expect(formatMemorySerial(3)).toBe('003');
    expect(formatMemorySerial(1000)).toBe('1000');
  });
  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid sequence %s', sequence => {
    expect(() => formatMemorySerial(sequence)).toThrow(RangeError);
  });
});
