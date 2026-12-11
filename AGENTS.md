# AGENTS.md — UI Lab

Read `PLAN.md` first. It holds every confirmed product decision; don't re-litigate them, ask the owner if one needs changing.

## Status
See PLAN.md status line: M1–M3, M6, M7, M7.5, M8, M8.5 (Groups) and Ship built; M8 closed 2026-12-11 (#110, editor UX redone later in the UI Lab redesign); M9 clean room in progress (runs 1–2 on Windows done, macOS open). Work milestone by milestone; the owner reviews each one live before the next.

## Layout
- `packages/lab-ui` — lab UI (React 19 + HeroUI v3 + Tailwind v4 + React Flow), served by the lab server only (no demo mode), as a build made at start when its sources changed (`core/src/labui.ts`; `UILAB_DEV=1` = from source with HMR); components talk to `src/store.ts`. Frames' bridge messages go through `src/frameBus.ts` (one listener); per-frame derived state through `src/frameIndex.ts`: subscribe to a frame's own slice as a primitive, never to whole store arrays in a component that exists once per frame. Frames run out of process (`Origin-Agent-Cluster`): Playwright mis-aims clicks into scaled cross-process frames, so tests click through `core/test/inFrame.ts`.
- `packages/bridge` — in-frame bridge + protocol, injected by adapters; `packages/core` — CLI + lab server (Node type stripping, no build); `packages/adapter-react-vite` — reference adapter; `adapter-next`, `adapter-web` (any web project). Bridge/plugin/server changes need a `uilab open` restart (the bridge is serialized at start).
- `packages/core/test` — `npm test`: queue/agent loop on a throwaway repo with `fake-agent.mjs`, frame data, and a browser smoke run on `examples/basic` (the smallest project the lab opens). `core/src/platform.ts` holds everything OS-specific (process trees, shell, finding/starting CLIs incl. Windows .cmd shims, open URL); `core/src/agents.ts` the agent runners (Claude Code, Hermes); `core/src/mcp.ts` + `kit/` the agent kit; `core/src/install.ts` `uilab doctor` / `uilab kit`.
- HeroUI v3 gotchas: compound APIs (`Checkbox` needs `Checkbox.Content > Checkbox.Control > Checkbox.Indicator`); read `node_modules/@heroui/react/dist/components/*/index.d.ts` instead of guessing.

## Rules
- Projects opened for testing are read-only unless the owner asks for real edits via the queue.
- Target projects are only modified inside `.uilab/`, except edits the agent makes while processing queue items.
- Use established libraries (HeroUI + Tailwind for lab chrome, React Flow for the canvas). Don't hand-roll components that exist.
- Keep the framework adapter and agent adapter boundaries clean and documented (`docs/adapters.md`, `docs/agents.md`); adding a stack must not require rewriting core or lab UI.
- The agent API (HTTP + MCP) is a product surface, not an afterthought.
- UI: progressive async loading, never block on the slowest part; motion should feel native-iOS on iPhone.
- Public repo (`exaar/ui-lab`), MIT. Nothing personal in it: no names, private project names, local paths, tokens.
- `main` is protected: no direct pushes. One branch + pull request per finished piece of work (not per edit); run
  `npm run typecheck && npm test` locally first; it merges only when CI is green on Windows and macOS.
- Run `npm run typecheck && npm test` before every ui-lab commit; CI runs both on Windows and macOS. A bug fix gets a test when the suite can reach it.
- Nothing Windows-only (or agent-specific) in core: go through `platform.ts` / a `Runner` in `agents.ts`. Prompts speak of "the user", never a name.
- Lifecycle is on-demand: start when asked, stop on command or idle timeout. No always-on services.
