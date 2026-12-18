'use strict';
const express = require('express');
const path = require('node:path');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { lookupFraudStats } = require('./src/carrybee');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const PHONE_RE = /^01[3-9]\d{8}$/;
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const limiter = rateLimit({
  windowMs: 60_000,
  limit: Number(process.env.RATE_LIMIT_PER_MINUTE || 8),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { ok: false, error: 'অনেক বেশি অনুরোধ করা হয়েছে। এক মিনিট পরে আবার চেষ্টা করুন।', code: 'RATE_LIMITED' }
});

app.get('/health', (_req, res) => res.json({ ok: true, service: 'carrybee-fraud-checker', status: 'ready', version: '4.0.0' }));

app.get('/api/check', limiter, async (req, res) => {
  const phone = String(req.query.phone || '').replace(/[\s-]/g, '');
  if (!PHONE_RE.test(phone)) {
    return res.status(400).json({ ok: false, code: 'BAD_PHONE', error: 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন।' });
  }
  try {
    const data = await lookupFraudStats(phone);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, phone, fetchedAt: new Date().toISOString(), data });
  } catch (error) {
    const code = error.code || 'UPSTREAM_ERROR';
    const status = code === 'NOT_CONFIGURED' ? 503 : code === 'NOT_LOGGED_IN' ? 401 : code === 'BUSY' ? 429 : code === 'NO_RECORDS' ? 404 : 502;
    return res.status(status).json({ ok: false, code, error: error.publicMessage || 'CarryBee থেকে তথ্য আনা যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।' });
  }
});

app.get(/.*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`CarryBee Fraud Checker listening on ${PORT}`));
