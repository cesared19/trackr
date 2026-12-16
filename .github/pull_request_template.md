## What and why

<!-- What changes, and the problem it solves. -->

Closes #

## How it was tested

<!-- Tests added, and what was checked by hand in the browser. -->

## Checklist

- [ ] Linked to its issue, and the branch does only that
- [ ] `npm test` and `npm run build` pass locally, and the e2e suites for what changed (see CONTRIBUTING.md)
- [ ] Tests added or updated; a fixed bug has a test that failed before
- [ ] Permissions are checked on the server, not only hidden in the interface
- [ ] UI changes checked in light and dark mode, and on a phone-sized window
- [ ] `CHANGELOG.md` has a line under **Unreleased** (or the change doesn't affect users)
- [ ] Database changes migrate existing data on start, and say so in the changelog if something must be done by hand
- [ ] README updated if users or deployers need to know
- [ ] The version is **not** changed here (only release pull requests change it)
