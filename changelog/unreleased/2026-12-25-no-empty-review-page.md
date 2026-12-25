---
type: Removed
summary: "The page Review queue is gone: review requests are in Inbound and Review, and nothing filled the page by itself."
---

## What changed

- The page showed only what `node dist/refresh.mjs` had written, and no job ran that command. So on most installs it was empty. The page, its module `github-reviews` and the command are gone. The same review requests stand in Inbound > GitHub, and one addressed to you also in Review.
- The jobs `task-pr-drift` and `upstream-watch` have the time zone UTC in place of a personal one. Both are off unless you turned them on.
- The README and the notes in the pack's files name the pages as Dodd 0.66.0 does.

## Upgrade steps

- **Before:** Only for a copy of the GitHub pack that was unpacked by hand: stop the dashboard, delete `modules/github-reviews` and `dist/refresh.mjs` in its folder, then run `dodd packs install github --yes`. Or empty that folder and unpack the new release into it, not into a second folder: two copies of the pack switch each other off. Without this step the command refuses, because the new release has one module less, and nothing is replaced.
- **After:** Both jobs now read their schedule in UTC. Where `task-pr-drift` is on without a schedule of its own, it runs at 09:15 UTC, four hours later than before. A schedule of your own that has no `timezone` beside its `cron` in `dodd.config.yaml` (Dodd before 0.65 saved none) also moves by four hours, for `upstream-watch` too. From Dodd 0.66.0 on, set the time and its zone again in System > Jobs. In 0.65.0, add `timezone` beside the `cron`. Before that, write the schedule in UTC.
- **Optional:** Take the `github-reviews` entry out of `modules` in `dodd.config.yaml`, if there is one. It does nothing any more. The file `.dodd/cache/pack-pages/github-reviews/reviews.json` can be deleted.
- **Optional:** Delete a scheduled call of `dist/refresh.mjs` that you made yourself: the file is gone. Dodd reads GitHub on its own when it shows the list.
