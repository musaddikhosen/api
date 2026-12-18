# CarryBee Fraud Checker — Render Edition

Node.js + Playwright service for querying the CarryBee Merchant fraud-checker page. The service attempts a candidate JSON endpoint, then observes the merchant page XHR/fetch JSON responses and finally parses rendered text. The candidate endpoint is not assumed to be official or guaranteed. Diagnostic logs include response paths and JSON keys only; they omit query strings, cookies, and response values.

## Render deployment

- Runtime: Docker
- Dockerfile: `./Dockerfile`
- Docker context: `.`
- Build/start commands: leave blank (Dockerfile handles both)
- Health check path: `/health`

## Environment variables

Required (choose one authentication method):

- `CARRYBEE_FRAUD_URL`: `https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=`
- `CARRYBEE_COOKIE`: raw Cookie request-header value, without the leading `Cookie:` label; OR
- `CARRYBEE_STORAGE_STATE_JSON`: complete Playwright storage-state JSON string (alternative to `CARRYBEE_COOKIE`).

Optional:

- `CARRYBEE_BUSINESS_ID`: defaults to the business ID parsed from `CARRYBEE_FRAUD_URL` (30340 for the supplied URL).
- `MAX_CONCURRENT_LOOKUPS`: defaults to `1`.
- `RATE_LIMIT_PER_MINUTE`: defaults to `8` in the server code.
- `NAVIGATION_TIMEOUT_MS`: defaults to `60000`.
- `API_TIMEOUT_MS`: defaults to `12000`.

Never commit cookies, storage-state JSON, passwords, or browser profiles to GitHub. Set them only in Render Environment as Secret values. Use only an account/session you are authorized to access and comply with CarryBee's terms and privacy requirements.

## Endpoints

- `GET /health`
- `GET /api/check?phone=01XXXXXXXXX`

## Local checks

```bash
npm test
npm start
```

## Troubleshooting

- `NOT_LOGGED_IN`: session expired or invalid; renew the secret in Render.
- `NO_RECORDS`: CarryBee returned no record for the submitted phone number.
- `PARSE_FAILED`: the page loaded but visible labels/data could not be parsed. Check Render Logs for a redacted page diagnostic.
- `UPSTREAM_ERROR` / `TIMEOUT`: check Render Logs and retry later.

This project has unit tests for parsing and response normalization. A successful live lookup still requires a valid CarryBee session. Check /health for version 4.0.0 after deployment. If PARSE_FAILED remains, share the Render log lines beginning with “CarryBee page diagnostic” after removing any phone number or personal data. Never share Cookie or Storage State.
