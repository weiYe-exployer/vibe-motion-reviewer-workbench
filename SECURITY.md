# Security Policy

## Supported Versions

This is a local developer tool distributed from source. Security fixes land on
`main`; the latest `0.x` release is the supported line.

| Version | Supported |
| --- | --- |
| 0.4.x | ✅ |
| < 0.4 | ❌ |

## Security Model

The workbench is designed to run on a single developer machine and to treat the
reviewed project as read-only input. The guarantees below are part of the
contract and are covered by automated tests.

### Loopback only

- The HTTP server binds to `127.0.0.1`. There is no option to bind a public
  interface.
- Every request's `Host` header must be a loopback hostname; otherwise the
  server responds `403`.

### Same-origin writes

- Write requests (`POST`, `PUT`, `DELETE`) must carry an `Origin` that matches
  the current loopback host and port. A missing or foreign `Origin` is rejected
  with `403`.
- Request bodies are capped at 1 MiB and must be valid JSON.

### Path and symlink boundaries

- Static file serving and review output paths are resolved against an allowed
  root. The check rejects absolute paths, NUL bytes, backslashes, `..`
  traversal, and symlink escapes (both the lexical path and its `realpath` must
  stay inside the root).
- `--review-dir` may only point at a controlled `review/` tree inside the
  reviewed project or a directory outside it; it cannot widen write access to
  arbitrary project files.

### Reviewed source is read-only

- The workbench reads the reviewed project's source to build the preview and to
  resolve JSX definitions. It never writes to that source.
- Only `feedback.json` (authoritative), the derived `feedback.md`, and runtime
  lock files are written, inside the review directory.
- Ledger fields are server-generated. Client submissions of those fields are
  rejected, and unknown fields are preserved on read-back.

### Local caches

- Preview and JSX manifest caches live under `~/tmp/vibe-review-cache/`.
- `--force-reset` backs up an incompatible `feedback.json` to `~/tmp/` before
  rebuilding.

## Out of Scope

- Running the workbench on a shared or multi-user host, or exposing it through a
  reverse proxy or tunnel. The loopback and `Host` / `Origin` checks are not a
  substitute for authentication.
- Malicious code inside the reviewed project. The preview is built with the
  project's own dependencies, so only review projects you trust.
- Vulnerabilities in third-party dependencies. Report those upstream; this
  project tracks them through normal dependency updates.

## Reporting a Vulnerability

Please do not open a public issue for a security problem.

- Use GitHub's private **Report a vulnerability** flow under the repository's
  **Security** tab (Security Advisories), or
- contact the maintainers privately through the repository's listed contact.

Include the affected version, the configuration used, a minimal reproduction,
and the impact you observed. You can expect an initial response within a few
business days, and we will coordinate a fix and disclosure timeline with you.
