'use strict';
const express = require('express');
const path = require('node:path');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { checkCarryBee, getSafeDiagnostics } = require('./src/carrybee');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const PHONE_RE = /^01[3-9]\d{8}$/;
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const limiter = rateLimit({
  windowMs: 60_000,
  limit: Math.max(1, Number(process.env.RATE_LIMIT_PER_MINUTE || 5)),
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', error: 'অনেক বেশি অনুরোধ হয়েছে। এক মিনিট পরে আবার চেষ্টা করুন।' }
});

app.get('/health', (_req, res) => res.json({
  ok: true, service: 'carrybee-fraud-checker', status: 'ready', version: '5.0.0',
  runtime: 'node-http-only', browserRequired: false
}));

// Safe diagnostics: never returns cookie, token, phone, or upstream response body.
app.get('/api/diagnostics', async (_req, res) => {
  const result = await getSafeDiagnostics();
  res.set('Cache-Control', 'no-store');
  res.status(result.ok ? 200 : 503).json(result);
});

app.get('/api/check', limiter, async (req, res) => {
  const phone = String(req.query.phone || '').replace(/[\s-]/g, '');
  if (!PHONE_RE.test(phone)) return res.status(400).json({
    ok: false, code: 'BAD_PHONE', error: 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন।'
  });
  try {
    const data = await checkCarryBee(phone);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, phone, fetchedAt: new Date().toISOString(), data });
  } catch (err) {
    const code = err.code || 'UPSTREAM_ERROR';
    const status = code === 'NOT_CONFIGURED' ? 503 : code === 'NOT_LOGGED_IN' ? 401 :
      code === 'NO_RECORDS' ? 404 : code === 'RATE_LIMITED_UPSTREAM' ? 429 : 502;
    console.error('CarryBee lookup failed:', JSON.stringify({ code, upstreamStatus: err.upstreamStatus || null, message: err.message }));
    return res.status(status).json({ ok: false, code, error: err.publicMessage || 'CarryBee থেকে তথ্য আনা যায়নি। /api/diagnostics দেখুন।' });
  }
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`CarryBee Fraud Checker v5 listening on ${PORT}`));
