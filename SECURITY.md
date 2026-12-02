# Security and account privacy

## Implemented controls

- Only a current ADMIN can initiate a call. Participants may renegotiate an existing call; they cannot start a new call after it ends. Relay credentials are limited to admins or participants in an active, admin-authorized call, with a per-user emission limit.
- HTTP roles are checked against the database. Every incoming Socket.IO event checks the stored session and current role. An additional 30-second timer disconnects idle sockets whose session is invalid. Logout disconnects that session's sockets; role changes and deletion disconnect the user's sockets.
- Authenticated session writes lock the user row and check the role before saving, so concurrent responses cannot recreate personal session data after account deletion or demotion. A persistent session-hash guard serializes saves with revocation, preventing an in-flight response from restoring a logged-out session. These guards contain no user IDs, profile data or session tokens and expire automatically.
- Browser mutations require an allowed Origin. Non-browser requests without Origin must send `X-LGS-Request: 1`. Cross-site Fetch Metadata requests are rejected. API responses use `no-store`.
- CSP allows local scripts and hashes of the existing inline scripts; Google reCAPTCHA scripts/frames have a specific allowlist. Inline styles remain allowed for existing UI controls. Production sends HSTS.
- Login has per-IP and per-account limits. Socket events have a shared per-user limit within a process. These counters are bounded, but are not distributed between instances.
- New passwords are limited to 72 UTF-8 bytes for bcrypt. Existing passwords remain usable under the previous login length policy. Error logs avoid raw SQL errors and request contents.

## Permanent deletion

COACH and PARTNER accounts may call `DELETE /api/profilo` with their current password and `confirmation: "ELIMINA"`. ADMIN self-deletion is refused. Administrative deletion uses the same erasure service, while retaining the existing prohibition on deleting one's own admin account.

A database transaction locks the account, verifies credentials, removes sessions, enrollments, all messages authored by the user, and all messages in private rooms involving that account (including received messages). It removes private conversation records and upload ownership records, unassigns the coach from courses, and deletes the user row. Courses and other users' public messages remain.

Tracked, unexpired Cloudflare TURN credentials must be revoked before the transaction commits. A provider error aborts deletion, allowing a retry. If an external revocation succeeds but the SQL transaction later fails, a call credential may already be unusable even though account data remains. Existing coturn HMAC credentials expire according to their configured TTL; this application cannot individually revoke them at the provider.

File names are queued transactionally before SQL data is removed. Successful deletion returns whether physical cleanup remains pending. Cleanup retries at startup and every minute while the server runs. Shared files with remaining references are preserved. No personal file names are printed in retry logs. The server needs DELETE access on both local legacy/current directories or the configured storage bucket, as applicable.

Uploads introduced by this version record their owner, including uploads not yet attached to a message. Upload storage writes hold the account lock so erasure cannot race a late upload. Existing profile/message/certificate references are collected during deletion; historical orphaned uploads without ownership or database references cannot be reliably attributed and require an operator inventory. Backups, provider retention, and copies already downloaded by recipients are outside this endpoint.

## Setup

Apply `database/migrations/006_account_privacy.sql` to the appropriate environment before deployment. The installer includes these tables. At startup, missing tables are also created if the runtime database account has CREATE; pre-applying the migration permits a runtime account without CREATE. This has not been applied to a production database by this task.

Set a real `RECAPTCHA_SITE_KEY` matching the server-side `RECAPTCHA_SECRET_KEY`, registered for the actual hostname. The public Google demonstration key is rejected in production. The verifier checks the provider response hostname. Configure `PUBLIC_ORIGIN` to the canonical HTTPS origin. Local loopback development retains its synthetic checkbox, with no Google request.

The cookie notice stores a versioned choice for 180 days. Google verification is loaded only after permission and when an authentication form needs it. Refusing keeps public browsing available; the existing login/registration flow requires the Google verification. Revoking reloads the page to prevent new loads, but cannot clear Google-domain cookies. The operator must complete the controller identity/contact details, legal bases, provider/transfer information, and retention terms before processing real users' data. The technical page is not a legal compliance certification.

## Automated checks and limitations

CI runs the test suite against a disposable MySQL instance. The security workflow adds high/critical production-dependency audit, Gitleaks Git-history scanning with fully redacted output and no container network access, and CodeQL security-extended analysis. Dependabot covers npm and Actions. Maintain the explicitly versioned Gitleaks container when new scanner releases are reviewed. Historical findings must be triaged and real secrets rotated; do not silence the job wholesale. CodeQL requires GitHub Code Security entitlement for repositories where GitHub requires it; no repository setting or remote workflow has been activated by this local task. Action major versions follow the existing repository convention and are tracked by Dependabot.

No AI, paid monitoring service, production scan or active ZAP scan is introduced. Multi-instance Socket.IO coordination, distributed rate limits, historical orphan cleanup, external backups and provider-side retention still need operational handling. Use a private security report in the repository if available; do not put credentials or personal data into a public issue.
