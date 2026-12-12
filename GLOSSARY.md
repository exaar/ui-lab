# Glossary

**Project** — one repository opened in the lab; one lab and one `.uilab` per repository.

**Group** — a named part of a project with its own screens and its own code (e.g. one tool of a site, or the public site). Every screen belongs to exactly one group.

**Group focus** — the group the lab currently shows on the canvas; the other groups are listed but not loaded.

**Shared file** — code used by screens of more than one group; editing it changes every group that uses it.

**Route template** — a page whose URL has a variable part (`/project/[slug]`); its instances are one screen with different data.

**Data variant** — one set of data a screen is shown with (playing, paused, empty…); the same screen can sit on the canvas several times with different data variants.

**Version** — a past state of a screen the lab keeps (every agent pass and every applied edit), browsable newest first.

**Edit** — a change made by hand in the lab (moved, resized, removed, recoloured, text changed), seen live in the frame and written into the code only on Apply.

**Apply** — turns the pending edits into one history item with one checkpoint that can be reverted as a whole.

**Drawing** — marks the user draws over a screen (arrow, circle, scribble) to show what should change; the agent reads it, nothing is written from it directly.

**Option** — a ready-made look for a selected element or block (denser, airier, louder, calmer, or one the agent proposed), previewed live and picked with one click. Not a data variant.

**Correction** — one plain-word step on the project's own scale (bigger/smaller, more/less space, bolder, rounder, a palette colour) applied to the selected element.

**Mode** — what the mouse does on the canvas: Navigate (move around), Comment/Edit (select, comment, edit, draw), Play (use the app).

**Phone view** — screens shown inside a drawn phone at the phone's screen size, opened either in Safari (status bar and address bar take part of the screen) or from the Home Screen (full screen, with the phone's safe areas). One switch for the canvas; any screen can choose its own.

**Frozen frame** — a screen off the visible part of the canvas, shown as its last screenshot instead of the live app; it comes back alive, at the same place, when it is in view again.

**Agent session** — one running agent that handles queue items one after another and remembers the earlier ones; it ends after a quiet spell, and the next task starts a new session.

**Pending edit** — an edit seen live in the frame but not applied yet; pending edits on any number of elements are applied together.

**Start** — what the lab does by itself the first time a project is opened: its agent gets the app showing and looking real in a few minutes, with sample data and no approvals; it asks only when nothing can be shown without the user.

**Next task** — a card the agent leaves under a finished task: something it would do next; clicking it queues it.
