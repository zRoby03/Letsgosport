# Security verification

## Local results

The isolated tests cover admin-only call initiation and participant renegotiation, CSRF and origin checks, bounded rate limits, UTF-8 bcrypt limits, rejection of expired/revoked sockets, prevention of session resurrection, deletion password/role checks, rollback on database errors, persistent file retry behavior, shared-file protection, and Google opt-in/refusal/revocation.

Existing call, audio, quota and provider tests are also executed with mocked services. JavaScript files receive syntax checks.

Full `npm test` is not green in this environment: the two existing network-based storage tests fail with `EACCES` connecting to loopback. MySQL/HTTP integration is therefore not claimed as locally verified. `npm audit` also cannot reach registry.npmjs.org (`ENOTFOUND`); no clean dependency-audit result is claimed.

The isolated test subset passed all 46 tests, including 11 new security/privacy cases. Syntax checks passed on 50 JavaScript files. Gitleaks and CodeQL are configured for CI, not locally executed or verified.

## Reproducible integration checks

Run `npm test` in the existing GitHub Actions CI, or against a dedicated disposable MySQL service using `LGS_TEST_MYSQL_PORT`, `LGS_TEST_MYSQL_USER`, and `LGS_TEST_MYSQL_PASSWORD`. Never point these tests at production: they create/drop their own randomly named databases.

- `test/media.integration.test.js` checks real HTTP/Socket.IO login, role revocation, rejection of coach-initiated calls, admin-initiated calls to members, participant renegotiation, relay gating, logout disconnect, CSRF rejection, wrong-password deletion, erasure and invalidation of multiple sessions, and physical profile-file removal.
- `test/account-deletion.integration.test.js` checks transactional erasure, preservation of another user's public data and enrollments, removal of received private messages and pending uploads, coach unassignment, repeated schema setup, rollback, and durable storage retries. It also accepts `LGS_TEST_MYSQL_PIPE` on Windows.
- Existing media quota and TURN SQL integration tests remain enabled by the same test database settings.

Google-domain behavior, CSP in real browsers, production proxies, actual TURN revocation, external storage permissions, and operator privacy disclosures require staging verification. No external provider was exercised with real credentials.
