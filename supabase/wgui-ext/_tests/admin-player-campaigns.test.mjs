// Unit tests for the admin-get-player-campaigns shaping (WGUI #123).
// Run: node --test supabase/wgui-ext/_tests/admin-player-campaigns.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCampaignSummaries, campaignArt } from '../_wgui-ext/admin-player-campaigns.ts';

test('campaigns carry join key, art, nested characters, and distinct player count', () => {
  const campaigns = [
    { id: 2, user_id: 'gm', name: 'Beta', description: null, created_at: 't2', join_key: 'jk2', meta_data: { image_url: 'https://x/b.png', image_focus_y: '40' } },
    { id: 1, user_id: 'gm', name: 'Alpha', description: 'd', created_at: 't1', join_key: null, meta_data: null },
  ];
  const characters = [
    { id: 10, user_id: 'p1', name: 'Zed', level: 3, campaign_id: 2, updated_at: 'u', details: { class: { name: 'Fighter' }, class_2: { name: 'Rogue' }, ancestry: { name: 'Human' }, heritage: { name: 'Versatile' }, background: { name: 'Acolyte' }, image_url: 'https://x/p.png', background_image_url: 'https://x/bg.png' } },
    { id: 11, user_id: 'P1', name: 'Amy', level: 1, campaign_id: 2, details: {} },
    { id: 12, user_id: 'p2', name: 'Bo', level: 5, campaign_id: 2, details: { info: { image_url: 'https://x/i.png' } } },
    { id: 13, user_id: 'p3', name: 'Elsewhere', campaign_id: null, details: {} },
  ];
  const out = buildCampaignSummaries(campaigns, characters);
  assert.deepEqual(out.map((c) => c.name), ['Alpha', 'Beta']);
  assert.deepEqual(out[0], {
    id: 1, user_id: 'gm', name: 'Alpha', description: 'd', created_at: 't1',
    image_url: null, image_focus_y: null, join_key: null, player_count: 0, characters: [],
  });
  const beta = out[1];
  assert.equal(beta.join_key, 'jk2');
  assert.equal(beta.image_url, 'https://x/b.png');
  assert.equal(beta.image_focus_y, 40);
  assert.equal(beta.player_count, 2);
  assert.deepEqual(beta.characters.map((c) => c.name), ['Amy', 'Bo', 'Zed']);
  assert.deepEqual(beta.characters[2], {
    id: 10, user_id: 'p1', name: 'Zed', level: 3, campaign_id: 2, updated_at: 'u',
    ancestry: 'Human', heritage: 'Versatile', background: 'Acolyte', class: 'Fighter', class_2: 'Rogue',
    image_url: 'https://x/p.png', background_image_url: 'https://x/bg.png',
  });
  assert.equal(beta.characters[1].image_url, 'https://x/i.png');
  assert.equal(beta.characters[0].background_image_url, null);
});

test('campaign art keeps the first of a doubled URL and tolerates bad focus', () => {
  assert.deepEqual(campaignArt({ image_url: 'https://a/x.pnghttps://a/x.png', image_focus_y: 'nope' }), {
    image_url: 'https://a/x.png', image_focus_y: null,
  });
  assert.deepEqual(campaignArt({ image_url: '/portraits/c.jpg' }), { image_url: '/portraits/c.jpg', image_focus_y: null });
  assert.deepEqual(campaignArt(undefined), { image_url: null, image_focus_y: null });
});

test('the functions overlay copies admin-get-player-campaigns in under the name the UI calls', () => {
  const compose = readFileSync(new URL('../../../docker/wgui-functions.compose.yml', import.meta.url), 'utf8');
  assert.match(compose, /for dir in \/wgui-fn\/ext\/admin-\*; do\s+cp -a "\$\$dir" \/home\/deno\/functions\//);
});
