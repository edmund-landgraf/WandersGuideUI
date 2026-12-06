import { describe, expect, it } from 'vitest';
import type { Item } from '@schemas/content';
import { inventoryFromParsedFriendly, parseWgFriendlyInventoryHtml } from './parse-wg-friendly-inventory';

function item(name: string): Item {
  return {
    id: name.length,
    created_at: '',
    name,
    level: 0,
    rarity: 'COMMON',
    traits: [],
  } as unknown as Item;
}

describe('parseWgFriendlyInventoryHtml', () => {
  it('reads the compiled Items line and coin amounts', () => {
    const html = `
      <h1>Kerse Scout</h1>
      <span><b>Items</b> longsword, dagger, shortbow (10)</span>
      <span><b>AC</b> 18</span>
      <p>Coins 12 gp, 4 sp</p>
    `;
    const parsed = parseWgFriendlyInventoryHtml(html);
    expect(parsed.name).toBe('Kerse Scout');
    expect(parsed.items).toEqual([
      { name: 'longsword', quantity: 1 },
      { name: 'dagger', quantity: 1 },
      { name: 'shortbow', quantity: 10 },
    ]);
    expect(parsed.coins).toEqual({ cp: 0, sp: 4, gp: 12, pp: 0 });
  });

  it('reads inventory tables and lists', () => {
    const html = `
      <h2>Inventory</h2>
      <table>
        <tr><th>Item</th><th>Qty</th></tr>
        <tr><td>Longsword</td><td>1</td></tr>
        <tr><td>Arrows</td><td>10</td></tr>
      </table>
      <h2>Gear</h2>
      <ul><li>Backpack</li><li>3 x Rations</li></ul>
    `;
    const parsed = parseWgFriendlyInventoryHtml(html);
    expect(parsed.items.map((row) => row.name)).toEqual(['Longsword', 'Arrows', 'Backpack', 'Rations']);
    expect(parsed.items.find((row) => row.name === 'Arrows')?.quantity).toBe(10);
    expect(parsed.items.find((row) => row.name === 'Rations')?.quantity).toBe(3);
  });
});

describe('inventoryFromParsedFriendly', () => {
  it('matches catalog names the same way FTC import does', () => {
    const parsed = {
      coins: { cp: 0, sp: 0, gp: 5, pp: 0 },
      items: [
        { name: 'Longsword', quantity: 1 },
        { name: 'arrows', quantity: 10 },
        { name: 'Not A Real Item', quantity: 1 },
      ],
    };
    const inventory = inventoryFromParsedFriendly(parsed, [item('Longsword'), item('Arrows')]);
    expect(inventory.coins.gp).toBe(5);
    expect(inventory.items.map((entry) => entry.item.name)).toEqual(['Longsword', 'Arrows']);
    expect(inventory.items[1].item.meta_data?.quantity).toBe(10);
  });
});
