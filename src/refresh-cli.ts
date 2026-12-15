import { refreshGithub } from "./refresh.ts";

await refreshGithub().catch(err => {
  console.error((err as Error).message);
  process.exitCode = 1;
});
