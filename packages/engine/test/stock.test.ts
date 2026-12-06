import { describe, expect, it } from 'vitest';
import { reconMoves, stockReconSchema, stockRows } from '@meltek/schema';

describe('stock ledger', () => {
  it('a count books only the difference, per bucket it names', () => {
    const current = { physical: 517.29, damaged: 0, lost: 2, rejected: 0 };
    expect(reconMoves(current, { physical: 500, lost: 2 })).toEqual([{ bucket: 'physical', qty: -17.29 }]);
    expect(reconMoves(current, { damaged: 3 })).toEqual([{ bucket: 'damaged', qty: 3 }]);
    expect(reconMoves(current, { physical: 517.29 })).toEqual([]);
  });

  it('balances fold into one row per known item', () => {
    const rows = stockRows([
      { itemId: 'a', bucket: 'physical', qty: 10.12345, lastAt: '2026-12-01T00:00:00.000Z' },
      { itemId: 'a', bucket: 'damaged', qty: 1, lastAt: '2026-12-03T00:00:00.000Z' },
      { itemId: 'gone', bucket: 'physical', qty: 5, lastAt: '2026-12-02T00:00:00.000Z' },
    ], (id) => (id === 'a' ? 'rm' : null));
    expect(rows).toEqual([{ itemId: 'a', kind: 'rm', qty: { physical: 10.1235, inspection: 0, wip: 0, damaged: 1, lost: 0, rejected: 0 }, lastAt: '2026-12-03T00:00:00.000Z' }]);
  });

  it('a count needs an item and at least one quantity, never a negative one', () => {
    expect(stockReconSchema.safeParse({ itemId: 'a', counted: {} }).success).toBe(false);
    expect(stockReconSchema.safeParse({ itemId: 'a', counted: { physical: -1 } }).success).toBe(false);
    expect(stockReconSchema.parse({ itemId: 'a', counted: { physical: 1.123456 } }).counted.physical).toBe(1.1235);
  });
});
