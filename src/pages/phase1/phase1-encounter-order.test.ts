import { describe, expect, it } from 'vitest';
import { moveEncounterIds, orderEncounters } from './phase1-campaign-home';

describe('moveEncounterIds', () => {
  it('places a row before or after the drop target', () => {
    expect(moveEncounterIds([1, 2, 3], [3], 1, false)).toEqual([3, 1, 2]);
    expect(moveEncounterIds([1, 2, 3], [1], 3, true)).toEqual([2, 3, 1]);
  });

  it('keeps a multi-selection in its previous order and leaves other folders in place', () => {
    expect(moveEncounterIds([1, 2, 3, 4], [4, 2], 3, false)).toEqual([1, 2, 4, 3]);
  });

  it('leaves the list alone when the drop target is the dragged row', () => {
    const order = [1, 2, 3];
    expect(moveEncounterIds(order, [2], 2, true)).toBe(order);
  });
});

describe('orderEncounters', () => {
  it('sorts by the stored id list and keeps unknown ids at the end', () => {
    const rows = [{ id: 3 }, { id: 1 }, { id: 9 }];
    expect(orderEncounters(rows, [1, 3]).map((row) => row.id)).toEqual([1, 3, 9]);
  });
});
