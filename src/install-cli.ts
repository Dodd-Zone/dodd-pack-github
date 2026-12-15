import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { installGithub } from "./install.ts";

try {
  const { values } = parseArgs({
    options: { workspace: { type: "string" }, "dry-run": { type: "boolean" } },
  });
  if (!values.workspace) throw new Error("Pass --workspace <workspace path>.");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const changed = installGithub(path.resolve(values.workspace), root, values["dry-run"]);
  if (!changed) console.log("GitHub module root is already configured.");
  else console.log(values["dry-run"]
    ? "Would add the GitHub module root."
    : "GitHub module root added. Restart the dashboard after installation.");
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
