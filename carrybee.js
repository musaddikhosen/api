'use strict';
const { chromium } = require('playwright');
const { buildFraudCheckerUrl } = require('./url');
const { fetchFraudStatsFromApi } = require('./carrybee-api');
const { parseStats } = require('./stats');

const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT_LOOKUPS || 1));
const NAV_TIMEOUT = Math.max(15_000, Number(process.env.NAVIGATION_TIMEOUT_MS || 60_000));
let active = 0;

class LookupError extends Error {
  constructor(code, publicMessage) { super(publicMessage); this.code = code; this.publicMessage = publicMessage; }
}

function getCookieHeader() {
  const raw = process.env.CARRYBEE_COOKIE;
  if (!raw) return [];
  return raw.replace(/^Cookie:\s*/i, '').split(';').map(part => part.trim()).filter(Boolean).map(part => {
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
  if (active >= MAX_CONCURRENT) throw new LookupError('BUSY', 'এই মুহূর্তে lookup চলছে। ১৫–৩০ সেকেন্ড পরে আবার চেষ্টা করুন।');
  active++;
  let browser;
  let context;
  try {
    // Prefer the portal's JSON data endpoint. This avoids fragile text/label scraping.
    const apiResult = await fetchFraudStatsFromApi(phone);
    if (apiResult.ok) return apiResult.stats;
    if (apiResult.reason === 'AUTH') {
      throw new LookupError('NOT_LOGGED_IN', 'CarryBee API Session গ্রহণ করেনি (401/403)। Render-এর Cookie/Storage State নতুন করে দিন।');
    }

    // Fallback: render the actual merchant page and parse its visible content.
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    context = await createContext(browser);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    page.setDefaultTimeout(20_000);
    await page.goto(buildFraudCheckerUrl(phone), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(2500);

    const currentUrl = page.url();
    const bodyText = await page.locator('body').innerText().catch(() => '');
    if (/login|signin|sign-in|auth/i.test(currentUrl) || /sign in to your account|merchant login|enter your password/i.test(bodyText)) {
      throw new LookupError('NOT_LOGGED_IN', 'CarryBee Merchant Session পাওয়া যায়নি। Render-এর Cookie/Storage State পরীক্ষা করুন।');
    }

    const lower = bodyText.toLowerCase();
    if (/no (data|record|history|parcel|result)|কোনো (তথ্য|রেকর্ড|ডেটা) পাওয়া যায়নি|not found/i.test(lower)) {
      throw new LookupError('NO_RECORDS', 'এই নম্বরের জন্য CarryBee কোনো রেকর্ড দেখায়নি।');
    }

    const stats = parseStats(bodyText);
    if (stats.totalOrders === null && stats.totalDelivery === null && stats.totalCancel === null && stats.deliverySuccessRatio === null) {
      console.error('CarryBee page diagnostic:', JSON.stringify({ url: currentUrl, title: await page.title().catch(() => ''), bodyPreview: bodyText.slice(0, 1200), apiFallbackReason: apiResult.reason, apiStatus: apiResult.status }));
      throw new LookupError('PARSE_FAILED', 'CarryBee পেজ খুলেছে, কিন্তু দৃশ্যমান তথ্যের কাঠামো শনাক্ত করা যায়নি। Render Logs-এ diagnostic আছে।');
    }
    return stats;
  } catch (error) {
    if (error instanceof LookupError) throw error;
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new LookupError('TIMEOUT', 'CarryBee পেজ থেকে উত্তর পেতে বেশি সময় লাগছে। পরে আবার চেষ্টা করুন।');
    console.error('Lookup failure:', error.message);
    throw new LookupError('UPSTREAM_ERROR', 'CarryBee সার্ভার বা Browser request ব্যর্থ হয়েছে। Render Logs পরীক্ষা করুন।');
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    active--;
  }
}

module.exports = { lookupFraudStats };
