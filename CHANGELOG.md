# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Nothing yet.

## [0.4.5] - 2026-12-11

### Fixed

- Clicking a sequence in the outline or timeline during playback now pauses at its exact start frame instead of letting a late playback update restore an older frame.

## [0.4.4] - 2026-12-08

### Changed

- Renamed the Agent Skill and Claude Code plugin from `vibe-review` to `remotion-reviewer` (`skills/remotion-reviewer/SKILL.md`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `README.md`, and `README.zh-CN.md`). The CLI binary name remains `vibe-review`.

## [0.4.3] - 2026-12-08

### Added

- Lazy rebuild on page refresh (`GET /` and `GET /index.html`): checks the project source hash on reload without a background file watcher, rebuilds and atomically swaps the active bundle, `jsx-manifest.json`, and `feedback.md` projection only when source files changed, and serves bundle assets with `Cache-Control: no-store`.
- Rebuild failure fallback banner (`rebuild-error-banner`): if a refresh hits a compile/syntax error, the workbench keeps the last working preview intact and shows the error banner until the next clean refresh.
- Added E2E regression suite `test/e2e/refresh-rebuild.test.ts` covering cache hits, live reload after source edits, syntax-error fallback, and automatic recovery.

## [0.4.2] - 2026-12-03

### Fixed

- Disabled `@remotion/player`'s fixed 24-tag shared audio pool (`numberOfSharedAudioTags={0}`) and added a readable `errorFallback` in `Stage.tsx`, fixing crashes/black screens on compositions that mount more than 24 simultaneous `<Audio>` tags.
- Enabled free horizontal drag scrubbing across the entire bottom timeline stack (`.timeline__stack`, sequence rows, and sequence blocks) in `Timeline.tsx` with a 4px drag threshold on sequence blocks so single clicks still jump to the block start without snapping back after drags.
- Added regression tests covering >24 simultaneous `<Audio>` tracks (`test/e2e/audio-pool.test.ts` + `test/fixtures/many-audio`) and horizontal dragging across sequence blocks (`test/e2e/timeline.test.ts`).

## [0.4.1] - 2026-12-03

### Changed

- Relaxed `remotion`, `@remotion/*` (`^4.0.0`), and `react` / `react-dom` (`^18.0.0 || ^19.0.0`) dependency ranges in `package.json` so installing `vibe-motion-reviewer-workbench` as a `devDependency` in any Remotion 4.x project automatically deduplicates and reuses the project's existing `node_modules/remotion`.
- Added `publishConfig` targeting the official npm registry and `.npmignore` so npmjs.com displays the English `README.md` with working GitHub Raw preview media.
- Updated `skills/vibe-review/SKILL.md`, `README.md`, and `README.zh-CN.md` with one-sentence AI Agent installation instructions (project `devDependency` + global `-g` skill install, matching the Remotion Skills workflow).

## [0.4.0] - 2026-12-02

Reuse Remotion's native sequence tree and playback controls.

### Added

- Native sequence tree read from `@remotion/player`'s `TimelineSequenceObserverContext`: a controlled scan on composition switch plus continuous snapshot merging drives the left outline, the top breadcrumb, the multi-track timeline, and group/segment jumps.
- Native playback controls: speed (0.5x / 1x / 1.5x / 2x), global loop, loop locked to the current sequence window, and mute.
- `ReviewDemo-3x4` example composition (1080×1440, 300 frames, three `<Series>` acts) with pickable `data-review-id` elements.
- Default flattening of implicit `<AbsoluteFill>` and media wrapper nodes (`<Img>`, `<Video>`, `<Audio>`), so the outline and timeline show only real shots while windows and local clocks stay unchanged. Explicitly named wrappers are not flattened.

### Changed

- New notes anchor as `shotId = "seq:" + structuralKey` and `shotRelativeFrame = frame - sequenceStart`. Legacy `A1` / `S11` anchors remain readable with zero migration and are never marked "needs review".

### Deprecated

- `timeline.json` and `--timeline` are retired. The file stays on disk but is not read or written; `--timeline` is still parsed, prints one deprecation notice, and is ignored.

### Removed

- The self-built `timeline.json` main path and its act/shot concepts, along with the tests and fixtures built on them.

## [0.3.0] - 2026-12-02

Any aspect ratio and left-side navigation.

### Added

- Any positive finite integer aspect ratio (16:9, 3:4, 9:16, 1:1, 21:9, and custom sizes) for rendering, picking, annotation display, and feedback isolation.
- Collapsible left navigation modeled on Remotion Studio: a composition/folder tree and an act/shot outline in two tabs, a top breadcrumb and aspect badge, act/shot jump controls, and a clickable two-track timeline.
- Aspect and picking safeguards: overflow guards on `.main` / `.stage`, text picking tolerance scaled to the stage, an 8px minimum visible selection box, front/back-end invalid-size checks, and a `RootBoundary` white-screen fallback.

### Removed

- The 16:9 gate that previously blocked other aspect ratios.

## [0.2.0] - 2026-12-01

Feedback ledger and definition-level source location.

### Added

- Ledger-style note management: edits keep the original ID, fixed notes move to re-check, recurrence links to verified notes, explicit supersede for conflicts, withdraw for handed-off notes, delete gated to un-handed-off new notes, and `todo` / `review` / `history` views with a `handoff.md` that contains only `open` notes.
- Two-state notes: `open` (not fixed) and `fixed` (fixed). Agents close a note via `POST /api/feedback/:id/complete` with a required `expectedRevision`; reviewers reopen via `POST /api/feedback/:id/reopen`, keeping the receipt and history.
- Definition-level source location computed at read time with seven states (`exact`, `moved`, `formatted`, `edited`, `ambiguous`, `unresolved`, `structure-unavailable`, `build-unavailable`), based on the element's own stable identity and content evidence.
- Revision history, handoff events, and agent receipts stored alongside each note in `feedback.json`; unknown fields are preserved on read-back.

### Changed

- `withdrawn` and `superseded` become terminal states. Older workbench versions refuse to read them and keep the original file rather than silently degrading.

## [0.1.0] - 2026-12-01

Local review workbench.

### Added

- CLI that discovers a Remotion entry, builds a development preview, starts a loopback-only server, and opens the browser.
- Browser workbench: composition selection, play/pause, frame stepping, timeline seeking, frame numbers and timecode.
- Element picking for visible HTML and SVG nodes, storing an element fingerprint (tag, `data-review-id`, CSS path, bounding box in composition coordinates).
- Frame anchoring with act/shot association and a review prompt when the anchor changes.
- Note create/edit/delete and status flow, persisted to `feedback.json` with a derived `feedback.md`.
- Precise JSX annotations: definition file plus start/end line and column, instance identity, and review prompts when source changes.
- Local safety: loopback binding, `Host` / `Origin` validation, write-path and symlink checks, and read-only access to reviewed source.
- Bundled two-act Remotion example (390 frames @30fps) used for manual checks and end-to-end tests.

[Unreleased]: /compare/v0.4.0...HEAD
[0.4.0]: /compare/v0.3.0...v0.4.0
[0.3.0]: /compare/v0.2.0...v0.3.0
[0.2.0]: /compare/v0.1.0...v0.2.0
[0.1.0]: /releases/tag/v0.1.0

