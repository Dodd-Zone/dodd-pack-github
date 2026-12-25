#!/usr/bin/env node
// The core releases CI tests, read from host.core in dodd.pack.yaml: the oldest release of the
// range and the newest released one inside it. A new core release inside the range, or a wider
// range, needs no edit in ci.yml. Arguments name further core refs to test (empty ones are ignored).
//
//   node scripts/core-matrix.mjs [core-ref...]   prints list=["v0.60.0",...] for $GITHUB_OUTPUT

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const CORE = "https://github.com/Dodd-Zone/dodd";

/** `tags` is the output of `git ls-remote --tags --refs`. */
export function coreMatrix(manifest, tags, extra = []) {
  const range = /^\s+core: ">=(\d+\.\d+\.\d+) <(\d+\.\d+\.\d+)"\s*$/m.exec(manifest);
  if (!range) throw new Error('host.core must read ">=x.y.z <x.y.z"');
  const [low, high] = [range[1], range[2]].map((v) => v.split(".").map(Number));
  const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const released = [...tags.matchAll(/refs\/tags\/v(\d+)\.(\d+)\.(\d+)$/gm)]
    .map((m) => m.slice(1).map(Number))
    .filter((v) => compare(v, low) >= 0 && compare(v, high) < 0)
    .sort(compare);
  if (!released.length || compare(released[0], low) !== 0) throw new Error(`no core tag v${range[1]}`);
  const ends = [low, released.at(-1)].map((v) => "v" + v.join("."));
  return [...new Set([...ends, ...extra.filter(Boolean)])];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const manifest = fs.readFileSync(fileURLToPath(new URL("../dodd.pack.yaml", import.meta.url)), "utf8");
  const tags = execFileSync("git", ["ls-remote", "--tags", "--refs", CORE], { encoding: "utf8" });
  console.log("list=" + JSON.stringify(coreMatrix(manifest, tags, process.argv.slice(2))));
}
