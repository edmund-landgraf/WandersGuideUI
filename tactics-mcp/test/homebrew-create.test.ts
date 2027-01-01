import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createReturnedNoRow,
  sanitizeCreateRecord,
  validateContentUpdateInput,
} from "../src/homebrew-create.js";

test("sanitizeCreateRecord drops server keys, id -1, and columns the handler ignores", () => {
  const cleaned = sanitizeCreateRecord("versatile-heritage", {
    id: -1,
    name: "Dromaar Clone",
    content_source_id: 922,
    description: "coverage",
    rarity: "COMMON",
    heritage_id: 20733,
    trait_id: 1512,
    uuid: "should-drop",
    created_at: "2020-01-01",
    updated_at: "2020-01-01",
    search_tsv: "x",
    version: "1.0",
    operations: [{ type: "GIVE_TRAIT" }],
  });
  assert.deepEqual(cleaned, {
    name: "Dromaar Clone",
    content_source_id: 922,
    description: "coverage",
    rarity: "COMMON",
    heritage_id: 20733,
    trait_id: 1512,
  });
});

test("sanitizeCreateRecord keeps background operations from a cloned official row", () => {
  const operations = [{ type: "GIVE_ABILITY_BLOCK", data: { abilityBlockId: 1 } }];
  const cleaned = sanitizeCreateRecord("background", {
    name: "Cloned Academic",
    rarity: "COMMON",
    description: "x",
    operations,
    content_source_id: 922,
    deprecated: false,
    uuid: "drop",
  });
  assert.deepEqual(cleaned, {
    name: "Cloned Academic",
    rarity: "COMMON",
    description: "x",
    operations,
    content_source_id: 922,
  });
});

test("createReturnedNoRow is true only for inserts with no row", () => {
  assert.equal(createReturnedNoRow({ name: "x" }, null), true);
  assert.equal(createReturnedNoRow({ name: "x" }, undefined), true);
  assert.equal(createReturnedNoRow({ name: "x" }, { foo: 1 }), true);
  assert.equal(createReturnedNoRow({ name: "x" }, { id: 9, name: "x" }), false);
  assert.equal(createReturnedNoRow({ id: 9, name: "x" }, true), false);
  assert.equal(createReturnedNoRow({ id: 9 }, null), false);
});

test("validateContentUpdateInput names the bad field", () => {
  const badType = validateContentUpdateInput({
    type: "Trait",
    action: "CREATE",
    data: { name: "x" },
    content_source_id: 922,
  });
  assert.equal(badType.ok, false);
  if (!badType.ok) {
    assert.equal(badType.field, "type");
    assert.match(badType.message, /versatile-heritage/);
  }

  const badAction = validateContentUpdateInput({
    type: "trait",
    action: "create",
    data: { name: "x" },
    content_source_id: 922,
  });
  assert.equal(badAction.ok, false);
  if (!badAction.ok) assert.equal(badAction.field, "action");

  const missingName = validateContentUpdateInput({
    type: "trait",
    action: "CREATE",
    data: {},
    content_source_id: 922,
  });
  assert.equal(missingName.ok, false);
  if (!missingName.ok) assert.equal(missingName.field, "data.name");

  const ok = validateContentUpdateInput({
    type: "trait",
    action: "CREATE",
    data: { name: "Proposed" },
    content_source_id: 922,
  });
  assert.equal(ok.ok, true);
});
