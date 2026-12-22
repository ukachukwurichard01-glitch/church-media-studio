# PRIMORA Connect — automatic device discovery design

Status: design/implementation plan based on the existing `primora-worldwide-remote` prototype. This document does not claim that a public gateway has been deployed or that Android account sign-in exists.

## Product behaviour

The target experience is:

1. A user creates or signs in to one PRIMORA account on Windows and Android.
2. A Windows installation registers its computer identity to that account automatically when PRIMORA starts.
3. The Android app lists only computers belonging to that authenticated account.
4. The user taps a computer and connects. No IP address, device ID, gateway URL, port forwarding, VPN, or Tailscale setup is exposed in the normal flow.
5. The user can rename a computer, see online/offline state, revoke a phone, and remove a computer.
6. Existing local Wi-Fi QR remote remains available as a fallback.

A one-time QR/pairing code may be offered for initial enrollment or account recovery, but it must not be required every time the user connects.

## What the current prototype actually does

The existing PR #4 branch has:
- A Cloudflare Worker and SQLite-backed Durable Object, not deployed by the source change.
- A Windows outbound WebSocket agent authenticated by a locally generated device secret protected with Electron `safeStorage`.
- A six-digit, five-minute pairing code.
- A mobile browser page that pairs by entering/scanning a device ID and code.
- Per-phone bearer tokens held by the gateway.
- Remote command forwarding over the Windows outbound WebSocket.
- A manual gateway URL field in the Windows UI.

It does **not** yet provide:
- PRIMORA user accounts or a verified identity provider.
- A shared account-to-devices directory.
- Automatic device discovery across a newly installed phone.
- A native Android app/APK.
- A production phone/device revocation and account recovery flow.
- A deployed gateway, production security review, or cross-country end-to-end test.

The mobile browser page now supports recovery-key sign-in, account-scoped device listing and allowlisted account-authenticated remote commands. Its session token is held in JavaScript memory only; a reload requires signing in again. The page is a browser prototype, not a native Android app.

## Recommended free-first architecture

### 1. Identity and account ownership

Implement account identity before automatic discovery. For the first free-first account implementation, use a cryptographically random 256-bit Recovery Key shown once, paired with a non-secret Account ID. The server stores only a hash of the recovery key. Protect the key and session token with Electron `safeStorage` on Windows and Android Keystore in a future native client. Passkeys can be added later as an optional sign-in method.

The account service must support:
- Register and authenticate challenges with short expiry and one-time use.
- Origin/RP-ID validation and replay protection.
- Multiple passkeys/devices per account.
- Recovery and credential revocation.
- Rate limits for registration, login, recovery and pairing.
- Account-scoped device listing; never expose a global directory.

Do not use a device ID, computer name, email address, or pairing code as account authentication.

### 2. Device registration and discovery

After account authentication, Windows enrolls its installation under the account. Store the device secret using Electron `safeStorage`; bind it to the account server-side. Android authenticates to the same account and requests only that account's device list.

The gateway should return device name, last-seen time and online state only after account authentication. Device IDs are locators, not secrets.

### 3. Connection transport

For the current remote-control feature, commands are small JSON messages. Keep the Windows outbound authenticated WebSocket and use the gateway as a control-message relay. This avoids inbound router ports, manual NAT setup and a separate TURN server for basic presentation controls.

For future high-bandwidth streams or screen sharing:
- Attempt WebRTC direct peer-to-peer first.
- Use a TURN relay only when configured and available.
- Do not promise universal direct connectivity: restrictive NATs/firewalls can prevent it.
- Do not silently add a paid relay. If no free relay is available, clearly report that this connection type is unavailable on the current network.

The Cloudflare Worker/Durable Object free tier may be suitable for a small pilot, subject to its current quotas and terms. It is not unlimited, guaranteed free forever, or a promise of zero cost at any scale. Add usage limits and fail-closed behaviour; never auto-upgrade to a paid plan.

### 4. Security requirements before release

- TLS/HTTPS and WSS only.
- Account-scoped authorization on every device-list, status, pairing, revocation and command endpoint.
- Short-lived single-use enrollment challenges; rate limit by account and source IP.
- Strong random device secrets; hash server-side; encrypt at rest on Windows using safeStorage.
- Short-lived access tokens with refresh/revocation; avoid long-lived bearer tokens in browser localStorage.
- Explicit owner approval for a new phone or computer.
- Phone revocation and account-wide sign-out.
- Allowlisted commands only; validate every command and page on both server and desktop.
- Audit events without logging secrets, pairing codes or bearer tokens.
- Abuse controls, bounded message sizes, heartbeat timeouts and reconnect backoff.
- Security review and real Windows/Android tests before production.

## Implementation sequence

1. **Identity foundation:** implement recovery-key account creation and sign-in on the deployed HTTPS origin. (Backend and early Windows/mobile-browser flows now exist on the development branch.)
2. **Account device registry:** connect the authenticated account directory to the existing device Durable Objects; authenticated list, device removal and account-command relay now have a prototype implementation. Automatic Windows enrollment and richer revocation controls remain.
3. **Windows automatic enrollment:** remove the manual gateway URL from normal UI; load the fixed, versioned PRIMORA Connect service endpoint from application configuration. Keep a developer override only for local testing.
4. **Android companion:** native Android app with account sign-in, saved session in Android secure storage, device list, connection status and remote controls.
5. **Transport hardening:** retain WebSocket command relay for control messages; add WebRTC only for future use cases that need a peer data/media channel.
6. **Validation:** unit/API tests, abuse/rate-limit tests, Windows sleep/wake/reconnect tests, Android revocation tests and real cross-country end-to-end testing.

## Release gates and cost policy

- No cloud deployment or account system is implied by this design document.
- Do not publish a production-ready claim until the release gates above pass.
- Use free/open-source components and free-tier infrastructure only for the pilot.
- Never enable billing, paid upgrades, paid APIs or paid relay automatically.
- If a free-tier quota is exhausted, show a clear unavailable/try-later state rather than incurring charges.
- Basic worldwide control is expected to use a low-bandwidth gateway command relay; a TURN relay is not required for that basic command path.
