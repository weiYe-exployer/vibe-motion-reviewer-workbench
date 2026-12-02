## What changed

Describe the problem and the visible behavior change.

## Related issue

Link the issue or discussion this addresses, if any.

## Verification

List the commands you ran and their result.

```sh
npm run typecheck
npm run build
TMPDIR="$HOME/tmp" npm test
```

## Contract impact

- [ ] No change to `feedback.json`, the HTTP API, or JSX source-location behavior
- [ ] Data contract or API changed (describe the compatibility handling)

If the contract changed, confirm old notes still read, edit, reload, and export
correctly, and update the relevant docs under `doc/`.

## Checklist

- [ ] Change is focused; source, tests, and necessary docs are included
- [ ] `feedback.json` remains the authoritative record and `feedback.md` is
      derived from it
- [ ] Loopback binding, `Host` / `Origin` checks, and path/symlink boundaries
      are preserved
- [ ] No personal absolute paths, session/run/task IDs, or secrets are added
