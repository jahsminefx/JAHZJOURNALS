import { test, expect } from '@playwright/test';

const API_URL = process.env.E2E_API_URL || 'http://localhost:5000/api';
const USER_A_EMAIL = process.env.E2E_CALC_USER_A_EMAIL || '';
const USER_A_PASSWORD = process.env.E2E_CALC_USER_A_PASSWORD || '';
const USER_B_EMAIL = process.env.E2E_CALC_USER_B_EMAIL || '';
const USER_B_PASSWORD = process.env.E2E_CALC_USER_B_PASSWORD || '';

const VIEWPORTS = [
  { name: 'mobile-360', width: 360, height: 640 },
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
];

async function setTheme(page, theme) {
  await page.evaluate((target) => {
    localStorage.setItem('jahzjournals-theme', target);
    document.documentElement.classList.remove('light', 'dark');
    document.documentElement.classList.add(target);
  }, theme);
}

async function dismissCookieBanner(page) {
  const cookieRegion = page.getByRole('region', { name: /Cookie consent/i });
  if (await cookieRegion.isVisible({ timeout: 2500 }).catch(() => false)) {
    const acceptBtn = cookieRegion.getByRole('button', { name: /Accept All/i });
    if (await acceptBtn.isVisible().catch(() => false)) {
      await acceptBtn.click();
      await cookieRegion.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
  }
}

async function loginViaUi(page, email, password) {
  await page.goto('/login');
  await dismissCookieBanner(page);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login/i, { timeout: 15000 });
}

async function selectCustomOptionById(page, triggerId, optionTextRegex) {
  const trigger = page.locator(`#${triggerId}`);
  await trigger.click();
  const listbox = page.locator('[role="listbox"]');
  await expect(listbox).toBeVisible({ timeout: 5000 });
  await listbox.getByRole('option', { name: optionTextRegex }).first().click();
}

