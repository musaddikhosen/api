'use strict';

const MERCHANT_ORIGIN = 'https://merchant.carrybee.com';
const API_ORIGIN = 'https://api-merchant.carrybee.com';
const DEFAULT_BUSINESS_ID = '30340';

class CarryBeeError extends Error {
  constructor(code, publicMessage, upstreamStatus = null) {
    super(publicMessage); this.code = code; this.publicMessage = publicMessage; this.upstreamStatus = upstreamStatus;
  }
}

function cookieFromEnv() {
  const raw = (process.env.CARRYBEE_COOKIE || '').trim();
  if (raw) return raw.replace(/^Cookie:\s*/i, '').trim();
  const stateRaw = process.env.CARRYBEE_STORAGE_STATE_JSON;
  if (!stateRaw) return '';
  let state;
  try { state = JSON.parse(stateRaw); }
  catch { throw new CarryBeeError('BAD_SESSION_CONFIG', 'CARRYBEE_STORAGE_STATE_JSON বৈধ JSON নয়।'); }
  return (state.cookies || [])
    .filter(c => c && c.name && typeof c.value === 'string' && (!c.domain || /(^|\.)carrybee\.com$/i.test(c.domain.replace(/^\./, ''))))
    .map(c => `${c.name}=${c.value}`).join('; ');
}

function businessId() {
  const id = String(process.env.CARRYBEE_BUSINESS_ID || DEFAULT_BUSINESS_ID).trim();
  if (!/^\d+$/.test(id)) throw new CarryBeeError('BAD_BUSINESS_ID', 'CARRYBEE_BUSINESS_ID শুধু সংখ্যা হতে হবে।');
  return id;
}

function timeoutSignal(ms) {
  return AbortSignal.timeout(Math.max(1000, Number(ms || 10000)));
}

