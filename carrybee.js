'use strict';
const { chromium } = require('playwright');
const { buildFraudCheckerUrl } = require('./url');
const { fetchFraudStatsFromApi, normalizeFraudPayload } = require('./carrybee-api');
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


function safePath(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname}${u.pathname}`; // query strings may contain phone numbers/tokens
  } catch { return 'unknown'; }
}
function topLevelKeys(payload) {
  if (!payload || typeof payload !== 'object') return [];
  return Object.keys(payload).slice(0, 30);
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
    // A 401/403 from the guessed endpoint alone does NOT prove the session is
    // invalid: the portal may require a CSRF header or use a different endpoint.
    // Continue into the real browser page; only its redirect/login screen decides auth.
    if (apiResult.reason === 'AUTH') {
      console.log('Candidate API endpoint returned auth status; checking the merchant page in Chromium.');
    }

    // Fallback: render the actual merchant page and inspect its own XHR/fetch responses.
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    context = await createContext(browser);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    page.setDefaultTimeout(20_000);

    // Observe the portal's own XHR/fetch JSON responses. The merchant frontend may
    // load the statistics asynchronously, so scraping only visible labels is brittle.
    const jsonResponses = [];
    page.on('response', response => {
      const request = response.request();
      if (!['xhr', 'fetch'].includes(request.resourceType())) return;
      const responseUrl = response.url();
      if (!/carrybee\.com/i.test(responseUrl)) return;
      const task = (async () => {
        const contentType = response.headers()['content-type'] || '';
        if (!/json/i.test(contentType)) return;
        const payload = await response.json().catch(() => null);
        if (!payload) return;
        const stats = normalizeFraudPayload(payload);
        jsonResponses.push({
          status: response.status(),
          path: safePath(responseUrl),
          keys: topLevelKeys(payload),
          stats
        });
      })();
      pendingResponseTasks.push(task);
    });
    const pendingResponseTasks = [];
    await page.goto(buildFraudCheckerUrl(phone), { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    await Promise.allSettled(pendingResponseTasks);

    const networkStats = jsonResponses.find(item => item.stats && item.status >= 200 && item.status < 300);
    if (networkStats) {
      console.log('CarryBee JSON response matched:', JSON.stringify({ path: networkStats.path, status: networkStats.status, keys: networkStats.keys }));
      return networkStats.stats;
    }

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
      console.error('CarryBee page diagnostic:', JSON.stringify({ url: safePath(currentUrl), title: await page.title().catch(() => ''), bodyLength: bodyText.length, apiFallbackReason: apiResult.reason, apiStatus: apiResult.status, jsonResponses: jsonResponses.map(({ status, path, keys, stats }) => ({ status, path, keys, matched: Boolean(stats) })) }));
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
