# CarryBee Fraud Checker v5 — HTTP-only Render build

This version does **not** use Chromium or Playwright. It runs in a small Node 22 Docker image and calls the CarryBee merchant session endpoint and merchant fraud-check JSON endpoint over HTTPS using Node 22's built-in `fetch`. Docker is only the packaging/runtime; no browser binary is installed.

## Render settings
- Runtime: Docker
- Dockerfile: `./Dockerfile`
- Docker context: `.`
- Build/start commands: leave blank (Dockerfile handles both)
- Health path: `/health`

## Required Render secret
- `CARRYBEE_COOKIE`: Cookie request-header value copied from an authenticated CarryBee Merchant request. Paste the value only, without the `Cookie:` label.

## Other environment variables
- `CARRYBEE_BUSINESS_ID=30340`
- `RATE_LIMIT_PER_MINUTE=5`
- `API_TIMEOUT_MS=15000`

Do not install Chromium or Playwright. `/health` reports app health only; `/api/diagnostics` checks whether the configured cookie is recognized by the merchant session endpoint. It never returns secrets.

## Endpoints
- `GET /health`
- `GET /api/diagnostics`
- `GET /api/check?phone=01XXXXXXXXX`

## Important
The upstream API route is not documented in an official CarryBee API reference. It is an observed route reported by a third-party open-source integration, so the live response and your account permissions must be verified. This project never fabricates fallback statistics: if the upstream schema is not recognized, it returns `UNKNOWN_API_SCHEMA`.

Use only an account/session you are authorized to access. Fraud results contain personal information; add user authentication, quotas, and access controls before exposing the service publicly. Never commit cookies or storage-state files to GitHub.
