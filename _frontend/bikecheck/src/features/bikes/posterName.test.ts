import assert from "node:assert/strict";
import { test } from "node:test";
import { posterName } from "./posterName.ts";

test("a short model takes the full size on one line", () => {
  assert.deepEqual(posterName("Rallon"), { size: 15.5, lines: 1 });
});

test("a longer model shrinks to stay on one line", () => {
  const { size, lines } = posterName("Stumpjumper");
  assert.equal(lines, 1);
  assert.ok(size < 15.5 && size > 12);
});

test("a model of several words breaks in two", () => {
  assert.deepEqual(posterName("Stumpjumper EVO Expert"), { size: 9.5, lines: 2 });
});

test("one very long word stays whole and shrinks", () => {
  assert.equal(posterName("Superlongmodelname").lines, 1);
});
