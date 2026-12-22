# PRIMORA Recovery-Key Account API

Status: backend prototype added on `primora-connect-account-discovery`. It is not yet wired into the Windows or Android user interfaces and is not production-ready.

## Endpoints

All endpoints are served by the existing Worker origin under `/v1/accounts`.

- `POST /v1/accounts/create` — creates an account and returns `accountId`, a one-time 256-bit hexadecimal `recoveryKey`, and a 256-bit `sessionToken`. The recovery key is returned only at creation; the server stores its SHA-256 hash.
- `POST /v1/accounts/authenticate` — accepts `accountId` and `recoveryKey`; returns a 30-day session token.
- `GET /v1/accounts/{accountId}/devices` — returns the authenticated account's registered-device list.
- `POST /v1/accounts/{accountId}/devices` — adds or renames a device using `deviceId` and `name`.
- `DELETE /v1/accounts/{accountId}/devices/{deviceId}` — removes a device from the account directory.
- `POST /v1/accounts/{accountId}/sessions/revoke-others` — revokes other account sessions while retaining the current session.

Protected endpoints require `Authorization: Bearer {sessionToken}`. Account IDs are identifiers, not credentials. A recovery key or session token must never be put in a QR URL, log, screenshot, or support message.

## Storage and limits

The account Durable Object stores the recovery-key hash, hashed session tokens, and account-scoped device directory. Session tokens expire after 30 days; the service keeps at most 20 sessions and 50 device-directory entries per account. Recovery keys are generated from 32 cryptographically random bytes.

## Required work before real use

1. Wire account creation/sign-in into the Windows app and protect its session token and recovery key with Electron `safeStorage`.
2. Implement the Android client with Android Keystore-backed credential storage; the existing mobile page is not a native APK.
3. Enroll Windows device identities into the authenticated account automatically; currently the directory API and the existing per-device gateway are separate pieces.
4. Add recovery-key rotation, explicit session/device revocation UI, abuse/rate limiting, audit events, and account deletion.
5. Add automated Worker tests for create/authenticate, invalid/replayed credentials, account isolation, expiry, revocation, and malformed input.
6. Review CORS/origin policy, brute-force controls, operational quotas, data retention and incident recovery before deployment.
7. Deploy the Worker and perform real Windows/Android end-to-end tests.

This commit does not deploy Cloudflare infrastructure, does not modify the Windows or Android UI, and does not make automatic computer discovery operational. Cloudflare usage remains subject to current plan quotas and terms; no paid upgrade should be enabled automatically.
