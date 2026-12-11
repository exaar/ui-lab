# Visual editor (M8, PLAN #88–109)

For someone who judges by eye, not a designer who thinks in CSS properties (#88): nothing in the main editor needs a
CSS word. Every change shows live in the frame and stays **pending** until **Apply** (#94), which turns all pending edits
into one queue item (round, before/after shots, checkpoint, Revert) like an agent task.

## Modes (#99, #104)

Three canvas modes in the top bar: **Navigate** (H, or hold Space) — move around, the lab opens in it; **Comment/Edit**
(C; E and V still work) — click an element to comment on it and edit it; **Play** (P) — use the app. **Draw** (D) is a
toggle inside Comment/Edit: while it's on, the mouse draws on any screen instead of picking. **Flow** (F, off by
default) shows the arrows between screens; only with it on does a Play click that opens another screen move the camera
there (off: the frame just navigates in place).

## The element card (#92, #108, #109)

Clicking an element opens the selection card (title, component breadcrumb, `file:line` with Copy, tag + text, DOM
path, comment box, Queue / Send — all kept). Under the DOM path, before the comment box:

- **Actions** in words: **Options**, **Draw**, **Remove** (also Delete; again = Bring back), **Edit text** (or
  double-click the text in the frame).
- **Palette swatches** (#96): the colours the page's classes use most that the project's theme defines (Tailwind), else
  the page's colour variables; a Fill / Text switch says what they colour.
- **Adjust** (folded until opened): plain-word corrections — Size −/+ (text: its size; a box: width and height), Space
  inside −/+, Space between −/+ (a flex/grid block with children), Text lighter/bolder, Corners sharper/rounder. One
  click = one step on the project's own scale (Tailwind theme tokens; a px scale without Tailwind), from the value the
  element has now (its pending change, else its class, else its computed style). And **Applies to: This one · All N**
  (#52, #102): All N edits the component itself; the other instances are outlined dashed in the frame.
- **Details (CSS)** opens the old property panel on the right (#91, #101) for people who know CSS; anything typed there
  is the escape hatch (`p-[13px]`, `text-[#fff]`).
- **via agent, ~2–5 min** shows when the element isn't linked to code or the project has no Tailwind (#106): Apply then
  hands the change to the agent as a spec.

In the frame: handles on the selected element's right / bottom / corner resize it (snapped to the scale); dragging the
element moves it among its siblings (#100; moving into another block = an arrow in a drawing).

## Options (#95, #97)

Ready-made looks for the selected element: **Denser / Airier / Louder / Calmer**, built by the lab at once from the
corrections (text: size; a block: space inside and between; weight; opacity). Hover = live preview, click = take it
(it becomes pending edits). **Ask agent** with a phrase («make the status stand out») runs an `options` queue item
(`POST /api/queue/options {anchor, text, element}`): the agent reads the code and the theme, proposes 2–3 looks as
preview CSS + one Tailwind class each, and edits nothing (any edit is reverted and fails the item). The looks join the
same list in 1–5 min; the item ends as accepted, no commit.

## Drawing (#93, #98)

Tools: Arrow, Pen, Box, Text, Undo (Ctrl+Z), Clear, Done. Marks live per frame in frame px until sent. Arrows learn the
element under each end (bridge `hitAt` → `hit`). With no element selected, the card opens for the whole screen
(anchor `src: "frame"`). Queue / Send sends the marks with the comment: the lab saves `drawing.svg` and shoots the
screen with the marks drawn over it (`snapshots/<item>/drawing-frame.png`); the agent's task lists every mark («Arrow
from App › h1 (src/App.tsx:8:7) to …») and the picture path. Nothing is written from a drawing directly.

## One card = one queue item (#103, #105)

Pending edits pile up across elements (top bar: «N edits pending», Undo all, Apply; Ctrl+Z steps back one). Only edits
→ **Apply**: written now, one item. Edits plus a comment and/or a drawing → **Queue / Send**: one item
(`POST /api/queue/edits {edits, text, send, drawing}`) that waits for Send like a comment; its literal edits are written
when it runs, the agent gets the comment, the drawing and whatever edits weren't literal; one commit for all of it.

## Tokens (#50) — `GET /api/tokens`

Tailwind 4 projects: `node_modules/tailwindcss/theme.css` + every `@theme` block in the project's CSS, in order
(`--color-*: initial` resets work): colours, font sizes, weights, radius, shadows, leading, tracking, `--spacing`.
Projects without Tailwind get the page's own CSS custom properties on `:root`/`html`/`body` (the bridge reads them).

## Write path (#49) — `core/src/edit.ts applyDirect`

Written with no agent, what maps onto a literal at a source stamp:

- a Tailwind class in a literal `className` (string, plain template, or an unconditional string argument of
  `cn()/clsx()/cx()/classNames()/twMerge()`); the class of the same group is replaced (`core/src/tw.ts`, variants like
  `hover:` untouched, `p-` replaces `px-`/`pt-`…); a host element with no className gets one; a class without a group
  (an agent's option) gets it from the class itself;
- a literal JSX text child; a literal prop (string, number, boolean) at the usage site;
- the order of sibling elements that are all literal JSX children of one parent in one file;
- **remove**: a literal JSX child (with its own line) at the usage site.

Everything else stays for the agent as an exact spec (frame, location or selector + HTML + insert site, scope, every
change with before → after, the Tailwind class or token, the preview CSS, and why it wasn't written directly): no stamp
(any web project), a conditional class, a list (`.map`) edited for one instance, an element rendered by an expression,
a component that takes no className, styles that aren't Tailwind. The lab's checks and the rebuild (projects without
HMR) run as for every task.

## Bridge messages

To the frame: `mode` (`inspect` = Comment/Edit, `pan`, `interact`), `inspect`, `preview` / `unpreview` (keys
`<src>|<scope>|style`, `<src>|text`, `<src>|<scope>|remove`, `<src>|look`, `<src>|move`), `editText`, `scope`, `hitAt`.
From the frame: `inspected` (styles, levels, instances, props, siblings, `palette`, `kids`), `textEdit`, `moved`,
`resized`, `hit`. Previews stay in the frame until the item finishes (then the real change shows); a pending move is
undone at Apply.
