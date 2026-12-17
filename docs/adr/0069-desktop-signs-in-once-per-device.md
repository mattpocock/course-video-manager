---
status: accepted
---

# The desktop app signs in once per device

Decided in the Users spec (#3003, Matt, 2026-12-16), built in #3013.

Every desktop page, loader and action needs a desktop **Login**, held in the `cvm_login` cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on https). One middleware in `root.tsx` (`signInGate`, in `apps/local/app/services/route-action.server.ts`) resolves it on every request, renews it, and puts the signed-in Person on the request. `makeLoader` and `makeAction` provide that Person as the **Acting User**, and the Login as the current Login, so a desktop edit lands in the Edit Log under the Person who made it, and the Draft guard authorizes it as them (ADR 0068).

- **No Login:** a page (an HTML request or a `.data` request) redirects to `/sign-in?redirectTo=<path>`; anything else is refused with a 401. A Login that ended after 90 days unused redirects with `ended=1`, and the sign-in page says "Your login on this device ended after 90 days unused. Sign in again." The stale cookie is cleared.
- **Exempt:** `/sign-in`, `/login-links/<secret>` and `/diagram-render`. The last is the headless page `cvm diagram create` renders through, which has no browser cookie.
- **Signing in:** redeem a Login Link, or "Get a code" and approve the Login Request from a device already signed in (the desktop's `/login-requests/<code>`, or `cvm login approve <code>`). The sign-in page polls for the approval and collects a desktop Login.
- **Opening a Login Link** shows a "Sign in on this device" button: only its POST spends the link, so a link previewer or prefetch cannot burn it.
- **Account page** (`/account`) lists the Person's Logins and revokes any. Sign out ends this device's Login only. The gate does not renew a cookie a route has just cleared.
- **The Sidecar, the recorder's ingest and the local-only commands** still act as `matt`: they have no browser and no cookie.

## Verifying

A test-clone `verify-cvm` run mints a `matt` Login inside its clone before the Write Ledger's triggers go in, and sets it as the run browser's cookie, so it starts signed in. A `--production` run cannot sign in: its server is read-only, and resolving a Login renews it, which is a write. Its pages show the sign-in page.

## Considered

- **A redirect for every unauthenticated request.** Rejected: a `fetch` from a page, or a script, would follow it and parse the sign-in page as data. Only pages redirect.
- **Spending the Login Link on GET.** Rejected: chat apps and mail clients fetch links to preview them.
- **Keeping `matt` as the desktop's Acting User until every Person had signed in.** Rejected: the Edit Log would credit Matt with everyone's edits.
