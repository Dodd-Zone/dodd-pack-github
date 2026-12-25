import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const { values, positionals: [action] } = parseArgs({
  options: { core: { type: "string" }, out: { type: "string" } },
  allowPositionals: true,
});
if (!values.core) throw new Error("Pass --core <path to a compatible Dodd core checkout with dependencies installed>.");
const core = path.resolve(values.core);
// `build` writes dist/ by default; scripts/check-dist.mjs builds into another folder with --out.
const out = path.resolve(root, values.out ?? "dist");
const paths = {};
for (const packageName of ["core-lib", "tasks"]) {
  const directory = path.join(core, "packages", packageName);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
  for (const [subpath, entry] of Object.entries(manifest.exports)) {
    paths[manifest.name + subpath.slice(1)] = [path.join(directory, entry)];
  }
}
const compilerOptions = { paths };
// Core loads its YAML parsers lazily so its fence reader works before pnpm
// install. Bundle those parsers for the installed task job only.
const frontmatter = paths["@dodd/core-lib/frontmatter"][0];
const frontmatterParsers = {
  name: "frontmatter-parsers",
  setup(builder) {
    builder.onResolve({ filter: /^node:module$/ }, args => {
      if (path.relative(frontmatter, args.importer) === "") {
        return { path: "parsers", namespace: "frontmatter-parsers" };
      }
    });
    builder.onLoad({ filter: /^parsers$/, namespace: "frontmatter-parsers" }, () => ({
      contents: `
        import yaml from "yaml";
        import jsYaml from "js-yaml";
        export const createRequire = () => name => {
          if (name === "yaml") return yaml;
          if (name === "js-yaml") return jsYaml;
          throw new Error("Unexpected frontmatter parser: " + name);
        };
      `,
      resolveDir: path.dirname(frontmatter),
    }));
  },
};
const common = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  target: "node22",
  tsconfigRaw: { compilerOptions },
  plugins: [frontmatterParsers],
};
const esm = {
  ...common,
  format: "esm",
  outExtension: { ".js": ".mjs" },
  banner: { js: 'import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);' },
};
// Compact distribution bundles omit build-machine-relative input paths.
const distribution = { metafile: true, minify: true, keepNames: true };

if (action === "build") {
  const provider = await build({
    ...common,
    ...distribution,
    entryPoints: ["src/provider.ts"],
    format: "cjs",
    outfile: path.join(out, "provider.cjs"),
  });
  const commands = await build({
    ...esm,
    ...distribution,
    entryPoints: {
      index: "src/index.ts",
      install: "src/install-cli.ts",
      "pr-drift": "src/pr-drift.ts",
      "pr-drift-cli": "src/pr-drift-cli.ts",
      "upstream-watch": "src/upstream-watch.mjs",
    },
    outdir: out,
  });
  const notices = new Map();
  const visited = new Set();
  const inputs = new Set([provider, commands].flatMap(result => Object.keys(result.metafile.inputs)));
  for (const input of inputs) {
    if (!input.split(/[/\\]/).includes("node_modules")) continue;
    let directory = path.dirname(path.resolve(root, input));
    while (!visited.has(directory) && path.dirname(directory) !== directory) {
      visited.add(directory);
      const manifestPath = path.join(directory, "package.json");
      if (fs.existsSync(manifestPath)) {
        const { name, version } = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (name && version) {
          const licenseFiles = fs.readdirSync(directory)
            .filter(file => /^(licen[cs]e|copying|notice)(\.(txt|md))?$/i.test(file));
          if (!licenseFiles.length) throw new Error(`Bundled dependency ${name}@${version} has no license file.`);
          notices.set(`${name}@${version}`, licenseFiles.sort()
            .map(file => fs.readFileSync(path.join(directory, file), "utf8").trim()).join("\n\n"));
          break;
        }
      }
      directory = path.dirname(directory);
    }
  }
  const noticesText = [...notices].sort(([a], [b]) => a.localeCompare(b))
    .map(([pkg, notice]) => `${pkg}\n\n${notice}\n`).join("\n");
  // LF only, so the file is the same bytes on every platform.
  fs.writeFileSync(path.join(out, "THIRD_PARTY_NOTICES.txt"), noticesText.replace(/\r\n/g, "\n"));
} else {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-github-build-"));
  try {
    if (action === "typecheck") {
      const config = path.join(temporary, "tsconfig.json");
      const declarationPaths = {};
      for (const [name, [source]] of Object.entries(paths)) {
        const declaration = source.replace(/\.mjs$/, ".d.mts");
        declarationPaths[name] = [source !== declaration && fs.existsSync(declaration) ? declaration : source];
      }
      fs.writeFileSync(config, JSON.stringify({
        extends: path.join(root, "tsconfig.json"),
        compilerOptions: { paths: declarationPaths, typeRoots: [path.join(root, "node_modules", "@types")] },
      }));
      execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", config], { stdio: "inherit" });
    } else {
      if (action !== "selftest") throw new Error(`Unknown build action: ${action}`);
      await build({
        ...esm,
        entryPoints: ["src/selftest.ts", "src/table.selftest.ts", "src/pr-drift.selftest.ts", "src/pr-drift-cli.ts"],
        outdir: temporary,
      });
      for (const test of ["selftest", "table.selftest", "pr-drift.selftest"]) {
        execFileSync(process.execPath, [path.join(temporary, `${test}.mjs`)], { stdio: "inherit" });
      }
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
