---
type: Fixed
summary: "The README says where to download the pack and what the install command does."
---

## What changed

- To install by hand, take the source archive of a release tag, or clone the repository. The README named a release archive that does not exist.
- Install: `dodd packs install <id> --yes` adds the pack to `moduleRoots` itself since Dodd 0.66.1.
