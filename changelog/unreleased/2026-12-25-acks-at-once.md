---
type: Fixed
summary: "Two upstream-watch commands at the same moment no longer undo each other"
---

## What changed

- **upstream-watch:** of two `ack` commands at the same moment, one was lost although both reported success. Now both stay. What a run finds while you give an `ack` stays, too.
