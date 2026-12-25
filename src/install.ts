import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";

/** Adds the package root while retaining existing settings and YAML comments. */
export function installGithub(workspace: string, packageRoot: string, dryRun = false) {
  const named = path.join(workspace, "dodd.config.yaml");
  // A link stays a link: what it points to is written.
  const file = fs.existsSync(named) ? fs.realpathSync(named) : named;
  const original = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const document = parseDocument(original);
  if (document.errors.length) throw new Error("Workspace configuration is invalid. Resolve it before installing.");
  const value = document.toJS() ?? {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Workspace configuration must be a mapping.");
  const roots = value.moduleRoots ?? [];
  if (!Array.isArray(roots) || !roots.every((root: unknown) => typeof root === "string")) {
    throw new Error("moduleRoots must contain directory paths.");
  }
  const modules = path.resolve(packageRoot, "modules");
  for (const entry of ["provider.cjs", "pr-drift-cli.mjs"]) {
    if (!fs.existsSync(path.join(packageRoot, "dist", entry))) {
      throw new Error(`GitHub pack entry ${entry} is missing. Use a built release of the pack.`);
    }
  }
  if (!fs.existsSync(path.join(modules, "github/dodd.module.yaml"))) throw new Error("GitHub module manifest is missing.");
  if (roots.some((root: string) => path.resolve(workspace, root) === modules)) return false;
  const relative = path.relative(workspace, modules).replaceAll("\\", "/");
  const entry = relative || ".";
  const seq = document.get("moduleRoots");
  if (seq) document.addIn(["moduleRoots"], entry);
  else document.set("moduleRoots", [entry]);
  if (!dryRun) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== original) throw new Error("Workspace configuration changed during installation. Retry.");
    writeFileAtomic(file, document.toString());
  }
  return true;
}
