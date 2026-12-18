# CarryBee Fraud Checker — Render Edition

A Node.js + Playwright web service based on the supplied local CarryBee Fraud Checker. It serves the web UI and exposes `GET /api/check?phone=01XXXXXXXXX`.

## What is included

- Existing Bengali web interface, with JSON copy/download controls.
- Headless Chromium automation using Playwright (Docker image includes browser dependencies).
- Per-request isolated browser context; no shared on-disk browser profile.
- Session supplied through Render Secrets (`CARRYBEE_COOKIE` or `CARRYBEE_STORAGE_STATE_JSON`).
- Basic per-IP rate limiting, concurrency cap, input validation, health endpoint, and no-store API responses.
- Docker deployment configuration for Render.

## Deploy on Render

1. Create a **private** GitHub repository and upload the contents of this folder (not the parent folder).
2. In Render, choose **New + → Web Service**, connect the repository, and select **Docker** as the runtime/environment.
3. Create the service. Render builds the included `Dockerfile`; no separate build/start command is required.
4. Open **Environment** and add the session as a **Secret**. Prefer `CARRYBEE_STORAGE_STATE_JSON` if you exported a valid Playwright storage-state JSON. Otherwise add `CARRYBEE_COOKIE` with the Cookie request-header value copied from an authenticated request to `merchant.carrybee.com`.
5. Add optional settings if needed:
   - `MAX_CONCURRENT_LOOKUPS` = `1` (recommended on the Free instance)
   - `RATE_LIMIT_PER_MINUTE` = `5`
   - `CARRYBEE_FRAUD_URL` = the exact fraud-checker page URL for your merchant account (default contains merchant/business ID `30340`).
6. Save changes and deploy. Open `/health` to verify the service is running.

Do not put cookies, storage-state files, `.env` files, or browser profiles in GitHub. If a cookie has ever been committed or shared, revoke the merchant session and create a new one.

## API

`GET /api/check?phone=01763295278`

Success response:

```json
{
  "ok": true,
  "phone": "01763295278",
  "fetchedAt": "2026-12-18T00:00:00.000Z",
  "data": {
    "deliverySuccessRatio": "85%",
    "totalOrders": 20,
    "totalDelivery": 17,
    "totalCancel": 3
  }
}
```

`GET /health` returns service status. The API does not intentionally store lookup numbers or result data.

## Important operational limits

The included `render.yaml` selects the Free web-service plan. Render Free services sleep after 15 minutes without traffic and the first request after sleep can take about a minute. Free services have 512 MB RAM, so this project deliberately allows only one simultaneous browser lookup by default. For a public service with regular traffic, consider a paid instance and add stronger abuse controls.


- This service uses the merchant session configured by the owner. All visitors' lookups are performed through that one merchant account; it is not a separate CarryBee login for each visitor.
- Public access can consume the merchant account's quota and may be restricted by CarryBee's terms, anti-automation controls, or rate limits. Obtain permission for automated access and public redistribution before exposing it publicly.
- The included per-IP limiter and low concurrency limit reduce accidental overload; they are not strong abuse prevention. For a public production service, add user authentication, CAPTCHA, request quotas, monitoring, and a way to disable access quickly.
- Render instances can restart. This app does not rely on a persistent browser profile; it rebuilds a clean browser context for each lookup from the configured secret.
- Cookie-only login may not be sufficient if CarryBee binds sessions to additional browser state, local storage, CSRF tokens, IP address, or device fingerprint. In that case use a valid Playwright storage-state JSON or adjust the integration to CarryBee's authorized API.
- The HTML parser is based on the labels in the supplied project. If CarryBee changes its page layout or labels, parsing may need updating.
- Do not use this tool to make decisions about a person without appropriate notice, lawful basis, and human review. Treat phone-number-linked delivery history as personal data.

## Local development

Requires Node.js 22+ and a compatible Playwright Chromium installation.

```bash
npm install
npx playwright install chromium
cp .env.example .env
# Put a valid session in .env locally; never commit it.
npm start
```

Then open `http://localhost:10000`.

## Configuration reference

| Variable | Required | Description |
|---|---:|---|
| `CARRYBEE_COOKIE` | One session option | Cookie header value for merchant.carrybee.com |
| `CARRYBEE_STORAGE_STATE_JSON` | One session option | Playwright storage-state JSON; preferred when available |
| `CARRYBEE_FRAUD_URL` | No | Merchant fraud-checker page URL; default has business ID 30340 |
| `MAX_CONCURRENT_LOOKUPS` | No | Simultaneous browser lookups; default 2 |
| `RATE_LIMIT_PER_MINUTE` | No | Requests per IP per minute; default 8 |
| `NAVIGATION_TIMEOUT_MS` | No | Navigation timeout; default 60000 |
| `PORT` | No | HTTP port; Render supplies this automatically |
