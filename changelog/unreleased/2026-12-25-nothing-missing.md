---
type: Fixed
summary: "Review requests and pull request links no longer go missing without a word"
---

## What changed

- **Inbound:** when one organization refuses (single sign-on, for example), the requests of all others are shown, with a note that the list is incomplete. Before, the list was empty.
- **Inbound:** more than 50 review requests, own pull requests or assigned issues are read, up to 500 of each. When there are more, the page says that the list is incomplete.
- **Inbound:** a title with letters outside ASCII is no longer garbled now and then.
- **task-pr-drift** also checks links to a page of a pull request: `/changes`, `/commits/<sha>`, `/files/<range>`. They were skipped.
- **upstream-watch:** a path that ends with a slash (`docs/`) means everything in that folder. Before, it matched nothing and the status said "clean". A leading `/` or `./` is the top of the repository.
- **upstream-watch:** an `ack` that you give while a run is going stays, and a damaged state file is named with what to do.
- **Install:** a `dodd.config.yaml` that is a link stays a link; the file it points to is written.

## Upgrade steps

- **After:** If your watchlist has a path that ends with a slash, the next run reports the changes since the last one, because that path was never compared before.
