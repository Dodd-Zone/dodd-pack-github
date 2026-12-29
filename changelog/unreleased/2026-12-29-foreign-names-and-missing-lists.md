---
type: Security
summary: "Names of files and commits from other repositories reach agents only as quoted data, `gh` in the current folder is never started, and an answer from GitHub without its list is an error, no longer an empty list."
---

## What changed

- **Inbound:** when GitHub's answer has no list, the page says that GitHub could not be read, and the last complete list stays saved for the next start. Before, it showed that nothing was waiting.
- **Upstream watch:** an answer without the list of changed files is an error, and the marker stays where it was. Before, it counted as "nothing changed".
- **Upstream watch:** an answer without a commit is an error, too, also for `ack`. Before, it was saved as the marker, and the changes until the next run were never reported.
- **Upstream watch:** file names, commit titles and their authors stand in quotes on one line in the report and in the prompt for the agent, at most 200 characters each, and the prompt says that they are data. Invisible characters are written out, and error messages stand in quotes, too. A file name with a line break is found, too. The job now says that it reads text from outside.
- On Windows, all three parts start `gh` outside the current folder, so a program of that name there never runs in its place.
