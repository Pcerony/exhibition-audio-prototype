import { describe, expect, it } from 'vitest';
import { formatMemorySerial, memoryBatchDate } from './classification';

describe('recording identity display', () => {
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
