'use strict';
const { chromium } = require('playwright');
const { buildFraudCheckerUrl } = require('./url');

const MERCHANT_BASE = process.env.CARRYBEE_FRAUD_URL || 'https://merchant.carrybee.com/businesses/30340/customers/fraud-checker?phone=';

const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT_LOOKUPS || 2));
const NAV_TIMEOUT = Math.max(15_000, Number(process.env.NAVIGATION_TIMEOUT_MS || 60_000));
let active = 0;

class LookupError extends Error {
  constructor(code, publicMessage) { super(publicMessage); this.code = code; this.publicMessage = publicMessage; }
}

function getCookieHeader() {
  const raw = process.env.CARRYBEE_COOKIE;
  if (!raw) return [];
  return raw.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const i = part.indexOf('=');
    if (i <= 0) return null;
    return { name: part.slice(0, i).trim(), value: part.slice(i + 1).trim(), domain: 'merchant.carrybee.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' };
  }).filter(Boolean);
}

async function createContext(browser) {
  const options = { viewport: { width: 1365, height: 900 }, locale: 'en-US' };
  const state = process.env.CARRYBEE_STORAGE_STATE_JSON;
  if (state) {
    try { options.storageState = JSON.parse(state); }
    catch { throw new LookupError('BAD_SESSION_CONFIG', 'Render-এর CARRYBEE_STORAGE_STATE_JSON Secret-এ বৈধ JSON নেই।'); }
  }
  const context = await browser.newContext(options);
  if (!state) {
    const cookies = getCookieHeader();
    if (!cookies.length) {
      await context.close();
      throw new LookupError('NOT_CONFIGURED', 'Render Environment-এ CARRYBEE_COOKIE অথবা CARRYBEE_STORAGE_STATE_JSON Secret সেট করা হয়নি।');
    }
    await context.addCookies(cookies);
  }
  return context;
}

async function lookupFraudStats(phone) {
  if (active >= MAX_CONCURRENT) throw new LookupError('BUSY', 'এই মুহূর্তে অনেকগুলো lookup চলছে। ১৫–৩০ সেকেন্ড পরে আবার চেষ্টা করুন।');
  active++;
  let browser;
  let context;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    context = await createContext(browser);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    page.setDefaultTimeout(20_000);
    await page.goto(buildFraudCheckerUrl(phone), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const currentUrl = page.url();
    if (/login|signin|sign-in|auth/i.test(currentUrl)) {
      throw new LookupError('NOT_LOGGED_IN', 'CarryBee Session মেয়াদ শেষ বা Cookie সঠিক নয়। নতুন Session Secret দিন।');
    }
    try {
      await page.waitForFunction(() => document.body && /Total Orders/i.test(document.body.innerText), null, { timeout: 25_000 });
    } catch {
      const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 800).toLowerCase();
      if (body.includes('login') || body.includes('sign in')) throw new LookupError('NOT_LOGGED_IN', 'CarryBee Merchant-এ লগইন করা Session পাওয়া যায়নি।');
      throw new LookupError('PAGE_CHANGED', 'CarryBee Fraud Checker পেজে প্রত্যাশিত তথ্য পাওয়া যায়নি। পোর্টালের পেজ/লেবেল পরিবর্তিত হয়ে থাকতে পারে।');
    }
    const text = await page.locator('body').innerText();
    const stats = parseStats(text);
    if (stats.totalOrders === null && stats.totalDelivery === null && stats.totalCancel === null && stats.deliverySuccessRatio === null) {
      throw new LookupError('PARSE_FAILED', 'CarryBee পেজ লোড হয়েছে, কিন্তু পরিসংখ্যান পড়া যায়নি।');
    }
    return stats;
  } catch (error) {
    if (error instanceof LookupError) throw error;
    if (error.name === 'TimeoutError') throw new LookupError('TIMEOUT', 'CarryBee পেজ থেকে উত্তর পেতে বেশি সময় লাগছে। পরে আবার চেষ্টা করুন।');
    console.error('Lookup failure:', error.message);
    throw new LookupError('UPSTREAM_ERROR', 'CarryBee সার্ভার বা Browser request ব্যর্থ হয়েছে। পরে আবার চেষ্টা করুন।');
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    active--;
  }
}

module.exports = { lookupFraudStats };