test.describe('Position Size & Risk Calculator — Full E2E Upgrade Suite', () => {
  test.setTimeout(45000);

  test('1. Standalone /risk-calculator calculates accurately and has zero overflow across 6 viewports in light & dark themes', async ({ page }) => {
    const consoleErrors = [];
    const failedApiRequests = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore unauthenticated /auth/me 401 probe for guest visitors if browser logs it
        if (!text.includes('401') && !text.includes('auth/me')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 500) {
        failedApiRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/risk-calculator');
    await dismissCookieBanner(page);
    await setTheme(page, 'dark');

    await expect(page.getByRole('heading', { name: /Position Size & Risk Calculator/i })).toBeVisible();
    const contextStrip = page.getByTestId('calculator-context-strip');
    await expect(contextStrip).toBeVisible();
    await expect(contextStrip).toContainText('Account:');
    await expect(contextStrip).toContainText('Spec:');
    await expect(contextStrip).toContainText('FX:');
    await expect(contextStrip).toContainText('Price:');

    // Switch instrument to XAUUSD using searchable InstrumentSelector
    await page.getByRole('button', { name: 'Select trading instrument or pair' }).click();
    await page.getByLabel('Search trading instruments').fill('XAUUSD');
    await page.getByRole('option', { name: /XAUUSD/i }).first().click();

    // Enter balance, risk %, entry, SL
    await page.getByPlaceholder('10000').fill('10000');
    await page.getByLabel('Risk percentage').fill('1');
    await page.getByLabel('Entry price').fill('2650');
    await page.getByLabel('Stop loss price').fill('2640');

    // XAUUSD $10 move = 100 pips ($1,000/lot) -> $100 risk = 0.1 lots
    await expect(page.locator('text=0.1').first()).toBeVisible();
    await expect(page.locator('text=$100').first()).toBeVisible();

    // Responsive + theme overflow sweep
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(80);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(
          overflow.scrollWidth,
          `Horizontal overflow on ${vp.name} (${theme}): ${overflow.scrollWidth} > ${overflow.innerWidth}`
        ).toBeLessThanOrEqual(overflow.innerWidth + 1);
      }
    }

    expect(failedApiRequests, `Unexpected 5xx API failures: ${failedApiRequests.join(', ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });

  test('2. Apply Position Size to New Trade preserves account, currency, risk%, brokerProfileId, prices, and lotSize', async ({ page }) => {
    test.skip(!USER_A_EMAIL || !USER_A_PASSWORD, 'Requires E2E_CALC_USER_A_EMAIL and E2E_CALC_USER_A_PASSWORD (seeded PRO user).');

    await loginViaUi(page, USER_A_EMAIL, USER_A_PASSWORD);
    await page.goto('/risk-calculator');

    // Select E2E Standard USD 10K account so tradingAccountId transfers in handoff
    await page.getByRole('combobox').first().click();
    await page.locator('[role="listbox"]').getByRole('option', { name: /E2E Standard USD 10K/i }).first().click();

    // Open Broker Specification panel & save a custom profile
    await page.getByRole('button', { name: /Broker Specification:/i }).click();
    const profileName = `E2E Profile ${Date.now()}`;
    await page.getByPlaceholder(/Save new broker profile as/i).fill(profileName);
    await page.getByRole('button', { name: 'Save as New' }).click();
    await expect(page.getByText(new RegExp(`Saved broker profile "${profileName}"`, 'i'))).toBeVisible({ timeout: 10000 });

    // Select EURUSD via quick pick or selector and set clean setup
    await page.getByRole('button', { name: 'Select trading instrument or pair' }).click();
    await page.getByLabel('Search trading instruments').fill('EURUSD');
    await page.getByRole('option', { name: /EURUSD/i }).first().click();

    await page.getByLabel('Risk percentage').fill('1');
    await page.getByLabel('Entry price').fill('1.1000');
    await page.getByLabel('Stop loss price').fill('1.0980');
    await page.getByLabel('Take profit price').fill('1.1040');

    // Click Apply Position Size to New Trade
    await page.getByRole('button', { name: /Apply Position Size to New Trade/i }).click();
    await expect(page).toHaveURL(/\/trades\/new\?/i, { timeout: 10000 });

    const url = new URL(page.url());
    expect(url.searchParams.get('tradingAccountId')).toBeTruthy();
    expect(url.searchParams.get('pair')).toBe('EURUSD');
    expect(url.searchParams.get('direction')).toBe('BUY');
    expect(url.searchParams.get('accountCurrency')).toBeTruthy();
    expect(url.searchParams.get('riskPercent')).toBe('1');
    expect(url.searchParams.get('brokerProfileId')).toBeTruthy();
    expect(Number(url.searchParams.get('lotSize'))).toBeGreaterThan(0);
    expect(Number(url.searchParams.get('riskAmount'))).toBeGreaterThan(0);
    expect(url.searchParams.get('entryPrice')).toBe('1.1000');
    expect(url.searchParams.get('stopLoss')).toBe('1.0980');
    expect(url.searchParams.get('takeProfit')).toBe('1.1040');

    // Confirm QuickTradeForm hydrated those exact numeric values (parsePositiveParam trims trailing zeros)
    await expect(page.locator('#quick-pair')).toHaveValue('EURUSD');
    expect(Number(await page.locator('#quick-entry-price').inputValue())).toBeCloseTo(1.1, 5);
    expect(Number(await page.locator('#quick-stop-loss').inputValue())).toBeCloseTo(1.098, 5);
    expect(Number(await page.locator('#quick-take-profit').inputValue())).toBeCloseTo(1.104, 5);
    await expect(page.locator('#quick-lot-size')).not.toHaveValue('');
    await expect(page.locator('#quick-risk-amount')).not.toHaveValue('');
  });

  test('3. Quick Trade Account Switching updates context strip and recalculates lot size & risk', async ({ page }) => {
    test.skip(!USER_A_EMAIL || !USER_A_PASSWORD, 'Requires E2E_CALC_USER_A_EMAIL and E2E_CALC_USER_A_PASSWORD (seeded PRO user with USD + EUR accounts).');

    await loginViaUi(page, USER_A_EMAIL, USER_A_PASSWORD);
    await page.goto('/trades/new?pair=EURUSD&direction=BUY&entryPrice=1.1000&stopLoss=1.0980&takeProfit=1.1040');

    await expect(page.locator('#quick-pair')).toHaveValue('EURUSD');
    await selectCustomOptionById(page, 'quick-account-id', /E2E Standard USD 10K/i);
    await page.getByRole('button', { name: /Calc Lot|Auto Size|Calculate/i }).first().click();

    const lotUsd = Number(await page.locator('#quick-lot-size').inputValue());
    const riskUsd = Number(await page.locator('#quick-risk-amount').inputValue());
    expect(lotUsd).toBeGreaterThan(0);
    expect(riskUsd).toBeGreaterThan(0);

    // Switch to EUR 25K account -> expect account switch notice and recalculated sizing
    await selectCustomOptionById(page, 'quick-account-id', /E2E Standard EUR 25K/i);
    await expect(page.getByRole('status').filter({ hasText: /Recalculated for E2E Standard EUR 25K/i })).toBeVisible({ timeout: 5000 });

    const lotEur = Number(await page.locator('#quick-lot-size').inputValue());
    expect(lotEur).not.toBe(lotUsd);
    await expect(page.locator('text=E2E Standard EUR 25K').first()).toBeVisible();
  });

  test('4. Prop-Firm Restrictions allow a safe trade and block a breaching trade with 422 PROP_FIRM_RULE_VIOLATION', async ({ page }) => {
    test.skip(!USER_A_EMAIL || !USER_A_PASSWORD, 'Requires E2E_CALC_USER_A_EMAIL and E2E_CALC_USER_A_PASSWORD (seeded PRO user with prop-firm account).');

    await loginViaUi(page, USER_A_EMAIL, USER_A_PASSWORD);
    await page.goto('/trades/new');

    await selectCustomOptionById(page, 'quick-account-id', /E2E Prop Firm 10K/i);
    await page.locator('#quick-pair').fill('EURUSD');
    await selectCustomOptionById(page, 'quick-status', /Open \(Active\)/i);
    await page.locator('#quick-entry-time').fill('2026-12-21T01:00');
    await page.locator('#quick-entry-price').fill('1.1000');
    await page.locator('#quick-stop-loss').fill('1.0980');
    await page.locator('#quick-lot-size').fill('0.25'); // $50 risk (safe inside $300 daily limit)
    await page.locator('#quick-risk-amount').fill('50');

    const safeCreatePromise = page.waitForResponse(
      (res) => res.url().includes('/api/trades') && !res.url().includes('pre-trade-check') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Save Trade' }).click();
    const safeRes = await safeCreatePromise;
    expect(safeRes.status()).toBe(201);

    // Attempt breaching trade (2.0 lots * 20 pips = $400 + $50 open = $450 > $300 daily limit)
    await page.goto('/trades/new');
    await selectCustomOptionById(page, 'quick-account-id', /E2E Prop Firm 10K/i);
    await page.locator('#quick-pair').fill('EURUSD');
    await selectCustomOptionById(page, 'quick-status', /Planned/i);
    await page.locator('#quick-entry-price').fill('1.1000');
    await page.locator('#quick-stop-loss').fill('1.0980');
    await page.locator('#quick-lot-size').fill('2.0');
    await page.locator('#quick-risk-amount').fill('10'); // Tampered low client value!

    await page.getByRole('button', { name: 'Save Trade' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Trade blocked by risk rules|Daily Loss Breach Risk/i })).toBeVisible({ timeout: 10000 });

    // Confirm backend directly enforces 422 PROP_FIRM_RULE_VIOLATION even if UI is bypassed
    const accountsRes = await page.request.get(`${API_URL}/accounts`);
    const accounts = await accountsRes.json();
    const propAcc = accounts.find((a) => /E2E Prop Firm 10K/i.test(a.name));
    expect(propAcc).toBeTruthy();

    const directRes = await page.request.post(`${API_URL}/trades`, {
      data: {
        tradingAccountId: propAcc.id,
        pair: 'EURUSD',
        direction: 'BUY',
        status: 'PLANNED',
        entryPrice: 1.1000,
        stopLoss: 1.0980,
        lotSize: 2.0,
        riskAmount: 10,
      },
    });
    expect(directRes.status()).toBe(422);
    const directBody = await directRes.json();
    expect(directBody.code).toBe('PROP_FIRM_RULE_VIOLATION');
  });

  test('5. Pre-Trade Service Failure fails closed without saving and recovers on Retry Rule Check', async ({ page }) => {
    test.skip(!USER_A_EMAIL || !USER_A_PASSWORD, 'Requires E2E_CALC_USER_A_EMAIL and E2E_CALC_USER_A_PASSWORD (seeded PRO user).');

    await loginViaUi(page, USER_A_EMAIL, USER_A_PASSWORD);
    await page.goto('/trades/new');

    await selectCustomOptionById(page, 'quick-account-id', /E2E Standard USD 10K/i);
    await page.locator('#quick-pair').fill('EURUSD');
    await selectCustomOptionById(page, 'quick-status', /Planned/i);
    await page.locator('#quick-entry-price').fill('1.1000');
    await page.locator('#quick-stop-loss').fill('1.0980');
    await page.locator('#quick-lot-size').fill('0.2');
    await page.locator('#quick-risk-amount').fill('40');

    let tradeCreateCalls = 0;
    await page.route('**/api/trades', async (route) => {
      if (route.request().method() === 'POST') {
        tradeCreateCalls += 1;
      }
      await route.continue();
    });

    // Fail pre-trade-check with 503
    await page.route('**/api/trades/pre-trade-check', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Simulated pre-trade outage' }),
      });
    });

    await page.getByRole('button', { name: 'Save Trade' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Pre-trade risk check unavailable/i })).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Retry Rule Check' })).toBeVisible();
    expect(tradeCreateCalls, 'Trade must NOT be saved when pre-trade-check fails').toBe(0);

    // Restore pre-trade-check and click Retry Rule Check
    await page.unroute('**/api/trades/pre-trade-check');
    const retrySavePromise = page.waitForResponse(
      (res) => res.url().includes('/api/trades') && !res.url().includes('pre-trade-check') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Retry Rule Check' }).click();
    const retryRes = await retrySavePromise;
    expect(retryRes.status()).toBe(201);
  });

  test('6. Broker Profile Isolation clears localStorage on logout and never leaks User A profile to User B', async ({ page }) => {
    test.skip(
      !USER_A_EMAIL || !USER_A_PASSWORD || !USER_B_EMAIL || !USER_B_PASSWORD,
      'Requires E2E_CALC_USER_A_* and E2E_CALC_USER_B_* credentials.'
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginViaUi(page, USER_A_EMAIL, USER_A_PASSWORD);
    await page.goto('/risk-calculator');

    await page.getByRole('button', { name: /Broker Specification:/i }).click();
    const privateName = 'UserA Private Broker';
    await page.getByPlaceholder(/Save new broker profile as/i).fill(privateName);
    await page.getByRole('button', { name: 'Save as New' }).click();
    await expect(page.getByText(new RegExp(`Saved broker profile "${privateName}"`, 'i'))).toBeVisible({ timeout: 10000 });

    // Log out strictly through the real Sidebar Logout button (no manual localStorage clearing!)
    const logoutBtn = page.getByRole('button', { name: /^Logout$/i }).first();
    await expect(logoutBtn).toBeVisible({ timeout: 5000 });
    await logoutBtn.click();
    await expect(page).toHaveURL(/\/login/i, { timeout: 10000 });

    const cachedAfterLogout = await page.evaluate(() => ({
      v3: localStorage.getItem('jahzjournals-broker-profiles-v3'),
      legacy: localStorage.getItem('jahz_risk_calc_profiles_v1'),
    }));
    expect(cachedAfterLogout.v3).toBeNull();
    expect(cachedAfterLogout.legacy).toBeNull();

    // User B logs in and opens /risk-calculator
    await loginViaUi(page, USER_B_EMAIL, USER_B_PASSWORD);
    await page.goto('/risk-calculator');
    await page.getByRole('button', { name: /Broker Specification:/i }).click();
    await page.getByLabel('Saved Broker Profile').click();
    await expect(page.getByRole('option', { name: new RegExp(privateName, 'i') })).toHaveCount(0);
  });
});
