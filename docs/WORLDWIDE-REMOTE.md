# PRIMORA Worldwide Remote — implementation notes

## Goal
Allow the PRIMORA Android companion (or a mobile browser/PWA) to find and control an authorised PRIMORA Windows computer over the public internet. The phone must not need Tailscale, a VPN, router port-forwarding, or the same Wi-Fi network.

## Gateway
This branch introduces a Cloudflare Worker + SQLite-backed Durable Object gateway in `remote-gateway/` and the first Windows-side outbound agent. Each computer has a stable device ID and a locally-held high-entropy secret. The Windows application now has a first-pass outbound authenticated WebSocket agent in `electron/main.cjs`. Its device secret is encrypted with Electron `safeStorage` before being saved in the PRIMORA user-data folder. The gateway routes approved commands back over that socket, and the desktop forwards them into the existing `remote:command` event. This avoids inbound firewall/router configuration.

The gateway offers:
- `POST /v1/devices/{id}/register` — first registration using a generated device secret.
- `POST /v1/devices/{id}/pair/create` — Windows requests a short-lived six-digit pairing code.
- `POST /v1/devices/{id}/pair/claim` — phone exchanges the code for a per-phone bearer token.
- `GET /v1/devices/{id}/discover` — lookup by the exact device ID; it does not enumerate or expose all customers' computers.
- `GET /v1/devices/{id}/status?token=...` and `POST /command` — authenticated status and remote commands.
- `/mobile` — mobile connection page with camera QR scanning where the browser supports BarcodeDetector, plus manual device ID and pairing code entry.

## Deployment
1. Create a Cloudflare account and install Wrangler.
2. From `remote-gateway`, run `npx wrangler login`.
3. Run `npx wrangler deploy`; Wrangler provisions the Durable Object SQLite migration.
4. Set the deployed Worker URL as the PRIMORA worldwide gateway URL in the Windows app and mobile companion.
5. Use HTTPS only. Do not expose device secrets or phone bearer tokens in logs or QR images.

Cloudflare has a free usage tier, but quotas and service terms can change. This is not a guarantee of unlimited or permanently free hosting. No gateway is deployed by this source-code commit.

## Security and limitations
- A device address/ID is a locator, not an authorisation credential.
- Pairing codes expire after five minutes and are single-use.
- The gateway stores hashes of device secrets and phone tokens.
- Discovery requires the exact ID; there is no global public directory of church computers.
- Device owners must revoke a phone by removing its stored phone token; a production UI for revocation is still required.
- The initial mobile page is a browser-based companion prototype, not a signed Android APK.
- Windows-side persistent WebSocket registration, pairing-code UI, secure secret storage, heartbeat/reconnect, and full mobile session persistence must be integrated and tested before this becomes a working end-to-end feature.
- HTTPS protects traffic in transit. A production release should additionally implement rate limiting, audit logs, device revocation UI, abuse controls, and reviewed security tests.

## Existing local remote
The existing same-Wi-Fi QR remote remains unchanged. It continues to work locally and does not depend on the internet gateway.
