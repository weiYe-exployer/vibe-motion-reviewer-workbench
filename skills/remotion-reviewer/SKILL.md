---
name: remotion-reviewer
description: >-
  Launch and interact with vibe-motion-reviewer-workbench to visually review
  Remotion animations, pick HTML/SVG elements to pin feedback to exact frames
  and JSX source definitions, read pending review notes, apply targeted code
  fixes, and post completion receipts. Use when the user asks to review a
  Remotion animation, open the review workbench, inspect review feedback, or
  fix animation issues from review notes (审阅动画 / 打开审阅工作台 / 查看审阅意见 /
  按审阅反馈修改 Remotion 动画).
---

# Remotion Reviewer — Visual Review & AI Handoff Workflow

`vibe-motion-reviewer-workbench` is a local, read-only review workbench for Remotion projects. It turns visual review into machine-precise targets (**exact frame + native Remotion sequence + element instance + JSX `file:line:column`**) so you can fix animations without guessing.

## 1. Install (If Not Yet Installed) & Launch the Review Workbench

If `vibe-review` is not yet installed in the Remotion project, install it as a project `devDependency` so npm automatically deduplicates and reuses the project's existing `node_modules/remotion` (avoiding duplicate Remotion copies in `~/.npm/_npx`):

```sh
# 1. Install workbench in the Remotion project (reuses project's Remotion 4.x)
npm install -D vibe-motion-reviewer-workbench

# 2. Install this skill globally (optional if already installed; keeps project git status clean)
npx skills add weiYe-exployer/vibe-motion-reviewer-workbench -g
```

When the user wants to visually review a Remotion project, start the workbench in the background and share the local URL (`http://127.0.0.1:<port>`):

```sh
# Preferred (uses local node_modules/.bin/vibe-review immediately):
npx vibe-review <remotion-project-dir>

# Or zero-install one-off run via npx:
npx -y vibe-motion-reviewer-workbench <remotion-project-dir>

# Or directly from a local clone of vibe-motion-reviewer-workbench:
node /path/to/vibe-motion-reviewer-workbench/bin/vibe-review.mjs <remotion-project-dir>
```

Useful flags:
- `--port <n>` — try a specific loopback port (`--port 0` picks any free port; default tries `4400` then falls back).
- `--no-open` — print the local URL without auto-opening the browser.
- `--review-dir <path>` — override the feedback directory (defaults to `<project>/review/`).
- `--entry <path>` — override the Remotion entry file if auto-discovery does not find it.

Tell the user the printed URL and remind them they can:
1. Switch compositions (16:9, 3:4, 9:16, 1:1, 21:9, or custom) and jump directly by native Remotion `<Sequence>` / `<Series.Sequence>` in the left sidebar or bottom timeline;
2. Press `E` (or click **点选 / Pick**) and click any HTML/SVG element to pin a review note to its exact JSX location;
3. Reply when they have finished leaving notes so you can read and fix them.

## 2. Read Pending Feedback (`open` / `todo`)

Never guess what the user wants changed — read the authoritative feedback directly.

### Option A: From the running workbench HTTP API (recommended when server is up)

```sh
# Structured JSON (only open / pending notes):
curl -s "http://127.0.0.1:<port>/api/feedback?view=todo"

# Human/agent-readable handoff Markdown (only open / pending notes):
curl -s "http://127.0.0.1:<port>/api/feedback/handoff.md"
```

### Option B: Directly from disk (works even if the workbench is closed)

- `<remotion-project-dir>/review/feedback.json` — authoritative ledger (JSON array of notes, filter `status === "open"`).
- `<remotion-project-dir>/review/feedback.md` — derived Markdown projection grouped by composition and sequence/shot.

Each note gives you:
- `id` and `revision` — **record `revision` before editing**; you will pass it as `expectedRevision` when posting the completion receipt.
- `compositionId` and `frameAnchor` (`absoluteFrame`, `fps`, `shotId`, `shotRelativeFrame`).
- `fingerprint` (`tag`, `reviewId`, `cssPath`, `bbox`, `text`) — `null` for whole-frame notes.
- `jsxAnchor` (when exact JSX mapping is available) — project-relative `file`, `startLine`/`startCol`, `endLine`/`endCol`, and instance clues.
- `text` (the user's instruction), `category`, `severity`.

## 3. Apply Targeted Fixes & Verify

1. Open the exact JSX definition referenced by `jsxAnchor` (or locate the element via `fingerprint.reviewId` / `cssPath` / `compositionId` + `frameAnchor` if `jsxAnchor` is unavailable or marked `ambiguous`/`unresolved`).
2. **Never invent or guess** when an anchor is marked ambiguous/unresolved — inspect the surrounding component at the referenced frame and confirm the right instance.
3. Make the minimal, clean code change in the Remotion project source.
4. Run the project's typecheck / build / verification command (e.g. `npm run typecheck`).

## 4. Post the Completion Receipt

After fixing a note and verifying the change, mark the note as `fixed` via the completion receipt endpoint (do **not** hand-edit `review/feedback.json` when the server is running):

```sh
curl -s -X POST "http://127.0.0.1:<port>/api/feedback/<note-id>/complete" \
  -H "Origin: http://127.0.0.1:<port>" \
  -H "Content-Type: application/json" \
  --data '{
    "expectedRevision": <revision-read-before-editing>,
    "summary": "<concise summary of what you changed>",
    "verification": "<verification command you ran, e.g. npm run typecheck>"
  }'
```

Important API rules:
- The `Origin` header **must** match the server's loopback `Host` (`http://127.0.0.1:<port>`).
- `expectedRevision` is required (non-negative integer). If the server returns `409 REVISION_CONFLICT`, the reviewer edited the note while you were working — re-read the note, check if requirements changed, and resubmit with the latest `revision`.
- `summary` is required (non-empty string); `verification` is optional.

## 5. Safety Rules

- Treat `review/feedback.json` as the single source of truth; `review/feedback.md` is derived automatically by the workbench.
- Never force-reset or delete user feedback unless the user explicitly asks.
- Never kill a user-started workbench preview process unless asked.
