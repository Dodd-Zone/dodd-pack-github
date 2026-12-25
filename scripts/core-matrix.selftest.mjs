#!/usr/bin/env node
// Offline: which cores CI tests, and that ci.yml takes them from host.core.

import assert from "node:assert/strict";
import fs from "node:fs";
import { coreMatrix } from "./core-matrix.mjs";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const tags = ["v0.59.0", "v0.60.0", "v0.61.0", "v0.66.0", "v0.66.2", "v0.66.10", "v0.67.0", "v0.68.0-rc.1"]
  .map((tag) => `0000\trefs/tags/${tag}`).join("\n");
const manifest = (range) => `host:\n  core: "${range}"\n`;

assert.deepEqual(coreMatrix(manifest(">=0.60.0 <0.67.0"), tags), ["v0.60.0", "v0.66.10"]);
assert.deepEqual(coreMatrix(manifest(">=0.60.0 <0.68.0"), tags), ["v0.60.0", "v0.67.0"]);
assert.deepEqual(coreMatrix(manifest(">=0.60.0 <0.67.0"), tags, ["", "v0.61.0", "v0.60.0"]), ["v0.60.0", "v0.66.10", "v0.61.0"]);
assert.throws(() => coreMatrix(manifest(">=0.62.0 <0.67.0"), tags), /no core tag v0\.62\.0/);
assert.throws(() => coreMatrix(manifest("^0.60.0"), tags), /host\.core/);
// The pack's own manifest has a readable range.
assert.ok(coreMatrix(read("dodd.pack.yaml"), `0000\trefs/tags/v0.60.0`).includes("v0.60.0"));

const ci = read(".github/workflows/ci.yml");
assert.match(ci, /node scripts\/core-matrix\.mjs/, "ci.yml computes its cores from host.core");
assert.match(ci, /core-ref: \$\{\{ fromJSON\(needs\.cores\.outputs\.list\) \}\}/, "the matrix takes the computed list");

console.log("ok: CI tests the oldest and the newest released core of host.core");
