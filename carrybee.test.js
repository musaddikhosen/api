'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStats } = require('./stats');
const { buildFraudCheckerUrl } = require('./url');

test('parses stats in the same value-before-label layout as the supplied project', () => {
  const parsed = parseStats('85%\nDelivery Success Ratio\n20\nTotal Orders\n17\nTotal Delivery\n3\nTotal Cancel');
  assert.deepEqual(parsed, { deliverySuccessRatio: '85%', totalOrders: 20, totalDelivery: 17, totalCancel: 3 });
});

test('supports comma-separated counts and decimal ratios', () => {
  const parsed = parseStats('92.5 %\n1,250\nTotal Orders\n1,100\nTotal Delivered\n150\nTotal Cancelled');
  assert.deepEqual(parsed, { deliverySuccessRatio: '92.5%', totalOrders: 1250, totalDelivery: 1100, totalCancel: 150 });
});

test('returns null for missing fields', () => {
  assert.deepEqual(parseStats('No matching stats'), { deliverySuccessRatio: null, totalOrders: null, totalDelivery: null, totalCancel: null });
});

test('builds the exact merchant URL when the configured URL already ends with phone=', () => {
  const old = process.env.CARRYBEE_FRAUD_URL;
  process.env.CARRYBEE_FRAUD_URL = 'https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=';
  try {
    assert.equal(buildFraudCheckerUrl('01712345678'), 'https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=01712345678');
  } finally {
    if (old === undefined) delete process.env.CARRYBEE_FRAUD_URL;
    else process.env.CARRYBEE_FRAUD_URL = old;
  }
});

const { normalizeFraudPayload, getBusinessId } = require('./carrybee-api');

test('normalizes CarryBee JSON API response fields', () => {
  assert.deepEqual(normalizeFraudPayload({ data: { total: 20, delivered: 17, returned: 3 } }), {
    deliverySuccessRatio: '85%', totalOrders: 20, totalDelivery: 17, totalCancel: 3
  });
});

test('normalizes alternative CarryBee API field names', () => {
  assert.deepEqual(normalizeFraudPayload({ data: { total_parcels: '1,250', total_delivered: 1100, total_cancelled: 150 } }), {
    deliverySuccessRatio: '88%', totalOrders: 1250, totalDelivery: 1100, totalCancel: 150
  });
});

test('derives business ID from configured merchant URL', () => {
  const old = process.env.CARRYBEE_FRAUD_URL;
  process.env.CARRYBEE_FRAUD_URL = 'https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=';
  try { assert.equal(getBusinessId(), '30340'); }
  finally { if (old === undefined) delete process.env.CARRYBEE_FRAUD_URL; else process.env.CARRYBEE_FRAUD_URL = old; }
});


test('finds fraud stats nested inside a merchant XHR JSON response', () => {
  assert.deepEqual(normalizeFraudPayload({ success: true, payload: { result: { summary: { total_orders: 20, total_delivered: 17, total_cancelled: 3 } } } }), {
    deliverySuccessRatio: '85%', totalOrders: 20, totalDelivery: 17, totalCancel: 3
  });
});
