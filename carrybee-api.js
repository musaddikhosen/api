'use strict';

const DEFAULT_API_BASE = 'https://api-merchant.carrybee.com';
const DEFAULT_BUSINESS_ID = '30340';

function getCookieHeaderFromEnv() {
  const raw = process.env.CARRYBEE_COOKIE;
  if (raw && raw.trim()) return raw.trim().replace(/^Cookie:\s*/i, '');

  const stateRaw = process.env.CARRYBEE_STORAGE_STATE_JSON;
  if (!stateRaw) return '';
  try {
    const state = JSON.parse(stateRaw);
    return (state.cookies || [])
      .filter(c => c && c.name && typeof c.value === 'string' && (!c.domain || /(^|\.)carrybee\.com$/i.test(c.domain.replace(/^\./, ''))))
      .map(c => `${c.name}=${c.value}`)
      .join('; ');
  } catch {
    return '';
  }
}

function firstNumber(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (value !== undefined && value !== null && value !== '') {
      const n = Number(String(value).replace(/,/g, ''));
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function normalizeFraudPayload(payload) {
  const candidates = [];
  const seen = new Set();
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 7 || seen.has(value)) return;
    seen.add(value);
    if (!Array.isArray(value)) candidates.push(value);
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') walk(child, depth + 1);
    }
  }
  walk(payload);

  for (const d of candidates) {
    const totalDelivery = firstNumber(d, [
      'delivered', 'total_delivered', 'totalDelivery', 'total_delivery',
      'successful_delivery', 'success_delivery', 'success', 'total_success'
    ]);
    const totalCancel = firstNumber(d, [
      'returned', 'cancelled', 'canceled', 'total_cancelled', 'total_canceled',
      'totalCancel', 'total_cancel', 'total_returned', 'return', 'failed'
    ]);
    let totalOrders = firstNumber(d, [
      'total', 'total_parcels', 'total_orders', 'totalOrders', 'orders',
      'total_consignment', 'total_consignments', 'total_shipment', 'total_shipments'
    ]);
    if (totalOrders === null && totalDelivery !== null && totalCancel !== null) {
      totalOrders = totalDelivery + totalCancel;
    }

    let ratio = firstNumber(d, [
      'delivery_success_ratio', 'success_ratio', 'deliverySuccessRatio',
      'successRate', 'delivery_rate', 'success_percentage', 'delivery_percentage'
    ]);
    if (ratio !== null) {
      if (ratio > 0 && ratio <= 1) ratio *= 100;
      ratio = `${Number(ratio.toFixed(2))}%`;
    } else if (totalOrders !== null && totalOrders > 0 && totalDelivery !== null) {
      ratio = `${Number(((totalDelivery / totalOrders) * 100).toFixed(2))}%`;
    }

    if (totalOrders !== null || totalDelivery !== null || totalCancel !== null || ratio !== null) {
      return { deliverySuccessRatio: ratio, totalOrders, totalDelivery, totalCancel };
    }
  }
  return null;
}

function getBusinessId() {
  const configured = process.env.CARRYBEE_BUSINESS_ID;
  if (configured && /^\d+$/.test(configured)) return configured;
  const pageUrl = process.env.CARRYBEE_FRAUD_URL || '';
  const match = pageUrl.match(/\/businesses\/(\d+)\//);
  return match ? match[1] : DEFAULT_BUSINESS_ID;
}

async function fetchFraudStatsFromApi(phone) {
  const cookie = getCookieHeaderFromEnv();
  if (!cookie) return { ok: false, reason: 'NO_COOKIE' };

  const businessId = getBusinessId();
  const url = `${DEFAULT_API_BASE}/api/v2/businesses/${encodeURIComponent(businessId)}/fraud-check/${encodeURIComponent(phone)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(process.env.API_TIMEOUT_MS || 12000));
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'Cookie': cookie,
        'Origin': 'https://merchant.carrybee.com',
        'Referer': `https://merchant.carrybee.com/businesses/${businessId}/customers/fraud-checker?phone=${encodeURIComponent(phone)}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
      }
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'AUTH', status: response.status };
    if (!response.ok) return { ok: false, reason: 'HTTP', status: response.status };
    const payload = await response.json().catch(() => null);
    const stats = normalizeFraudPayload(payload);
    if (!stats) return { ok: false, reason: 'UNRECOGNIZED_PAYLOAD', status: response.status, keys: payload && typeof payload === 'object' ? Object.keys(payload) : [] };
    return { ok: true, stats, source: 'api' };
  } catch (error) {
    return { ok: false, reason: error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { fetchFraudStatsFromApi, normalizeFraudPayload, getCookieHeaderFromEnv, getBusinessId };
