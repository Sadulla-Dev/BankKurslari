import test from "node:test";
import assert from "node:assert/strict";
import { once } from "../src/once.js";

test("callers that arrive while a computation runs share it", async () => {
  let runs = 0;
  const slow = () => new Promise((resolve) => setTimeout(() => resolve(++runs), 20));
  const [a, b, c] = await Promise.all([once("k", slow), once("k", slow), once("k", slow)]);
  assert.equal(runs, 1);
  assert.deepEqual([a, b, c], [1, 1, 1]);
});

test("a finished computation is not reused, and a failure is not kept", async () => {
  let runs = 0;
  await once("f", async () => ++runs);
  await once("f", async () => ++runs);
  assert.equal(runs, 2);
  await assert.rejects(once("f", async () => { throw new Error("down"); }), /down/);
  assert.equal(await once("f", async () => "up again"), "up again");
});

test("different keys run independently", async () => {
  const [x, y] = await Promise.all([once("x", async () => "x"), once("y", async () => "y")]);
  assert.deepEqual([x, y], ["x", "y"]);
});
