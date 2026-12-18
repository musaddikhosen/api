'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize } = require('./carrybee');

test('normalizes documented-style CarryBee counters', () => {
  assert.deepEqual(normalize({ data: { total: 20, delivered: 17, returned: 3 } }), {
    deliverySuccessRatio: '85%', totalOrders: 20, totalDelivery: 17, totalCancel: 3
  });
});
test('normalizes alternative field names', () => {
  assert.deepEqual(normalize({ data: { total_parcels: '1,250', total_delivered: 1100, total_cancelled: 150 } }), {
    deliverySuccessRatio: '88%', totalOrders: 1250, totalDelivery: 1100, totalCancel: 150
  });
});
test('does not invent statistics from unrelated JSON', () => {
  assert.equal(normalize({ ok: true, message: 'success' }), null);
});
test('handles nested response', () => {
  assert.deepEqual(normalize({ result: { summary: { total_orders: 10, total_delivery: 8, total_cancel: 2 } } }), {
    deliverySuccessRatio: '80%', totalOrders: 10, totalDelivery: 8, totalCancel: 2
  });
});