async function safeFetch(url, cookie, referer, timeoutMs) {
  try {
    return await fetch(url, {
      method: 'GET', signal: timeoutSignal(timeoutMs), redirect: 'manual',
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'Cookie': cookie,
        'Origin': MERCHANT_ORIGIN,
        'Referer': referer,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
      }
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new CarryBeeError('UPSTREAM_TIMEOUT', 'CarryBee সার্ভার উত্তর দিতে দেরি করছে।');
    throw new CarryBeeError('UPSTREAM_NETWORK', 'Render সার্ভার CarryBee-এর সাথে সংযোগ করতে পারেনি।');
  }
}

async function readJson(response) {
  const text = await response.text();
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

function asNumber(obj, names) {
  for (const name of names) {
    const v = obj?.[name];
    if (v === undefined || v === null || v === '') continue;
    const n = typeof v === 'string' ? Number(v.replace(/,/g, '').trim()) : Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function normalize(payload) {
  const nodes = [];
  const seen = new Set();
  const visit = (v, depth = 0) => {
    if (!v || typeof v !== 'object' || depth > 8 || seen.has(v)) return;
    seen.add(v);
    if (!Array.isArray(v)) nodes.push(v);
    for (const child of Object.values(v)) if (child && typeof child === 'object') visit(child, depth + 1);
  };
  visit(payload);
  for (const d of nodes) {
    const delivered = asNumber(d, ['delivered', 'total_delivered', 'totalDelivery', 'total_delivery', 'success', 'successful_delivery']);
    const cancelled = asNumber(d, ['returned', 'cancelled', 'canceled', 'total_cancelled', 'total_canceled', 'totalCancel', 'total_cancel']);
    let total = asNumber(d, ['total', 'total_parcels', 'total_orders', 'totalOrders', 'total_shipments', 'total_consignment']);
    if (total === null && delivered !== null && cancelled !== null) total = delivered + cancelled;
    let ratio = asNumber(d, ['delivery_success_ratio', 'success_ratio', 'deliverySuccessRatio', 'success_percentage', 'delivery_percentage']);
    if (ratio !== null && ratio <= 1) ratio *= 100;
    if (ratio === null && total > 0 && delivered !== null) ratio = delivered / total * 100;
    if (total !== null || delivered !== null || cancelled !== null || ratio !== null) {
      return {
        deliverySuccessRatio: ratio === null ? null : `${Number(ratio.toFixed(2))}%`,
        totalOrders: total, totalDelivery: delivered, totalCancel: cancelled
      };
    }
  }
  return null;
}

async function getSessionStatus(cookie) {
  const url = `${MERCHANT_ORIGIN}/api/auth/session`;
  const response = await safeFetch(url, cookie, `${MERCHANT_ORIGIN}/`, 9000);
  const payload = await readJson(response);
  const user = payload?.user || payload?.data?.user || null;
  const id = user?.businessId || payload?.businessId || payload?.user?.business?.id || null;
  const hasSession = response.ok && Boolean(user || id);
  return { status: response.status, hasSession, businessId: id ? String(id) : null };
}

async function requestStats(phone, cookie, id) {
  const url = `${API_ORIGIN}/api/v2/businesses/${encodeURIComponent(id)}/fraud-check/${encodeURIComponent(phone)}`;
  const referer = `${MERCHANT_ORIGIN}/businesses/${id}/customers/fraud-checker?phone=${encodeURIComponent(phone)}`;
  const response = await safeFetch(url, cookie, referer, process.env.API_TIMEOUT_MS || 15000);
  const payload = await readJson(response);
  if (response.status === 401 || response.status === 403) {
    throw new CarryBeeError('NOT_LOGGED_IN', 'CarryBee API Session গ্রহণ করেনি। Render-এর Cookie Secret নতুন করে সেট করতে হবে।', response.status);
  }
  if (response.status === 404) throw new CarryBeeError('NO_RECORDS', 'CarryBee এই নম্বরের জন্য কোনো রেকর্ড দেয়নি।', 404);
  if (response.status === 429) throw new CarryBeeError('RATE_LIMITED_UPSTREAM', 'CarryBee সাময়িকভাবে Request সীমিত করেছে। পরে আবার চেষ্টা করুন।', 429);
  if (!response.ok) throw new CarryBeeError('UPSTREAM_HTTP', `CarryBee API HTTP ${response.status} রেসপন্স দিয়েছে।`, response.status);
  const stats = normalize(payload?.data ?? payload);
  if (!stats) {
    const keys = payload && typeof payload === 'object' ? Object.keys(payload).slice(0, 20) : [];
    throw new CarryBeeError('UNKNOWN_API_SCHEMA', `CarryBee API HTTP 200 দিয়েছে, কিন্তু পরিচিত Statistics Field পাওয়া যায়নি। Response keys: ${keys.join(', ') || '(none)'}`, response.status);
  }
  return stats;
}

async function checkCarryBee(phone) {
  const cookie = cookieFromEnv();
  if (!cookie) throw new CarryBeeError('NOT_CONFIGURED', 'Render Environment-এ CARRYBEE_COOKIE Secret যোগ করুন।');
  const id = businessId();
  return requestStats(phone, cookie, id);
}

async function getSafeDiagnostics() {
  let cookie;
  try { cookie = cookieFromEnv(); }
  catch (e) { return { ok: false, version: '5.0.0', cookieConfigured: true, configValid: false, error: e.code }; }
  if (!cookie) return { ok: false, version: '5.0.0', cookieConfigured: false, configValid: true, error: 'COOKIE_MISSING' };
  try {
    const session = await getSessionStatus(cookie);
    return {
      ok: session.hasSession,
      version: '5.0.0', runtime: 'node-http-only', browserRequired: false,
      cookieConfigured: true,
      merchantSession: session.hasSession ? 'authenticated' : 'not_confirmed',
      merchantSessionHttpStatus: session.status,
      detectedBusinessId: session.businessId,
      configuredBusinessId: businessId(),
      apiHost: 'api-merchant.carrybee.com'
    };
  } catch (e) {
    return { ok: false, version: '5.0.0', cookieConfigured: true, merchantSession: 'check_failed', error: e.code || 'NETWORK_ERROR' };
  }
}

module.exports = { checkCarryBee, getSafeDiagnostics, normalize, cookieFromEnv };
