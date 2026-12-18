'use strict';

const DEFAULT_URL = 'https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=';
function buildFraudCheckerUrl(phone, configuredUrl = process.env.CARRYBEE_FRAUD_URL || DEFAULT_URL) {
  const url = new URL(configuredUrl);
  url.searchParams.set('phone', phone);
  return url.toString();
}
module.exports = { buildFraudCheckerUrl };
