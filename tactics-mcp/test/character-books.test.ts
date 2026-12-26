import assert from "node:assert/strict";
import { test } from "node:test";

import { booksForKind } from "../src/character-catalog";

test("ancestry and background lookups always include Common Core", () => {
  assert.deepEqual(booksForKind("ancestry", [1, 8, 7]), [3, 1, 8, 7]);
  assert.deepEqual(booksForKind("background", [1, 8, 7]), [3, 1, 8, 7]);
});

test("identity book augmentation does not duplicate Common Core", () => {
  assert.deepEqual(booksForKind("ancestry", [3, 8, 7]), [3, 8, 7]);
  assert.deepEqual(booksForKind("class", [1, 8, 7]), [1, 8, 7]);
});
