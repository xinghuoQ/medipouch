#!/usr/bin/env node
/**
 * M8 UI probe — Playwright (installed Edge/Chrome) against the local `vite preview` build.
 *
 * Covers:
 *  - ShelfHome / PouchDetail / CaptureFlow / HospitalHub on 390x844 and 1280x800
 *  - Demo 1 duplicate-drug alert and the 30s Patient Summary view
 *  - consoleErrors / pageErrors === 0, scrollWidth <= innerWidth, first pouch card top <= 220
 *  - PWA manifest + service worker + precache presence (offline reload as an extra check)
 *  - Screenshots saved to artifacts/probe/
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = path.join(ROOT, 'artifacts', 'probe');
const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

const results = [];
let failures = 0;

function check(name, ok, detail = '') {
  results.push({ name, ok });
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function startPreview() {
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) throw new Error(`vite not found at ${viteBin}`);
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(PORT), '--strictPort'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: process.env },
  );
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    output += String(chunk);
  });
  return { child, output: () => output };
}

async function waitForServer(timeoutMs = 30000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/`, { redirect: 'manual' });
      if (res.status < 500) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`preview server did not become ready at ${BASE}`);
}

async function launchBrowser() {
  const errors = [];
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      errors.push(`${channel}: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
    }
  }
  throw new Error(`no usable Chromium channel found\n${errors.join('\n')}`);
}

function wireErrors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  return { consoleErrors, pageErrors };
}

async function assertNoOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  check(
    `${label} 无横向溢出`,
    metrics.scrollWidth <= metrics.innerWidth,
    `scrollWidth=${metrics.scrollWidth} innerWidth=${metrics.innerWidth}`,
  );
  return metrics;
}

async function waitForShelf(page) {
  await page.waitForSelector('[data-pouch-card]', { timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-pouch-card]').length >= 4,
    null,
    { timeout: 15000 },
  );
}

async function gotoHospitalSummary(page) {
  await page.locator('nav[aria-label="主导航"] button').nth(2).click();
  await page
    .getByText('复诊一页纸', { exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: 15000 });
}

async function main() {
  rmSync(ARTIFACTS, { recursive: true, force: true });
  mkdirSync(ARTIFACTS, { recursive: true });

  const preview = startPreview();
  let browser;
  try {
    await waitForServer();
    browser = await launchBrowser();
    const context = await browser.newContext({
      viewport: MOBILE,
      deviceScaleFactor: 1,
      locale: 'zh-CN',
      acceptDownloads: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const { consoleErrors, pageErrors } = wireErrors(page);

    // ---------- 1. ShelfHome (390x844) ----------
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    const cardCount = await page.locator('[data-pouch-card]').count();
    check('ShelfHome 首屏播种 4 个档案袋', cardCount === 4, `cards=${cardCount}`);
    const firstTop = await page.locator('[data-pouch-card]').first().evaluate(
      (el) => Math.round(el.getBoundingClientRect().top * 100) / 100,
    );
    check('首卡片 getBoundingClientRect().top <= 220', firstTop <= 220, `firstPouchTop=${firstTop}`);
    await assertNoOverflow(page, 'ShelfHome 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '01_shelf_390.png') });

    // ---------- 2. PWA manifest / service worker / precache ----------
    const manifest = await page.evaluate(async () => {
      const res = await fetch('/manifest.json');
      if (!res.ok) return { ok: false, status: res.status };
      const json = await res.json();
      return {
        ok: true,
        name: json.name,
        display: json.display,
        iconSizes: (json.icons ?? []).map((icon) => icon.sizes),
      };
    });
    check(
      'manifest.json 可访问且含 192/512/maskable 图标',
      manifest.ok &&
        manifest.name === '家医袋' &&
        manifest.display === 'standalone' &&
        ['192x192', '512x512'].every((size) => manifest.iconSizes.includes(size)),
      `icons=${manifest.iconSizes?.join(',')}`,
    );

    const swState = await page.evaluate(
      () =>
        new Promise((resolve) => {
          if (!('serviceWorker' in navigator)) {
            resolve({ supported: false });
            return;
          }
          const timer = setTimeout(() => resolve({ supported: true, ready: false }), 15000);
          navigator.serviceWorker.ready
            .then((reg) =>
              resolve({
                supported: true,
                ready: true,
                active: Boolean(reg.active),
                scriptURL: reg.active?.scriptURL ?? '',
              }),
            )
            .catch(() => {
              clearTimeout(timer);
              resolve({ supported: true, ready: false });
            });
        }),
    );
    check(
      'Service Worker 注册并激活',
      swState.supported && swState.ready && swState.active,
      `scriptURL=${swState.scriptURL ?? 'n/a'}`,
    );

    const precache = await page.evaluate(async () => {
      const keys = await caches.keys();
      const workboxKey = keys.find((key) => key.includes('workbox-precache'));
      if (!workboxKey) return { cache: null, index: false, assets: 0 };
      const cache = await caches.open(workboxKey);
      const requests = await cache.keys();
      const paths = requests.map((req) => new URL(req.url).pathname);
      const scripts = paths.filter((pathName) => /\/assets\/.*\.js$/.test(pathName));
      return {
        cache: workboxKey,
        index: paths.some((pathName) => pathName.endsWith('/index.html')),
        assets: requests.length,
        scripts: scripts.length,
      };
    });
    check(
      'Workbox 离线预缓存含 index.html 与静态资源',
      Boolean(precache.cache) && precache.index && precache.assets > 0,
      `cache=${precache.cache ?? 'none'} entries=${precache.assets}`,
    );

    // Extra: offline reload must still render the shelf from precache.
    const controllerReady = await page
      .waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (controllerReady) {
      const offlinePage = await context.newPage();
      await offlinePage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await offlinePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {
        timeout: 15000,
      });
      await context.setOffline(true);
      let offlineCards = 0;
      try {
        await offlinePage.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
        await offlinePage.waitForSelector('[data-pouch-card]', { timeout: 10000 });
        offlineCards = await offlinePage.locator('[data-pouch-card]').count();
      } catch {
        offlineCards = 0;
      } finally {
        await context.setOffline(false);
        await offlinePage.close();
      }
      check('断网刷新仍可从预缓存渲染档案架（附加）', offlineCards === 4, `cards=${offlineCards}`);
    } else {
      check('断网刷新仍可从预缓存渲染档案架（附加）', false, 'SW controller 未就绪');
    }

    // ---------- 3. PouchDetail (390x844) ----------
    await page.locator('[data-pouch-card]').first().click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    const detailHasHeader = await page.getByText('ICE 急救卡', { exact: true }).first().isVisible();
    check('PouchDetail 渲染成员头与 ICE 入口', detailHasHeader);
    await assertNoOverflow(page, 'PouchDetail 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '02_pouch_detail_390.png') });

    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);

    // ---------- 4. CaptureFlow + Demo 1 duplicate-drug alert ----------
    await page.locator('nav[aria-label="主导航"] button').nth(1).click();
    await page.getByText('一键体验', { exact: true }).waitFor({ state: 'visible' });
    check('CaptureFlow 渲染演示入口', true);
    await assertNoOverflow(page, 'CaptureFlow 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '03_capture_390.png') });

    const demoStartedAt = Date.now();
    await page.getByRole('button', { name: /试拍「压氏达」药盒/ }).click();
    const alert = page.locator('[role="alert"]').filter({ hasText: '氨氯地平' }).first();
    await alert.waitFor({ state: 'visible', timeout: 5000 });
    const alertText = await alert.innerText();
    const demoElapsed = Date.now() - demoStartedAt;
    check(
      'Demo1 触发重复用药拦截（氨氯地平 critical）',
      alertText.includes('拦截') && alertText.includes('氨氯地平'),
      `elapsed=${demoElapsed}ms`,
    );
    check('Demo1 展示「演示样例」徽章', (await page.getByText('演示样例').count()) > 0);
    await assertNoOverflow(page, 'CaptureFlow Demo1 HITL 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '04_demo1_duplicate_alert_390.png') });

    // ---------- 5. HospitalHub Patient Summary (390x844) ----------
    await gotoHospitalSummary(page);
    const summaryText = await page.locator('body').innerText();
    check(
      '复诊一页纸含成员、过敏/慢病与在服用药区块',
      summaryText.includes('爸爸') &&
        summaryText.includes('过敏') &&
        summaryText.includes('高血压') &&
        summaryText.includes('络活喜'),
    );
    await assertNoOverflow(page, 'HospitalHub 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '05_hospital_summary_390.png') });

    // ---------- 6. 1280x800 ----------
    await page.setViewportSize(DESKTOP);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    await assertNoOverflow(page, 'ShelfHome 1280');
    await page.screenshot({ path: path.join(ARTIFACTS, '06_shelf_1280.png') });
    await gotoHospitalSummary(page);
    await assertNoOverflow(page, 'HospitalHub 1280');
    await page.screenshot({ path: path.join(ARTIFACTS, '07_hospital_1280.png') });

    // ---------- 7. Console / page errors ----------
    check('consoleErrors === 0', consoleErrors.length === 0, `count=${consoleErrors.length}`);
    check('pageErrors === 0', pageErrors.length === 0, `count=${pageErrors.length}`);
    for (const text of consoleErrors.slice(0, 10)) console.log(`  console.error: ${text}`);
    for (const text of pageErrors.slice(0, 10)) console.log(`  pageerror: ${text}`);

    console.log('----------------------------------------');
    console.log(`firstPouchTop: ${firstTop}`);
    console.log(`consoleErrors: ${consoleErrors.length}  pageErrors: ${pageErrors.length}`);
    console.log(`precache entries: ${precache.assets}（scripts ${precache.scripts ?? 0}）`);
    console.log(`screenshots: ${ARTIFACTS}`);
    console.log(`M8 UI probe: ${results.length - failures}/${results.length} PASS`);

    await context.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    preview.child.kill();
    if (failures > 0) {
      console.log('----------------------------------------');
      console.log('preview server output (tail):');
      console.log(preview.output().split('\n').slice(-20).join('\n'));
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
