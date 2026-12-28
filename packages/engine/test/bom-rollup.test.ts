import { describe, expect, it } from 'vitest';
import type { MasterRecord } from '@meltek/schema';
import { bomTree, materials } from '../../../apps/web/src/master/BomSheet';

const rec = (kind: string, code: string, data: Record<string, unknown>) => ({ id: code, kind, code, status: 'active', data } as unknown as MasterRecord);

describe('BOM roll-up', () => {
  const rm = rec('rm', 'RM-1', { basePrice: 10 });
  const sfg = rec('sfg', 'SFG-113', { components: [{ item: 'RM-1', quantity: 2 }] });
  const fg = rec('fg', 'FG-067', { components: [{ item: 'SFG-113', quantity: 3 }, { item: 'RM-1', quantity: 1 }] });
  it('counts an SFG used 3 times three times', () => {
    const nodes = bomTree(fg, [rm, sfg, fg]);
    expect(nodes.map(n => [n.record.code, n.need, n.total])).toEqual([['FG-067', 1, 10], ['SFG-113', 3, 20]]);
    expect(nodes.reduce((sum, n) => sum + n.total * n.need, 0)).toBe(70);
  });
  it('multiplies down two levels and adds up shared items', () => {
    const top = rec('fg', 'FG-1', { components: [{ item: 'FG-067', quantity: 2 }, { item: 'SFG-113', quantity: 1 }] });
    const nodes = bomTree(top, [rm, sfg, fg, top]);
    expect(nodes.find(n => n.record.code === 'SFG-113')?.need).toBe(7);
  });
  it('lists each material once, with every place it is used', () => {
    const list = materials(fg, [rm, sfg, fg]);
    expect(list.map(m => [m.code, m.direct, m.need])).toEqual([['SFG-113', 3, 3], ['RM-1', 1, 7]]);
    expect(list[1]?.usedIn.map(use => [use.record.code, use.per, use.need])).toEqual([['FG-067', 1, 1], ['SFG-113', 2, 6]]);
  });
  it('stops on an item inside itself', () => {
    const loop = rec('sfg', 'SFG-9', { components: [{ item: 'SFG-9', quantity: 2 }] });
    expect(bomTree(loop, [loop])[0]?.need).toBe(1);
  });
});
