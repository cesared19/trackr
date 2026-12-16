# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately with GitHub's **[Report a vulnerability](https://github.com/cesared19/trackr/security/advisories/new)** form, in the repository's **Security** tab.

Include what is affected, how to reproduce it and what an attacker could do with it: for example, seeing issues or pages of a project they aren't in, or changing something their role doesn't allow. You'll get an answer within a week, and we'll agree on when the fix and the advisory are published.

## Supported versions

Only the latest release gets security fixes. Upgrade to it before reporting, if you can.

## Handling secrets

- Never commit secrets: the server's `.env`, `secret.key`, API tokens (`trk_…`), SCIM tokens, webhook secrets, sign-in client secrets or Google service account keys. `.env` and the data folder are ignored by git.
- Trackr stores passwords with scrypt, and sessions, API tokens and SCIM tokens only as hashes; saved sign-in secrets are encrypted with `secret.key` (or `TRACKR_SECRET_KEY`). Backups contain that key: keep them somewhere safe.
- Revoke a token that may have leaked (avatar → Profile → API tokens, or ⚙ → Sign-in → Provisioning for SCIM) and make a new one. The audit log (⚙ → **System settings → Audit log**) shows when tokens were made and revoked, and recent sign-ins.
- If a secret reaches the repository, rotate it right away: removing the commit doesn't make it safe again.

## Hardening a server

The README's [Security notes](./README.md#security-notes) list what Trackr does on its own. On your side: run it behind HTTPS (the `https` profile does this with Caddy), keep port 8080 private, keep the server and Docker up to date, and back up the `trackr-data` volume every night.
