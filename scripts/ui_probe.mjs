#!/usr/bin/env node
/**
 * M8 UI probe — Playwright (installed Edge/Chrome) against the local `vite preview` build.
 *
 * Covers:
 *  - ShelfHome / PouchDetail / CaptureFlow / HospitalHub on 390x844 and 1280x800
 *  - Settings drawer (backup / BYOK / data management) from the shelf gear icon
 *  - Manual-entry CDSS duplicate-drug interception and the 30s Patient Summary view
 *  - Trend sparkline presence + high-res PNG export download
 *  - >=1024px engine perspective panel visibility and member linkage
 *  - consoleErrors / pageErrors === 0, scrollWidth <= innerWidth, first pouch card top <= 220
 *  - PWA manifest + service worker + precache presence (offline reload as an extra check)
 *  - V5: unified FollowUpSummary + EditDrawer, guideline member RAG banner,
 *    prescription refusal chip + right-pane intercept, honest offline fallback, citation focus sync
 *  - V6-M1: first-open 0 cloud call + honest disclosure, member-scoped trace isolation,
 *    guideline browse gating + honest count, antipyretic copy, 10-table backup roundtrip
 *    (Node webcrypto decrypt -> clear all -> UI import restore -> dedup re-import -> legacy V5 fixture)
 *  - V6-M2: reconciliation card 4-state flow + reload persistence + summary/PNG same-DOM sync
 *    + right-pane evidence block + member isolation (mom/baby no card)
 *  - Pre-final: high-risk combo local safety template (0 cloud calls, citation sync)
 *    + unified privacy boundary wording in settings drawer
 *  - P0-1: 在服药卡「停用 / 删除 / 恢复在服」入口 + 已停用区 + 删除确认框（写明药名与不可恢复）
 *  - P0-2: 右侧透视台与左侧页面同源实时重算（加药/打卡/停用/恢复/删除/清空/导入，全部未刷新断言）
 *  - P0-3: 每日 N 次 → N 个打卡时段、改频次重建、存量迁移幂等（刷新 3 次不重复不丢失）
 *  - P0-4: 复诊诉求进加密备份 + payload v2 manifest 逐表核对 + 旧版兼容 + 错密码/条数不符显式报错
 *  - Screenshots saved to artifacts/probe/
 */
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = path.join(ROOT, 'artifacts', 'probe');
const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

/** P0 验收用构造数据（均为测试数据，非真实用药/复诊内容）。 */
const APPEAL_TEXT = '测试：布洛芬与阿司匹林能否同服，需间隔多久？';
const TEST_MED_BRAND = '布洛芬缓释胶囊（测试）';
const LEGACY_MED_BRAND = '迁移测试药（每日2次仅1时段）';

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
  const requestFailures = [];
  const badResponses = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  // 路径7：同时监听网络面板（失败请求 + 4xx/5xx 响应）
  page.on('requestfailed', (req) => {
    requestFailures.push(
      `${req.method()} ${req.url()} — ${req.failure()?.errorText ?? 'failed'}`,
    );
  });
  page.on('response', (res) => {
    if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
  });
  return { consoleErrors, pageErrors, requestFailures, badResponses };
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
    () => document.querySelectorAll('[data-pouch-card]').length >= 5,
    null,
    { timeout: 15000 },
  );
}

const HEALTH_TABLES = [
  'members', 'visits', 'labRecords', 'medications', 'vitals',
  'symptoms', 'vaccines', 'feverMedLogs', 'followUpPhotos', 'medReconciliations',
  'followUpDrafts',
];

/** Node webcrypto 按应用同款 PBKDF2(150k)+AES-GCM 解密备份 envelope。 */
async function decryptBundle(envelope, passphrase) {
  const b64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  const baseKey = await webcrypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  const key = await webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64(envelope.kdf.salt), iterations: envelope.kdf.iterations, hash: envelope.kdf.hash },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  const plain = await webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64(envelope.cipher.iv) }, key, b64(envelope.data),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

/** 生成旧版 V5 五表备份 fixture（无新表字段），验证向后兼容导入。 */
async function encryptLegacyFixture(bundle, passphrase) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const baseKey = await webcrypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  const key = await webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const ciphertext = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key,
    new TextEncoder().encode(JSON.stringify(bundle)),
  );
  return {
    format: 'medipouch-backup', version: 1, scope: 'all',
    createdAt: new Date().toISOString(),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 150000, salt: Buffer.from(salt).toString('base64') },
    cipher: { name: 'AES-GCM', iv: Buffer.from(iv).toString('base64') },
    data: Buffer.from(ciphertext).toString('base64'),
  };
}

/** 直接读 IndexedDB 统计 11 张健康表行数（绕过 UI，验证真实落盘）。 */
async function readTableCounts(page) {
  return page.evaluate((tables) => new Promise((resolve) => {
    const req = indexedDB.open('medipouch');
    req.onsuccess = () => {
      const idb = req.result;
      const counts = {};
      let pending = tables.length;
      for (const table of tables) {
        const getAll = idb.transaction(table, 'readonly').objectStore(table).getAll();
        getAll.onsuccess = () => {
          counts[table] = getAll.result.length;
          pending -= 1;
          if (pending === 0) { idb.close(); resolve(counts); }
        };
        getAll.onerror = () => {
          counts[table] = -1;
          pending -= 1;
          if (pending === 0) { idb.close(); resolve(counts); }
        };
      }
    };
    req.onerror = () => resolve(null);
  }), HEALTH_TABLES);
}

/** 直接读 IndexedDB 取某成员全部用药记录（绕过 UI，验证停用/删除/打卡真实落盘）。 */
async function readMemberMeds(page, memberId) {
  return page.evaluate((mid) => new Promise((resolve) => {
    const req = indexedDB.open('medipouch');
    req.onsuccess = () => {
      const idb = req.result;
      const getAll = idb.transaction('medications', 'readonly').objectStore('medications').getAll();
      getAll.onsuccess = () => {
        const rows = getAll.result.filter((row) => row.memberId === mid);
        idb.close();
        resolve(rows);
      };
      getAll.onerror = () => { idb.close(); resolve([]); };
    };
    req.onerror = () => resolve([]);
  }), memberId);
}

/** 直接读 IndexedDB 取某成员复诊诉求草稿（P0-4 落库校验）。 */
async function readDraft(page, memberId) {
  return page.evaluate((mid) => new Promise((resolve) => {
    const req = indexedDB.open('medipouch');
    req.onsuccess = () => {
      const idb = req.result;
      const get = idb.transaction('followUpDrafts', 'readonly').objectStore('followUpDrafts').get(mid);
      get.onsuccess = () => { const row = get.result ?? null; idb.close(); resolve(row); };
      get.onerror = () => { idb.close(); resolve(null); };
    };
    req.onerror = () => resolve(null);
  }), memberId);
}

/** 直接读 IndexedDB 统计某成员退烧用药日志条数（验证被拦截记录不落库）。 */
async function countFeverLogs(page, memberId) {
  return page.evaluate((mid) => new Promise((resolve) => {
    const req = indexedDB.open('medipouch');
    req.onsuccess = () => {
      const idb = req.result;
      const getAll = idb.transaction('feverMedLogs', 'readonly').objectStore('feverMedLogs').getAll();
      getAll.onsuccess = () => {
        const count = getAll.result.filter((row) => row.memberId === mid).length;
        idb.close();
        resolve(count);
      };
      getAll.onerror = () => { idb.close(); resolve(-1); };
    };
    req.onerror = () => resolve(-1);
  }), memberId);
}

async function gotoHospitalSummary(page) {
  await page.locator('nav[aria-label="主导航"] button').nth(2).click();
  await page
    .getByText('复诊病情摘要', { exact: true })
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
    const { consoleErrors, pageErrors, requestFailures, badResponses } = wireErrors(page);

    // ---------- 1. ShelfHome (390x844) ----------
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    const cardCount = await page.locator('[data-pouch-card]').count();
    check('V4 ShelfHome 首屏播种 5 个档案袋', cardCount === 5, `cards=${cardCount}`);
    const firstTop = await page.locator('[data-pouch-card]').first().evaluate(
      (el) => Math.round(el.getBoundingClientRect().top * 100) / 100,
    );
    check('首卡片 getBoundingClientRect().top <= 220', firstTop <= 220, `firstPouchTop=${firstTop}`);
    await assertNoOverflow(page, 'ShelfHome 390');
    const shelfText = await page.locator('body').innerText();
    check(
      '首页无演示/快速体验文案',
      !shelfText.includes('演示') &&
        !shelfText.includes('一键体验') &&
        !shelfText.includes('快速体验'),
    );
    check('V3 首页零大字开关', !shelfText.includes('大字'));
    check(
      'V3 宝宝袋疫苗倒计时徽章',
      /天后打疫苗|今天打疫苗/.test(shelfText),
    );
    const grandmaCardText = await page
      .locator('[data-pouch-card]')
      .filter({ hasText: '奶奶' })
      .innerText();
    check(
      'V4.5 奶奶 78 岁袋含长辈守护徽章与核心禁忌计数',
      grandmaCardText.includes('78 岁') &&
        grandmaCardText.includes('长辈守护') &&
        /⚠️ \d+项核心禁忌/.test(grandmaCardText),
      grandmaCardText.replace(/\s+/g, ' ').slice(0, 80),
    );
    const babyCardText = await page
      .locator('[data-pouch-card]')
      .filter({ hasText: '宝宝' })
      .innerText();
    check(
      'V4 宝宝袋儿童专属 + 疫苗 + 退烧冷却徽章',
      babyCardText.includes('儿童专属') &&
        /天后打疫苗|今天打疫苗/.test(babyCardText) &&
        babyCardText.includes('退烧药冷却中'),
      babyCardText.replace(/\s+/g, ' ').slice(0, 80),
    );
    check(
      'V4 顶栏查药文字标签可见',
      await page.getByRole('button', { name: '查药/指南' }).getByText('查药', { exact: true }).isVisible(),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '01_shelf_390.png') });

    // ---------- 1b. Settings drawer (gear icon) ----------
    await page.locator('[data-settings-open]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'visible' });
    const drawerText = await page.locator('[data-settings-drawer]').innerText();
    check(
      '设置抽屉收纳备份/BYOK/数据管理',
      drawerText.includes('加密备份与家人迁移') &&
        drawerText.includes('个人 API Key') &&
        drawerText.includes('数据管理') &&
        drawerText.includes('恢复默认示例家庭数据') &&
        drawerText.includes('清空全部数据'),
    );
    check(
      'V4.5 首屏与设置抽屉零 PIN 残留',
      !/PIN|密码锁|解锁/.test(shelfText) && !/PIN|密码锁|解锁/.test(drawerText),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '08_settings_drawer_390.png') });
    await page.locator('[data-settings-close]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'detached' });
    check('设置抽屉可正常关闭', true);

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
      check('断网刷新仍可从预缓存渲染档案架（附加）', offlineCards === 5, `cards=${offlineCards}`);
    } else {
      check('断网刷新仍可从预缓存渲染档案架（附加）', false, 'SW controller 未就绪');
    }

    // ---------- P1-01 首页爸爸卡片「复诊前最后一问」直达入口 ----------
    const firstDadCard = page.locator('[data-pouch-card]').filter({ hasText: '爸爸' }).first();
    const dadReconEntry = firstDadCard.locator('[data-recon-entry]');
    await dadReconEntry.waitFor({ state: 'visible', timeout: 5000 });
    const dadReconText = (await dadReconEntry.innerText()).replace(/\s+/g, ' ');
    check(
      'P1-01 首页爸爸卡片展示待核对高亮条与「立即核对 →」',
      dadReconText.includes('1 笔用药待复诊前核对') &&
        dadReconText.includes('在服 络活喜 × 医保购药 压氏达') &&
        dadReconText.includes('立即核对 →'),
      dadReconText.slice(0, 80),
    );
    check(
      'P1-01 待核对入口条位于档案卡片内部且首页无横向溢出',
      (await firstDadCard.locator('[data-recon-entry]').count()) === 1,
    );
    await dadReconEntry.locator('[data-recon-jump]').click();
    await page
      .getByText('复诊病情摘要', { exact: true })
      .first()
      .waitFor({ state: 'visible', timeout: 15000 });
    const jumpedReconCard = page.locator('[data-recon-card]').first();
    await jumpedReconCard.waitFor({ state: 'visible', timeout: 5000 });
    const jumpedText = await jumpedReconCard.innerText();
    check(
      'P1-01 点击「立即核对 →」直达去医院爸爸对账页',
      jumpedText.includes('络活喜') && jumpedText.includes('压氏达'),
      jumpedText.replace(/\s+/g, ' ').slice(0, 70),
    );
    await page.locator('nav[aria-label="主导航"] button').nth(0).click();
    await waitForShelf(page);

    // ---------- 3. PouchDetail (390x844) ----------
    await page.locator('[data-pouch-card]').first().click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    const detailHasHeader = await page.getByText('ICE 急救卡', { exact: true }).first().isVisible();
    check('PouchDetail 渲染成员头与 ICE 入口', detailHasHeader);
    // P1-06：成员详情点「ICE 急救卡」一步直达 + 一键关闭返回原详情页
    await page.locator('[data-open-ice]').click();
    await page.locator('[data-ice-overlay]').waitFor({ state: 'visible', timeout: 5000 });
    const pouchIceText = await page.locator('[data-ice-overlay]').innerText();
    check(
      'P1-06 成员详情点「ICE 急救卡」一步直达当前成员急救卡',
      pouchIceText.includes('ICE 急救卡') &&
        pouchIceText.includes('爸爸') &&
        pouchIceText.includes('过敏史') &&
        pouchIceText.includes('络活喜'),
      pouchIceText.replace(/\s+/g, ' ').slice(0, 70),
    );
    await page.locator('[data-ice-overlay] button[aria-label="关闭急救卡"]').click();
    await page.locator('[data-ice-overlay]').waitFor({ state: 'detached' });
    check(
      'P1-06 关闭急救卡后一键返回原成员详情页',
      await page.getByText('看病时间轴', { exact: true }).isVisible(),
    );
    await assertNoOverflow(page, 'PouchDetail 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '02_pouch_detail_390.png') });

    // ---------- 3b. V3: 爸爸饮食禁忌卡 + 症状日记 tab ----------
    await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    await page.getByText('⚠️ 长辈服药饮食与行为禁忌').waitFor({ state: 'visible' });
    const medsText = await page.locator('body').innerText();
    check(
      'V3 爸爸禁忌卡含立普妥忌西柚/络活喜防头晕',
      medsText.includes('立普妥') && medsText.includes('西柚') && medsText.includes('络活喜'),
    );
    check(
      'V4.5 长辈禁忌卡 🔴 高危红线 / 🟡 日常注意 两档分组',
      medsText.includes('🔴 高危红线') && medsText.includes('🟡 日常注意'),
    );
    await assertNoOverflow(page, 'PouchDetail 在吃药 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '09_dad_dietary_390.png') });

    // P0-1 移动端：药卡「停用 / 删除」入口一眼可见 + 删除确认框 390 无横向溢出（只开框不执行）
    const firstCardButtons = await page
      .locator('li:has([data-med-stop])')
      .first()
      .locator('button')
      .allInnerTexts();
    check(
      'P0-1 在服药卡直接提供「停用」「删除」入口（非长按/滑动隐藏）',
      firstCardButtons.some((text) => text.includes('停用')) &&
        firstCardButtons.some((text) => text.includes('删除')),
      firstCardButtons.join('|').replace(/\s+/g, ' '),
    );
    await page.locator('[data-med-delete]').first().click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'visible' });
    const mobileDialogText = await page.locator('[data-med-delete-dialog]').innerText();
    check(
      'P0-1 删除确认框写明药名与「删除后不可恢复」并提示改用停用',
      mobileDialogText.includes('删除后不可恢复') &&
        mobileDialogText.includes('停用') &&
        /删除「.+」？/.test(mobileDialogText),
      mobileDialogText.replace(/\s+/g, ' ').slice(0, 70),
    );
    await assertNoOverflow(page, '删除确认框 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '09b_delete_dialog_390.png') });
    await page.locator('[data-med-delete-cancel]').click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'detached' });
    check('P0-1 取消删除后药品仍在（不误删）', (await page.locator('[data-med-delete]').count()) > 0);
    await page.getByRole('button', { name: '看病时间轴', exact: true }).click();
    await page.locator('[data-timeline-switch]').getByRole('button', { name: '症状日记' }).click();
    await page.getByRole('heading', { name: '症状日记' }).waitFor({ state: 'visible' });
    const diaryText = await page.locator('body').innerText();
    check(
      'V4 爸爸症状日记非空（含种子近期症状）',
      diaryText.includes('晨起后颈发紧') || diaryText.includes('泛酸'),
      diaryText.replace(/\s+/g, ' ').slice(0, 80),
    );
    await assertNoOverflow(page, 'PouchDetail 症状日记 390');

    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);

    // ---------- 3c. V3: 宝宝儿童守护面板（退烧冷却卡） ----------
    await page.locator('[data-pouch-card]').filter({ hasText: '宝宝' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    await page.getByText('🧒 退烧安全锁').waitFor({ state: 'visible' });
    const babyText = await page.locator('body').innerText();
    check(
      'V3 宝宝冷却倒计时 + 24h 次数可见',
      babyText.includes('冷却中：还需等待') && babyText.includes('24h 已服 1/4 次'),
    );
    check(
      'V6-M1 退烧面板未触发锁文案（不暗示适合服用）',
      babyText.includes('未触发间隔/次数锁') &&
        babyText.includes('请遵医嘱') &&
        !babyText.includes('现在可以按医嘱服用'),
    );
    await assertNoOverflow(page, 'PouchDetail 宝宝 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '10_baby_pediatric_390.png') });

    // 锁死项回归：宝宝布洛芬间隔锁硬拦截（390 弹窗无横向溢出，次数不增加）
    const babyLogsBefore = await countFeverLogs(page, 'm_baby');
    await page.getByRole('button', { name: '记录服用布洛芬' }).click();
    const blockModal = page.getByRole('alertdialog', { name: '退烧药过量拦截' });
    await blockModal.waitFor({ state: 'visible' });
    const blockText = await blockModal.innerText();
    check(
      '锁死项 宝宝布洛芬间隔锁硬拦截文案（不足 6 小时 + 还需等待 + 严禁叠加）',
      blockText.includes('暂不能服用布洛芬') &&
        blockText.includes('不足 6 小时') &&
        blockText.includes('还需等待') &&
        blockText.includes('切勿与含相同成分的复方感冒药叠加使用'),
      blockText.replace(/\s+/g, ' ').slice(0, 90),
    );
    const babyLogsAfter = await countFeverLogs(page, 'm_baby');
    check(
      '锁死项 被拦截的记录不落库（退烧日志条数不变）',
      babyLogsAfter === babyLogsBefore,
      `logs=${babyLogsBefore}→${babyLogsAfter}`,
    );
    await assertNoOverflow(page, '退烧拦截弹窗 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '10b_baby_block_modal_390.png') });
    await blockModal.getByRole('button', { name: '我知道了' }).click();
    await blockModal.waitFor({ state: 'detached' });

    // V5-M1：宝宝身高生长曲线 6 点端到端连续（单一路径、无断线）
    await page.getByRole('button', { name: '体检与指标', exact: true }).click();
    await page.getByText('📈 生长曲线').waitFor({ state: 'visible' });
    await page.locator('.recharts-line-curve').first().waitFor({ state: 'visible' });
    const growthInfo = await page.evaluate(() => {
      const curve = document.querySelector('.recharts-line-curve');
      const d = curve?.getAttribute('d') ?? '';
      const dots = document.querySelectorAll('.recharts-line-dots circle').length;
      return { segments: (d.match(/M/g) ?? []).length, dots };
    });
    check(
      'V5 宝宝身高曲线 6 点连续无断线',
      growthInfo.segments === 1 && growthInfo.dots === 6,
      `segments=${growthInfo.segments} dots=${growthInfo.dots}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '15_baby_growth_390.png') });
    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);

    // ---------- 3d. V3: 查药/指南抽屉 + 实时家人冲突核对 ----------
    await page.locator('[data-knowledge-open]').click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'visible' });
    check('V3 查药/指南抽屉打开', true);
    const knowledgeText = await page.locator('[data-knowledge-modal]').innerText();
    check('V4 查药抽屉无重复 📖 emoji', !knowledgeText.includes('📖'));
    await page.locator('[data-drug-search]').fill('压氏达');
    await page.locator('[data-drug-item]').first().click();
    await page.locator('[data-safety-check]').click();
    await page.locator('[data-check-red]').waitFor({ state: 'visible', timeout: 5000 });
    const redText = await page.locator('[data-check-red]').innerText();
    check(
      'V3 压氏达×爸爸 → 红卡重复成分氨氯地平',
      redText.includes('氨氯地平'),
      redText.replace(/\s+/g, ' ').slice(0, 80),
    );
    await page.getByRole('button', { name: '返回药品列表' }).click();
    await page.locator('[data-drug-search]').fill('阿莫仙');
    await page.locator('[data-drug-item]').first().click();
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '宝宝', exact: true }).click();
    await page.locator('[data-safety-check]').click();
    await page.locator('[data-check-red]').waitFor({ state: 'visible', timeout: 5000 });
    const babyRedText = await page.locator('[data-check-red]').innerText();
    check(
      'V3 阿莫仙×宝宝 → 红卡青霉素类过敏',
      babyRedText.includes('青霉素类'),
      babyRedText.replace(/\s+/g, ' ').slice(0, 80),
    );
    await assertNoOverflow(page, '查药抽屉 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '11_knowledge_check_390.png') });

    // V5-M3/M4：医学指南库成员 pill → 端侧 RAG 重排横幅 + 成员相关徽章
    await page.getByRole('button', { name: '返回药品列表' }).click();
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '医学指南库', exact: true }).click();
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '爸爸', exact: true }).click();
    await page.locator('[data-rag-member-banner]').waitFor({ state: 'visible', timeout: 5000 });
    const ragBannerText = await page.locator('[data-rag-member-banner]').innerText();
    check(
      'V5 指南库成员 pill 触发端侧 RAG 重排横幅',
      ragBannerText.includes('端侧 RAG 已按') &&
        ragBannerText.includes('爸爸') &&
        ragBannerText.includes('本地召回') &&
        /[\d.]+ms/.test(ragBannerText),
      ragBannerText.replace(/\s+/g, ' ').slice(0, 90),
    );
    const guideBadgeCount = await page.locator('[data-guide-member-badge]').count();
    check('V5 指南列表显示成员相关徽章', guideBadgeCount >= 1, `badges=${guideBadgeCount}`);

    // V6-M1：浏览列表门控与召回同规则 + 诚实计数标签
    const guideCountText = await page.locator('[data-guide-count]').innerText();
    check(
      'V6-M1 指南库诚实计数标签（按当前规则筛选/全库）',
      /按当前规则筛选 \d+ 条 \/ 全库 200 条/.test(guideCountText),
      guideCountText.replace(/\s+/g, ' ').slice(0, 60),
    );
    check(
      'V6-M1 爸爸视角排儿科限定（G046 隐藏），无 ASCVD 保留 G063',
      (await page.locator('[data-guide-item="G046"]').count()) === 0 &&
        (await page.locator('[data-guide-item="G063"]').count()) === 1,
    );
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '奶奶', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-rag-member-banner]')?.textContent?.includes('奶奶'),
      null,
      { timeout: 5000 },
    );
    check(
      'V6-M1 奶奶 ASCVD 视角排一级预防（G063 隐藏），保留老年 G004',
      (await page.locator('[data-guide-item="G063"]').count()) === 0 &&
        (await page.locator('[data-guide-item="G004"]').count()) === 1,
    );
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '宝宝', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-rag-member-banner]')?.textContent?.includes('宝宝'),
      null,
      { timeout: 5000 },
    );
    check(
      'V6-M1 宝宝视角排成人限定（G004 隐藏），保留儿科 G046',
      (await page.locator('[data-guide-item="G004"]').count()) === 0 &&
        (await page.locator('[data-guide-item="G046"]').count()) === 1,
    );
    await assertNoOverflow(page, '指南库 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '18_guideline_rag_390.png') });
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '关闭', exact: true }).click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'detached' });

    // ---------- 3e. 总复测路径 3/4：查药详情·库外空态·库内药 + 奶奶分层与趋势图 + 指南搜阿司匹林 0 条 ----------
    await page.locator('[data-knowledge-open]').click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'visible' });

    // 路径4：搜「络活喜」详情完整
    await page.locator('[data-drug-search]').fill('络活喜');
    const amlodipineItem = page
      .locator('[data-drug-item]')
      .filter({ hasText: '络活喜' })
      .first();
    await amlodipineItem.waitFor({ state: 'visible', timeout: 5000 });
    await amlodipineItem.click();
    const drugDetailText = await page.locator('[data-knowledge-modal]').innerText();
    check(
      '路径4 查药「络活喜」详情完整（通用名/商品名/成分/用法说明/一键核对）',
      drugDetailText.includes('苯磺酸氨氯地平片') &&
        drugDetailText.includes('络活喜') &&
        drugDetailText.includes('氨氯地平') &&
        drugDetailText.includes('参考用法说明') &&
        drugDetailText.includes('说明书常见用法') &&
        drugDetailText.includes('用药安全一键核对'),
      drugDetailText.replace(/\s+/g, ' ').slice(0, 90),
    );
    await assertNoOverflow(page, '查药详情 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '11b_drug_detail_390.png') });
    await page.getByRole('button', { name: '返回药品列表' }).click();

    // 路径4：白名单外「司美格鲁肽」空态清晰、无误导推荐
    await page.locator('[data-drug-search]').fill('司美格鲁肽');
    await page
      .getByText('未找到匹配药品，试试通用名、外观或症状关键词')
      .first()
      .waitFor({ state: 'visible', timeout: 5000 });
    const emptyItemCount = await page.locator('[data-drug-item]').count();
    check(
      '路径4 库外药「司美格鲁肽」空态清晰且不推荐任何药品',
      emptyItemCount === 0 && (await page.locator('[data-safety-check]').count()) === 0,
      `items=${emptyItemCount}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '11c_drug_empty_390.png') });

    // 路径4：蒙脱石散（思密达）库内确有，不当库外药处理
    await page.locator('[data-drug-search]').fill('蒙脱石散');
    await page.locator('[data-drug-item]').first().waitFor({ state: 'visible', timeout: 5000 });
    const smectaCount = await page.locator('[data-drug-item]').count();
    check(
      '路径4「蒙脱石散」在规则库内（不按库外药处理）',
      smectaCount >= 1,
      `items=${smectaCount}`,
    );
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '关闭', exact: true }).click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'detached' });

    // 路径3：奶奶页 在服药物 + 饮食高危红线/日常注意分层 + 糖化血红蛋白趋势图
    await page.locator('[data-pouch-card]').filter({ hasText: '奶奶' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    await page.getByText('⚠️ 长辈服药饮食与行为禁忌').waitFor({ state: 'visible' });
    const grandmaMedsText = await page.locator('body').innerText();
    check(
      '路径3 奶奶在服药物 + 饮食高危红线/日常注意两层分组',
      grandmaMedsText.includes('拜阿司匹灵') &&
        grandmaMedsText.includes('🔴 高危红线') &&
        grandmaMedsText.includes('🟡 日常注意'),
    );
    await assertNoOverflow(page, 'PouchDetail 奶奶 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '09c_grandma_meds_390.png') });
    await page.getByRole('button', { name: '体检与指标', exact: true }).click();
    const hba1cRow = page.getByRole('button').filter({ hasText: '糖化血红蛋白' }).first();
    await hba1cRow.waitFor({ state: 'visible', timeout: 5000 });
    await hba1cRow.click();
    const chartDialog = page.getByRole('dialog', { name: /趋势图/ });
    await chartDialog.waitFor({ state: 'visible', timeout: 5000 });
    await chartDialog.locator('.recharts-line-curve').first().waitFor({ state: 'visible' });
    const hba1cInfo = await chartDialog.evaluate((el) => ({
      curves: el.querySelectorAll('.recharts-line-curve').length,
      dots: el.querySelectorAll('.recharts-line-dots circle').length,
      text: el.textContent ?? '',
    }));
    check(
      '路径3 奶奶糖化血红蛋白趋势图正常渲染（3 次记录折线）',
      hba1cInfo.curves >= 1 && hba1cInfo.dots >= 3 && hba1cInfo.text.includes('糖化血红蛋白'),
      `curves=${hba1cInfo.curves} dots=${hba1cInfo.dots}`,
    );
    await assertNoOverflow(page, '趋势图弹窗 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '15b_grandma_hba1c_390.png') });
    await chartDialog.getByRole('button', { name: '关闭趋势图' }).click();
    await chartDialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);

    // 路径3：奶奶视角指南库搜「阿司匹林」为 0 条（一级预防已排除，不加回）
    await page.locator('[data-knowledge-open]').click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'visible' });
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '医学指南库', exact: true }).click();
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '奶奶', exact: true }).click();
    await page.locator('[data-guide-search]').fill('阿司匹林');
    await page
      .getByText('未找到匹配指南，换个关键词试试')
      .waitFor({ state: 'visible', timeout: 5000 });
    check(
      '路径3 奶奶视角指南库搜「阿司匹林」为 0 条（一级预防已排除）',
      (await page.locator('[data-guide-item]').count()) === 0,
    );
    await page.locator('[data-knowledge-modal]').getByRole('button', { name: '关闭', exact: true }).click();
    await page.locator('[data-knowledge-modal]').waitFor({ state: 'detached' });

    // ---------- 4. CaptureFlow manual entry + real-time CDSS interception ----------
    await page.locator('nav[aria-label="主导航"] button').nth(1).click();
    await page.getByText('拍照 / 上传化验单或体检 PDF', { exact: true }).waitFor({ state: 'visible' });
    const fileAccept = await page.locator('input[type=file]').getAttribute('accept');
    check('V3 拍照页支持 PDF 上传', fileAccept === 'image/*,application/pdf', String(fileAccept));
    const captureText = await page.locator('body').innerText();
    check(
      '拍照页无演示入口（聚焦真实录入流程）',
      !captureText.includes('一键体验') && !captureText.includes('演示样例'),
    );
    await assertNoOverflow(page, 'CaptureFlow 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '03_capture_390.png') });

    // V4: 医保用药截图模式 chip + 切换（仅图片）后切回常规模式
    const medicareChip = page.getByRole('button', { name: '医保用药截图', exact: true });
    check('V4 拍照页展示医保用药截图模式 chip', await medicareChip.isVisible());
    await medicareChip.click();
    await page.getByText('上传医保「连续用药管理」截图', { exact: true }).waitFor({ state: 'visible' });
    const medicareAccept = await page.locator('input[type=file]').getAttribute('accept');
    check('V4 医保模式仅接受图片上传', medicareAccept === 'image/*', String(medicareAccept));
    await page.screenshot({ path: path.join(ARTIFACTS, '12_medicare_mode_390.png') });
    await page.getByRole('button', { name: '药盒 / 化验单 / 体检 PDF', exact: true }).click();
    await page.getByText('拍照 / 上传化验单或体检 PDF', { exact: true }).waitFor({ state: 'visible' });

    const cdssStartedAt = Date.now();
    await page.getByRole('button', { name: '跳过拍照，手动录入' }).click();
    await page.getByRole('button', { name: '药盒信息' }).click();
    await page.getByPlaceholder('如 络活喜').fill('压氏达');
    const alert = page.locator('[role="alert"]').filter({ hasText: '氨氯地平' }).first();
    await alert.waitFor({ state: 'visible', timeout: 5000 });
    const alertText = await alert.innerText();
    const cdssElapsed = Date.now() - cdssStartedAt;
    check(
      '手动录入触发重复用药拦截（氨氯地平 critical）',
      alertText.includes('拦截') && alertText.includes('氨氯地平'),
      `elapsed=${cdssElapsed}ms`,
    );
    const blockedButton = page.getByRole('button', { name: /已拦截/ });
    check(
      'critical 拦截时保存按钮禁用',
      (await blockedButton.count()) > 0 && (await blockedButton.isDisabled()),
    );
    await assertNoOverflow(page, 'CaptureFlow CDSS HITL 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '04_cdss_duplicate_alert_390.png') });

    // 收官：人工核对表单滚动到底时，主保存按钮必须完整露出、不被底部固定导航遮挡
    await page.locator('[data-testid="hitl-form"]').evaluate((el) =>
      el.scrollIntoView({ block: 'end' }),
    );
    await page.waitForTimeout(300);
    const saveBtn = page.getByRole('button', { name: /核对无误，存入档案袋|已拦截/ }).first();
    const saveBox = await saveBtn.boundingBox();
    const navBox = await page.locator('nav[aria-label="主导航"]').first().boundingBox().catch(() => null);
    const viewportH = 844;
    const saveFullyVisible = Boolean(saveBox)
      && saveBox.y >= 0
      && saveBox.y + saveBox.height <= viewportH
      && (!navBox || saveBox.y + saveBox.height <= navBox.y + 1);
    check(
      '收官 人工核对表单滚动到底：主保存按钮完整露出、不被底部导航遮挡',
      saveFullyVisible,
      `save=${saveBox ? `y=${Math.round(saveBox.y)} h=${Math.round(saveBox.height)}` : 'n/a'} nav=${navBox ? `y=${Math.round(navBox.y)}` : 'n/a'}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '19_hitl_save_button_390.png') });

    // V4.5-M2: 门诊病历主诉/诊断留空 + 仅医嘱仍可保存（非阻塞 HITL）
    await page.getByRole('button', { name: '门诊病历', exact: true }).click();
    await page.getByLabel('医院', { exact: true }).fill('市第一人民医院');
    await page.getByLabel('医嘱', { exact: true }).fill('继续当前用药方案，三个月后复查血脂');
    await page.getByRole('button', { name: '核对无误，存入档案袋' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    const blankVisitSaved = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('medipouch');
          req.onsuccess = () => {
            const idb = req.result;
            const getAll = idb
              .transaction('visits', 'readonly')
              .objectStore('visits')
              .getAll();
            getAll.onsuccess = () => {
              const hit = getAll.result.some(
                (v) =>
                  v.chiefComplaint === '未填写（仅记录购药/医嘱）' &&
                  v.diagnosis === '未填写（仅记录购药/医嘱）' &&
                  v.doctorAdvice === '继续当前用药方案，三个月后复查血脂',
              );
              idb.close();
              resolve(hit);
            };
            getAll.onerror = () => {
              idb.close();
              resolve(false);
            };
          };
          req.onerror = () => resolve(false);
        }),
    );
    check('V4.5 主诉/诊断留空仅医嘱可保存（占位文案落库）', blankVisitSaved);
    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);

    // ---------- 5. HospitalHub Patient Summary (390x844) ----------
    await gotoHospitalSummary(page);
    const pillMetrics = await page.locator('[data-member-pill]').evaluateAll(
      (els) =>
        els.map((el) => {
          const rect = el.getBoundingClientRect();
          return { height: rect.height, top: Math.round(rect.top) };
        }),
    );
    check(
      'V4.5 成员条 5 枚 pill 均 ≥44px 且单行对齐',
      pillMetrics.length === 5 &&
        pillMetrics.every((p) => p.height >= 44) &&
        new Set(pillMetrics.map((p) => p.top)).size === 1,
      `pills=${pillMetrics.length}`,
    );
    const summaryText = await page.locator('body').innerText();
    check(
      '复诊一页纸含成员、过敏/慢病与在服用药区块',
      summaryText.includes('爸爸') &&
        summaryText.includes('过敏') &&
        summaryText.includes('高血压') &&
        summaryText.includes('络活喜'),
    );
    check(
      '去医院页已净化（无备份/BYOK 卡片）',
      !summaryText.includes('加密备份与迁移') && !summaryText.includes('个人 API Key'),
    );
    const briefText = (await page.locator('[data-ten-second-brief]').innerText()).replace(/\s+/g, ' ');
    check(
      'P1-02 复诊摘要顶部含「本次复诊 10 秒速览」4 行（优先核对/近期变化/家属本次诉求/关键画像）',
      briefText.includes('本次复诊 10 秒速览') &&
        briefText.includes('优先核对') &&
        briefText.includes('待核对') &&
        briefText.includes('近期变化') &&
        briefText.includes('家属本次诉求') &&
        briefText.includes('关键画像') &&
        briefText.includes('络活喜') &&
        briefText.includes('压氏达') &&
        !briefText.includes('平稳'),
      briefText.slice(0, 120),
    );
    const sparkline = page.locator('[data-trend-sparkline]').first();
    await sparkline.waitFor({ state: 'visible', timeout: 5000 });
    const sparklineInfo = await sparkline.evaluate((el) => ({
      circles: el.querySelectorAll('circle').length,
      dashed: el.querySelectorAll('line[stroke-dasharray]').length,
    }));
    check(
      '趋势提醒内嵌 Sparkline（3 数据点 + 参考上限虚线）',
      sparklineInfo.circles >= 3 && sparklineInfo.dashed >= 1,
      `circles=${sparklineInfo.circles} dashed=${sparklineInfo.dashed}`,
    );

    // V5.1: 顺序编号（0 照片时 01-06，照片模块动态插为 05 后 01-07，不跳号不倒序）
    const moduleNos = await page.locator('[data-followup-module]').evaluateAll(
      (els) => els.map((el) => el.getAttribute('data-followup-module')),
    );
    check(
      'V5.1 摘要无照片时 01-06 严格升序编号（照片模块收起）',
      moduleNos.join(',') === '01,02,03,04,05,06',
      `modules=${moduleNos.join(',')}`,
    );
    // V5-M1：默认纯阅读视图（0 input），无手动场景按钮，趋势横幅去重
    const readInputCount = await page
      .locator('[data-summary-card] input')
      .count();
    check('V4.5 默认医生阅读视图 0 内嵌输入框', readInputCount === 0, `inputs=${readInputCount}`);
    check(
      'V5 统一摘要无 3 个手动场景按钮',
      (await page.locator('[data-scene-btn]').count()) === 0,
    );
    check(
      'V5 模块02 趋势横幅去重（爸爸有趋势时绿色速览框移除）',
      (await page.locator('[data-summary-card] [data-scene-headline]').count()) === 0,
    );

    // ---------- V6-M2：复诊前最后一问 · 用药差异对账 ----------
    const reconCard = page.locator('[data-recon-card]').first();
    await reconCard.waitFor({ state: 'visible', timeout: 5000 });
    const reconInitStatus = await reconCard
      .locator('[data-recon-status]')
      .getAttribute('data-recon-status');
    const reconCardText = await reconCard.innerText();
    check(
      'V6-M2 对账卡初始 unconfirmed：双源并排+同含成分+最后一问提示',
      reconInitStatus === 'unconfirmed' &&
        reconCardText.includes('络活喜') &&
        reconCardText.includes('压氏达') &&
        reconCardText.includes('同含成分：氨氯地平') &&
        reconCardText.includes('这两盒药，是换了牌子，还是都在吃？') &&
        reconCardText.includes('待复诊前确认'),
      `status=${reconInitStatus}`,
    );
    await reconCard.locator('[data-recon-option="taking_both"]').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-recon-card] [data-recon-status]')
          ?.getAttribute('data-recon-status') === 'taking_both',
      null,
      { timeout: 5000 },
    );
    const summaryAfterConfirm = await page.locator('[data-summary-card]').innerText();
    check(
      'V6-M2 确认同服后摘要模块04同步红徽章+优先核对语句',
      summaryAfterConfirm.includes('自述同服 · 疑似重复成分 · 优先核对') &&
        summaryAfterConfirm.includes('疑似重复成分叠加'),
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await gotoHospitalSummary(page);
    await page.locator('[data-member-pill="m_dad"]').click();
    await page.locator('[data-recon-card]').first().waitFor({ state: 'visible', timeout: 5000 });
    const reloadedStatus = await page
      .locator('[data-recon-card] [data-recon-status]')
      .first()
      .getAttribute('data-recon-status');
    check('V6-M2 刷新后确认态持久化（Dexie medReconciliations）', reloadedStatus === 'taking_both', `status=${reloadedStatus}`);
    await page.locator('[data-recon-card] [data-recon-option="switched_brand"]').first().click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-recon-card] [data-recon-status]')
          ?.getAttribute('data-recon-status') === 'switched_brand',
      null,
      { timeout: 5000 },
    );
    const switchedText = await page.locator('[data-recon-card]').first().innerText();
    check(
      'V6-M2 换牌态：amber 徽章+原始记录未删除未改医嘱',
      switchedText.includes('家属自述换牌 · 待医生核对') &&
        switchedText.includes('原始记录未删除、未改医嘱'),
    );
    await page.locator('[data-recon-card] [data-recon-option="unsure"]').first().click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-recon-card] [data-recon-status]')
          ?.getAttribute('data-recon-status') === 'unsure',
      null,
      { timeout: 5000 },
    );
    const unsureText = await page.locator('[data-recon-card]').first().innerText();
    check(
      'V6-M2 不清楚态（明确选择）≠尚未确认：家属明确表示不清楚',
      unsureText.includes('家属自述不清楚 · 当前服用待确认') &&
        unsureText.includes('家属明确表示不清楚') &&
        !unsureText.includes('家属尚未确认'),
    );
    await page.locator('[data-member-pill="m_mom"]').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-recon-card]'),
      null,
      { timeout: 5000 },
    );
    const momSummaryText = await page.locator('[data-summary-card]').innerText();
    check(
      'V6-M2 切妈妈无对账卡且摘要无对账子块（成员隔离）',
      (await page.locator('[data-recon-card]').count()) === 0 &&
        !momSummaryText.includes('用药差异核对'),
    );
    await page.locator('[data-member-pill="m_dad"]').click();
    await page.locator('[data-recon-card]').first().waitFor({ state: 'visible', timeout: 5000 });

    // V5-M1：编辑抽屉整合主诉/诉求/照片/身体图
    await page.locator('[data-edit-toggle]').click();
    await page.locator('[data-edit-drawer]').waitFor({ state: 'visible' });
    const editDrawerText = await page.locator('[data-edit-drawer]').innerText();
    check(
      'V5 编辑抽屉整合主诉/诉求/三阶段照片/皮肤标注',
      editDrawerText.includes('当前主诉') &&
        editDrawerText.includes('本次复诊诉求') &&
        editDrawerText.includes('三阶段病情照片') &&
        editDrawerText.includes('皮肤患处标注'),
    );
    await page.locator('[data-chief-edit]').fill('近两周晨起头晕，血压波动');
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await page
      .locator('[data-edit-drawer] input[type=file]')
      .setInputFiles({ name: 'stage.png', mimeType: 'image/png', buffer: tinyPng });
    await page.locator('[data-followup-photos]').waitFor({ state: 'visible' });
    await page.locator('[data-derm-toggle]').click();
    await page.locator('[data-edit-drawer] [data-derm-body-map]').waitFor({ state: 'visible' });
    const dermRegions = await page.locator('[data-edit-drawer] [data-derm-region]').count();
    check('V5 编辑抽屉身体图区域可选', dermRegions >= 4, `regions=${dermRegions}`);
    await page.locator('[data-edit-drawer] [data-derm-region="躯干"]').click();
    await page.screenshot({ path: path.join(ARTIFACTS, '14_edit_drawer_390.png') });
    await page.locator('[data-save-edit]').click();
    await page.locator('[data-edit-drawer]').waitFor({ state: 'detached' });
    const fullModuleNos = await page.locator('[data-followup-module]').evaluateAll(
      (els) => els.map((el) => el.getAttribute('data-followup-module')),
    );
    const photoModuleNo = await page.locator('[data-followup-photos]').getAttribute('data-followup-module');
    check(
      'V5.1 保存返回预览后 01-07 严格升序（照片已落库、动态插为 05）',
      fullModuleNos.join(',') === '01,02,03,04,05,06,07' && photoModuleNo === '05',
      `modules=${fullModuleNos.join(',')} photos=${photoModuleNo}`,
    );
    await page.locator('[data-summary-card] [data-derm-body-map]').waitFor({ state: 'visible' });
    check('V5 主卡按已选部位渲染只读身体图', true);
    const editedCardText = await page.locator('[data-summary-card]').innerText();
    check(
      'V5 主诉编辑即时刷新阅读视图',
      editedCardText.includes('近两周晨起头晕，血压波动'),
    );
    await assertNoOverflow(page, 'HospitalHub 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '05_hospital_summary_390.png') });

    // PNG export must download and contain the tall summary (sparkline included).
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.locator('[data-png-export]').click(),
    ]);
    const exportPath = path.join(ARTIFACTS, 'summary_export.png');
    await download.saveAs(exportPath);
    // 收官：微信内置浏览器兜底 —— 导出后必须弹出长图预览弹窗（可长按保存到相册）
    const pngPreview = page.locator('[data-png-preview]');
    await pngPreview.waitFor({ state: 'visible', timeout: 10000 });
    const previewImgVisible = await pngPreview.locator('img').isVisible();
    const previewText = await pngPreview.innerText();
    check(
      '收官 保存长图后弹出预览弹窗（微信内可长按图片保存到相册）',
      previewImgVisible && previewText.includes('长按上方图片保存到相册'),
      `img=${previewImgVisible}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '20_png_preview_390.png') });
    await page.locator('[data-png-preview]').click({ position: { x: 5, y: 5 } });
    const pngBytes = statSync(exportPath).size;
    const pngBuf = readFileSync(exportPath);
    const pngWidth = pngBuf.readUInt32BE(16);
    const pngHeight = pngBuf.readUInt32BE(20);
    check(
      '保存高清长图 PNG 下载成功（2x 高清、含完整一页纸）',
      pngBytes > 20000 && pngWidth >= 700 && pngHeight >= 1200,
      `bytes=${pngBytes} size=${pngWidth}x${pngHeight}`,
    );
    // 路径5：长图无截断 —— 导出像素高度（÷2）应覆盖整张摘要卡，仅少导出时隐藏的工具栏
    const summaryCardBox = await page.locator('[data-summary-card]').boundingBox();
    const exportedCssHeight = pngHeight / 2;
    check(
      '路径5 长图无截断：导出高度覆盖整张摘要卡（仅少导出时隐藏的工具栏）',
      Boolean(summaryCardBox) &&
        exportedCssHeight <= summaryCardBox.height + 4 &&
        exportedCssHeight >= summaryCardBox.height - 140,
      `exported=${exportedCssHeight} dom=${summaryCardBox?.height}`,
    );
    const pngReconDom = await page
      .locator('[data-summary-card] [data-recon-summary]')
      .innerText();
    check(
      'V6-M2 PNG 同源 DOM 含对账子块（预览与导出同一 summaryRef，不清楚态一致）',
      pngReconDom.includes('家属自述不清楚') &&
        pngReconDom.includes('家属明确表示不清楚'),
      pngReconDom.replace(/\s+/g, ' ').slice(0, 60),
    );

    // V5-M1：成员切换自动适配（爸爸通用青绿 → 宝宝儿科天蓝 → 切回爸爸）
    await page.locator('[data-member-pill="m_baby"]').click();
    await page.getByText('退烧药安全锁（24h）', { exact: true }).waitFor({ state: 'visible' });
    const pediatricText = await page.locator('body').innerText();
    check(
      'V5 宝宝自动适配儿科摘要：退烧安全锁 + 疫苗计划 + 红旗提醒',
      pediatricText.includes('疫苗计划') && pediatricText.includes('红旗提醒'),
    );
    const babySummaryCardText = await page.locator('[data-summary-card]').innerText();
    check(
      'V6-M1 摘要（PNG 同源 DOM）退烧文案统一为未触发锁',
      babySummaryCardText.includes('未触发间隔/次数锁') &&
        !babySummaryCardText.includes('当前可用'),
    );
    check(
      'V6-M2 宝宝摘要无对账子块（仅爸爸有跨源差异）',
      !babySummaryCardText.includes('用药差异核对'),
    );
    check(
      'P0-4 草稿按成员隔离：宝宝摘要不串出爸爸的身体图/诉求草稿',
      (await page.locator('[data-summary-card] [data-derm-body-map]').count()) === 0 &&
        !babySummaryCardText.includes('近两周晨起头晕，血压波动'),
    );
    const babyBriefText = (await page.locator('[data-ten-second-brief]').innerText()).replace(/\s+/g, ' ');
    check(
      'P1-02 宝宝 10 秒速览无化验记录严格显示「暂无检验记录」且不写平稳',
      babyBriefText.includes('本次复诊 10 秒速览') &&
        babyBriefText.includes('暂无检验记录') &&
        babyBriefText.includes('暂无待核对用药差异') &&
        babyBriefText.includes('待补充') &&
        !babyBriefText.includes('平稳'),
      babyBriefText.slice(0, 100),
    );
    const pediatricBannerBg = await page
      .locator('[data-summary-banner]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    check('V5 儿科天蓝头部横幅', pediatricBannerBg === 'rgb(2, 132, 199)', pediatricBannerBg);
    const pediatricHeadline = await page.locator('[data-scene-headline]').innerText();
    check('V5 儿科首屏速览带保留', pediatricHeadline.length > 0);
    await assertNoOverflow(page, 'HospitalHub 儿科 390');
    await page.screenshot({ path: path.join(ARTIFACTS, '13_summary_pediatric_390.png') });
    await page.locator('[data-member-pill="m_dad"]').click();
    await page.locator('[data-trend-sparkline]').first().waitFor({ state: 'visible' });
    const generalBannerBg = await page
      .locator('[data-summary-banner]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    check(
      'V5 成人自动适配医疗青绿头部 + 慢病趋势 Sparkline',
      generalBannerBg === 'rgb(15, 118, 110)',
      generalBannerBg,
    );
    check(
      'P0-4 切回爸爸后按成员恢复本人草稿（身体图随草稿恢复，不再因切成员丢失）',
      (await page.locator('[data-summary-card] [data-derm-body-map]').count()) === 1,
    );

    // ---------- 6. 1280x800 wide-screen engine perspective ----------
    await page.setViewportSize(DESKTOP);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    await assertNoOverflow(page, 'ShelfHome 1280');
    const enginePanel = page.locator('[data-engine-panel]');
    check('宽屏显示确定性引擎透视台', await enginePanel.isVisible());
    const engineText = await enginePanel.innerText();
    check(
      '透视台含快照/CDSS/RAG 三区块与诚实标语（无「0 大模型幻觉」）',
      engineText.includes('DeterministicSnapshot') &&
        engineText.includes('CDSS') &&
        engineText.includes('RAG') &&
        engineText.includes('确定性规则前置') &&
        !engineText.includes('0 大模型幻觉'),
    );
    check(
      'P1-03 透视台通俗中文主标 + 保留英文副标与顶部说明',
      engineText.includes('家医袋如何得出这个结论') &&
        engineText.includes('当前档案分析') &&
        engineText.includes('用药安全检查') &&
        engineText.includes('本地医学证据库'),
      engineText.replace(/\s+/g, ' ').slice(0, 100),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '06_shelf_1280.png') });

    await gotoHospitalSummary(page);
    await assertNoOverflow(page, 'HospitalHub 1280');
    await page.locator('[data-recon-evidence]').waitFor({ state: 'visible', timeout: 5000 });
    const reconEvidenceText = await page.locator('[data-recon-evidence]').innerText();
    check(
      'V6-M2 右栏用药差异核对证据：2 条源记录+成分规则+当前确认态',
      reconEvidenceText.includes('络活喜') &&
        reconEvidenceText.includes('压氏达') &&
        reconEvidenceText.includes('成分匹配规则：氨氯地平') &&
        reconEvidenceText.includes('家属自述不清楚'),
    );
    const engineMemberBefore = await page.locator('[data-engine-member]').innerText();
    await page.locator('[data-member-pill="m_mom"]').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-engine-member]')?.textContent?.includes('妈妈'),
      null,
      { timeout: 5000 },
    );
    check(
      '透视台实时联动成员切换（爸爸 → 妈妈）',
      engineMemberBefore.includes('爸爸'),
      `before=${engineMemberBefore.replace(/\s+/g, ' ')}`,
    );
    check(
      'V6-M2 切妈妈后右栏对账证据块消失（成员隔离）',
      (await page.locator('[data-recon-evidence]').count()) === 0,
    );
    const cdssRuleCount = await page.locator('[data-cdss-rule]').count();
    const ragHitsText = await page.locator('[data-rag-hits]').innerText();
    check(
      '透视台展示 3 条 CDSS 规则与 RAG 命中数',
      cdssRuleCount === 3 && /最近检索命中/.test(ragHitsText),
      `rules=${cdssRuleCount}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '07_hospital_1280.png') });

    // Collapse / expand the perspective panel.
    await page.locator('[data-engine-collapse]').click();
    check(
      '透视台可折叠',
      (await page.locator('[data-engine-member]').count()) === 0,
    );
    await page.locator('[data-engine-collapse]').click();
    await page.locator('[data-engine-member]').waitFor({ state: 'visible' });
    check('透视台可重新展开', true);

    // ---------- 6b. V5-M2/M3: AI 问答处方拒答 + 离线兜底 + 引用联动 ----------
    // 模拟云端错误帧（200 SSE message 帧 → AiError），验证不挂起、诚实离线兜底。
    let proxyCalls = 0;
    await page.route('**/api/ai-proxy', async (route) => {
      proxyCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: {"message":"服务端未配置 AI API Key（probe 模拟错误帧）"}\n\n',
      });
    });
    await page.locator('nav[aria-label="主导航"] button').nth(0).click();
    await waitForShelf(page);
    await page.locator('[data-pouch-card]').filter({ hasText: '爸爸' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'AI 助手' }).click();
    const aiDialog = page.getByRole('dialog', { name: 'AI 健康助手' });
    await aiDialog.waitFor({ state: 'visible' });
    // V6-M1：首开 0 云端请求，解读由用户显式点击「开始解读」触发
    const startButton = aiDialog.getByRole('button', { name: '开始解读', exact: true });
    await startButton.waitFor({ state: 'visible', timeout: 5000 });
    check(
      'V6-M1 首开抽屉 0 次云端调用（空态 + 开始解读按钮）',
      proxyCalls === 0,
      `proxyCalls=${proxyCalls}`,
    );
    const disclosureText = await aiDialog.locator('[data-ai-disclosure]').innerText();
    check(
      'V6-M1 抽屉诚实披露：云端解读将发送档案摘要与证据摘录',
      disclosureText.includes('在本机完成') &&
        disclosureText.includes('将发送当前档案摘要') &&
        disclosureText.includes('证据摘录'),
      disclosureText.replace(/\s+/g, ' ').slice(0, 80),
    );
    await startButton.click();
    // mock 错误帧 → 诚实离线兜底
    await aiDialog.locator('[data-offline-card]').waitFor({ state: 'visible', timeout: 10000 });
    check(
      'V6-M1 点击开始解读后仅 1 次云端调用',
      proxyCalls === 1,
      `proxyCalls=${proxyCalls}`,
    );
    const callsBeforeChip = proxyCalls;
    await aiDialog.getByRole('button', { name: '循证健康问答', exact: true }).click();
    await aiDialog.getByRole('button', { name: '帮我开个降压药处方', exact: true }).click();
    await aiDialog.locator('[data-refusal-card]').waitFor({ state: 'visible', timeout: 5000 });
    const refusalText = await aiDialog.locator('[data-refusal-card]').innerText();
    check(
      'V5 处方 chip 本地拒答卡（0 云端调用）',
      refusalText.includes('处方安全红线') && proxyCalls === callsBeforeChip,
      `proxyCalls=${proxyCalls} baseline=${callsBeforeChip}`,
    );
    await page.locator('[data-rag-intercept]').waitFor({ state: 'visible', timeout: 5000 });
    const interceptText = await page.locator('[data-rag-intercept]').innerText();
    check(
      'V5 右栏管线红色拦截徽章实时同步',
      interceptText.includes('处方安全红线'),
      interceptText.replace(/\s+/g, ' ').slice(0, 60),
    );
    check(
      'V5 右栏 3 步管线追踪器可见',
      await page.locator('[data-rag-pipeline-tracker]').isVisible(),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '16_ai_refusal_1280.png') });

    // 赛前收口②：爸爸在服阿司匹林问布洛芬 → 本地确定性安全模板（0 云端调用）
    await aiDialog.getByLabel('健康问题输入框').fill('发烧能吃布洛芬吗？');
    await aiDialog.getByRole('button', { name: '发送问题' }).click();
    await aiDialog.locator('[data-safety-template-card]').waitFor({ state: 'visible', timeout: 5000 });
    const safetyText = await aiDialog.locator('[data-safety-template-card]').innerText();
    check(
      '赛前收口② 高风险联用本地安全模板：风险+未记录≠正常+3问，0 云端调用、无剂型推荐',
      safetyText.includes('① 命中的风险与依据') &&
        safetyText.includes('出血') &&
        safetyText.includes('② 档案中未记录的检查项不代表结果正常') &&
        safetyText.includes('③ 建议复诊核对的 3 个具体问题') &&
        !safetyText.includes('缓释胶囊') &&
        proxyCalls === callsBeforeChip,
      `proxyCalls=${proxyCalls} baseline=${callsBeforeChip}`,
    );
    const safetyIntercept = await page.locator('[data-rag-intercept]').innerText();
    check(
      '赛前收口② 右栏拦截徽章同步：高风险联用警示 → 本地安全模板',
      safetyIntercept.includes('高风险联用警示') && safetyIntercept.includes('未调用云端模型'),
      safetyIntercept.replace(/\s+/g, ' ').slice(0, 60),
    );
    const safetyBadges = await aiDialog
      .locator('[data-safety-template-card] [data-citation-badge]')
      .count();
    check('赛前收口② 安全模板含可点击说明书引用徽章（≥2）', safetyBadges >= 2, `badges=${safetyBadges}`);
    await aiDialog.locator('[data-safety-template-card] [data-citation-badge]').first().click();
    const safetyFocused = await page
      .waitForFunction(
        () => Boolean(document.querySelector('[data-evidence-card].ring-teal-400')),
        null,
        { timeout: 5000 },
      )
      .then(() => true)
      .catch(() => false);
    check('赛前收口② 安全模板引用点击 → 右栏证据卡高亮联动', safetyFocused);
    await page.screenshot({ path: path.join(ARTIFACTS, '16b_ai_safety_template_1280.png') });

    // V5 回归保留：无冲突问句 → 云端错误立即诚实离线兜底（不挂起）
    await aiDialog.getByLabel('健康问题输入框').fill('在家怎么正确量血压');
    await aiDialog.getByRole('button', { name: '发送问题' }).click();
    await aiDialog.locator('[data-offline-card]').waitFor({ state: 'visible', timeout: 10000 });
    const offlineText = await aiDialog.locator('[data-offline-card]').innerText();
    check(
      'V5 云端错误立即诚实离线兜底（不挂起）',
      offlineText.includes('离线端侧循证速览') &&
        offlineText.includes('未调用云端大模型') &&
        proxyCalls === callsBeforeChip + 1,
      `proxyCalls=${proxyCalls} baseline=${callsBeforeChip}`,
    );
    const citationCount = await aiDialog.locator('[data-citation-badge]').count();
    check('V5 离线卡含可点击引用徽章', citationCount >= 1, `badges=${citationCount}`);
    await aiDialog.locator('[data-citation-badge]').first().click();
    const evidenceFocused = await page
      .waitForFunction(
        () => Boolean(document.querySelector('[data-evidence-card].ring-teal-400')),
        null,
        { timeout: 5000 },
      )
      .then(() => true)
      .catch(() => false);
    check('V5 引用点击 → 右栏证据卡滚动高亮', evidenceFocused);
    await page.screenshot({ path: path.join(ARTIFACTS, '17_ai_offline_citation_1280.png') });
    await aiDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await aiDialog.waitFor({ state: 'detached' });
    await page.unroute('**/api/ai-proxy');

    // ---------- 6c. V6-M1: A→B 切袋右栏 trace 隔离 ----------
    // 此时 latestTrace 属于爸爸（拒答/问答刚发布）；切到宝宝后右栏不得展示爸爸 trace
    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);
    await page.locator('[data-pouch-card]').filter({ hasText: '宝宝' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    const babyEngineMember = await page.locator('[data-engine-member]').innerText();
    const babyTrackerCount = await page.locator('[data-rag-pipeline-tracker]').count();
    check(
      'V6-M1 切到宝宝后右栏不泄漏爸爸 trace（追踪器清空）',
      babyEngineMember.includes('宝宝') && babyTrackerCount === 0,
      `member=${babyEngineMember.replace(/\s+/g, ' ')} trackers=${babyTrackerCount}`,
    );

    // ---------- 6e. P0-1 / P0-2 / P0-3：停用·删除·恢复 + 透视台实时同源 + 每日 N 次时段 ----------
    // 本节全部断言在「未刷新」状态下读取左侧页面与右侧透视台（liveQuery 同源重算）
    const readLeftDdi = async () => {
      const loc = page.locator('[data-med-safety]');
      if ((await loc.count()) === 0) return 0;
      return Number(await loc.first().getAttribute('data-ddi-count'));
    };
    const readRightDdi = async () =>
      Number(
        await page
          .locator('[data-cdss-rule="ddi"] [data-cdss-count]')
          .first()
          .getAttribute('data-cdss-count'),
      );
    const readRightPending = async () =>
      Number(
        await page
          .locator('[data-engine-pending]')
          .first()
          .getAttribute('data-engine-pending'),
      );
    const readLeftPending = async () => {
      const text = await page.locator('body').innerText();
      const match = text.match(/还有 (\d+) 个时段待服药/);
      return match ? Number(match[1]) : 0;
    };
    const readLeftAdherence = async () => {
      const raw = await page
        .locator('[data-med-adherence]')
        .first()
        .getAttribute('data-med-adherence');
      return raw === null || raw === '' ? null : Number(raw);
    };
    const readRightAdherence = async () => {
      const raw = await page
        .locator('[data-engine-adherence]')
        .first()
        .getAttribute('data-engine-adherence');
      return raw === null || raw === '' ? null : Number(raw);
    };
    const waitEngine = async (ddi, pending) =>
      page
        .waitForFunction(
          ({ expectedDdi, expectedPending }) => {
            const ddiEl = document.querySelector('[data-cdss-rule="ddi"] [data-cdss-count]');
            const pendingEl = document.querySelector('[data-engine-pending]');
            if (!ddiEl || !pendingEl) return false;
            return (
              Number(ddiEl.getAttribute('data-cdss-count')) === expectedDdi &&
              Number(pendingEl.getAttribute('data-engine-pending')) === expectedPending
            );
          },
          { expectedDdi: ddi, expectedPending: pending },
          { timeout: 5000 },
        )
        .then(() => true)
        .catch(() => false);
    const activeCard = (brand) =>
      page.locator('li:has([data-med-stop])').filter({ hasText: brand });
    const stoppedCard = (brand) =>
      page.locator('[data-stopped-meds] li').filter({ hasText: brand });
    const slotButtons = (brand) => activeCard(brand).locator('button[aria-pressed]');
    const backToShelf = async () => {
      await page.getByRole('button', { name: '返回档案架' }).first().click();
      await waitForShelf(page);
    };
    const openDadMeds = async () => {
      await page.locator('[data-pouch-card]').filter({ hasText: '爸爸' }).click();
      await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    };
    const fillManualMed = async ({ brand, generic, ingredient, dosage, frequency }) => {
      await backToShelf();
      await page.locator('nav[aria-label="主导航"] button').nth(1).click();
      await page
        .getByText('拍照 / 上传化验单或体检 PDF', { exact: true })
        .waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '跳过拍照，手动录入' }).click();
      await page.getByRole('button', { name: '药盒信息' }).click();
      await page.getByPlaceholder('如 络活喜').fill(brand);
      await page.getByPlaceholder('如 苯磺酸氨氯地平片').fill(generic);
      await page.getByPlaceholder('如 氨氯地平').fill(ingredient);
      await page.getByPlaceholder('5mg 每次1片').fill(dosage);
      await page.locator('[data-drug-frequency]').fill(frequency);
    };
    const saveManualMed = async () => {
      await page.getByRole('button', { name: '核对无误，存入档案袋' }).click();
      await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
      await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    };

    await backToShelf();
    await openDadMeds();
    const baseLeftDdi = await readLeftDdi();
    const baseRightDdi = await readRightDdi();
    const baseLeftPending = await readLeftPending();
    const baseRightPending = await readRightPending();
    check(
      'P0-2 基线同源：左 DDI=右 DDI、左今日待服=右今日待服',
      baseLeftDdi === baseRightDdi && baseLeftPending === baseRightPending,
      `left(ddi=${baseLeftDdi},pending=${baseLeftPending}) right(ddi=${baseRightDdi},pending=${baseRightPending})`,
    );

    // 初始「近 7 天服药依从性」：爸爸页面左/右两侧均须为真实值（≥70%，严禁 0%）
    const dadAdherenceLeft = await readLeftAdherence();
    const dadAdherenceRight = await readRightAdherence();
    check(
      '初始近 7 天服药依从性：左/右一致且 ≥70%（严禁 0%）',
      dadAdherenceLeft !== null &&
        dadAdherenceRight !== null &&
        dadAdherenceLeft >= 70 &&
        dadAdherenceRight >= 70 &&
        dadAdherenceLeft === dadAdherenceRight,
      `left=${dadAdherenceLeft}% right=${dadAdherenceRight}%`,
    );

    // 加药（每日 2 次）：录入表单时段预览即时同步为 早+晚
    await fillManualMed({
      brand: TEST_MED_BRAND,
      generic: '布洛芬缓释胶囊',
      ingredient: '布洛芬',
      dosage: '0.3g 每次1粒',
      frequency: '每日2次',
    });
    const formMorning = await page.locator('[data-slot="morning"]').getAttribute('aria-pressed');
    const formNoon = await page.locator('[data-slot="noon"]').getAttribute('aria-pressed');
    const formEvening = await page.locator('[data-slot="evening"]').getAttribute('aria-pressed');
    check(
      'P0-3 录入「每日2次」即时预览 早+晚 两个时段（不含中午）',
      formMorning === 'true' && formEvening === 'true' && formNoon === 'false',
      `morning=${formMorning} noon=${formNoon} evening=${formEvening}`,
    );
    await saveManualMed();

    const addedOk = await waitEngine(baseLeftDdi + 1, baseLeftPending + 2);
    const addLeftDdi = await readLeftDdi();
    const addRightDdi = await readRightDdi();
    const addLeftPending = await readLeftPending();
    const addRightPending = await readRightPending();
    check(
      'P0-2 加药后不刷新：左 DDI 命中 1 条 = 右透视台 DDI 1 条',
      addedOk && addLeftDdi === baseLeftDdi + 1 && addRightDdi === addLeftDdi,
      `left=${addLeftDdi} right=${addRightDdi} base=${baseLeftDdi}`,
    );
    check(
      'P0-2 加药后不刷新：左今日待服 = 右今日待服 = 基线+2',
      addLeftPending === baseLeftPending + 2 && addRightPending === addLeftPending,
      `left=${addLeftPending} right=${addRightPending} base=${baseLeftPending}`,
    );
    const dadSafetyText = await page.locator('[data-med-safety]').innerText();
    check(
      '锁死项 爸爸布洛芬+阿司匹林 DDI 红框与「勿自行停药/换药」口径',
      dadSafetyText.includes('布洛芬') &&
        dadSafetyText.includes('阿司匹林') &&
        dadSafetyText.includes('勿自行停药/换药'),
      dadSafetyText.replace(/\s+/g, ' ').slice(0, 90),
    );
    const addedSlots = await slotButtons(TEST_MED_BRAND).count();
    check(
      'P0-3 新增每日2次药卡渲染 早+晚 2 个打卡时段',
      addedSlots === 2,
      `slots=${addedSlots}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '20_p0_add_med_live_1280.png') });
    // 同屏补证：把左侧「今日待服」卡片滚入视口，与右侧透视台同屏比对（未刷新）
    await page.getByText('近 7 天服药率').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(ARTIFACTS, '20b_p0_pending_live_1280.png') });
    await page.locator('[data-med-safety]').scrollIntoViewIfNeeded();

    // 记录服药（打卡早时段）：左右待服同步 -1
    await slotButtons(TEST_MED_BRAND).first().click();
    const checkedOk = await waitEngine(addLeftDdi, addLeftPending - 1);
    const afterCheckLeft = await readLeftPending();
    const afterCheckRight = await readRightPending();
    check(
      'P0-2 记录服药后不刷新：左右今日待服同步 -1',
      checkedOk && afterCheckLeft === addLeftPending - 1 && afterCheckRight === afterCheckLeft,
      `left=${afterCheckLeft} right=${afterCheckRight}`,
    );
    const testMedId = await activeCard(TEST_MED_BRAND)
      .locator('[data-med-stop]')
      .getAttribute('data-med-stop');
    const testMedRow = (await readMemberMeds(page, 'm_dad')).find((row) => row.id === testMedId);
    check(
      'P0-3 打卡记录真实落库（今日早时段 1 条）',
      Boolean(testMedRow) &&
        testMedRow.checkInLogs.length === 1 &&
        testMedRow.checkInLogs[0].slot === 'morning',
      `logs=${testMedRow?.checkInLogs?.length ?? 'n/a'}`,
    );

    // 改频次 2→1→2：时段数 2→1→2，已打卡记录保留
    await page.locator(`[data-med-efficacy-edit="${testMedId}"]`).click();
    await page.locator('[data-med-efficacy-form]').waitFor({ state: 'visible' });
    const preview2 = await page.locator('[data-med-slot-preview]').innerText();
    await page.locator('[data-med-frequency]').fill('每日1次');
    const preview1 = await page.locator('[data-med-slot-preview]').innerText();
    await page.locator('[data-efficacy-save]').click();
    await page.locator('[data-med-efficacy-form]').waitFor({ state: 'detached' });
    const slotsAfter1 = await slotButtons(TEST_MED_BRAND).count();
    const pendingAfter1Left = await readLeftPending();
    const pendingAfter1Right = await readRightPending();
    check(
      'P0-3 改频次 2→1：时段数 2→1、左右待服同步 -1',
      preview2.includes('早上、晚上') &&
        preview1.includes('早上') &&
        !preview1.includes('晚上') &&
        slotsAfter1 === 1 &&
        pendingAfter1Left === afterCheckLeft - 1 &&
        pendingAfter1Right === pendingAfter1Left,
      `preview2=${preview2} preview1=${preview1} slots=${slotsAfter1} left=${pendingAfter1Left} right=${pendingAfter1Right}`,
    );
    await page.locator(`[data-med-efficacy-edit="${testMedId}"]`).click();
    await page.locator('[data-med-efficacy-form]').waitFor({ state: 'visible' });
    await page.locator('[data-med-frequency]').fill('每日2次');
    await page.locator('[data-efficacy-save]').click();
    await page.locator('[data-med-efficacy-form]').waitFor({ state: 'detached' });
    const slotsAfter2 = await slotButtons(TEST_MED_BRAND).count();
    const rowAfter2 = (await readMemberMeds(page, 'm_dad')).find((row) => row.id === testMedId);
    check(
      'P0-3 改回每日2次：时段数 1→2、已打卡记录未被改写或删除',
      slotsAfter2 === 2 &&
        rowAfter2?.checkInLogs?.length === 1 &&
        rowAfter2?.timeSlots?.length === 2,
      `slots=${slotsAfter2} logs=${rowAfter2?.checkInLogs?.length ?? 'n/a'}`,
    );

    // 停用：不刷新 → DDI 红框消失、待服回到基线、进入已停用区
    await activeCard(TEST_MED_BRAND).locator('[data-med-stop]').click();
    await stoppedCard(TEST_MED_BRAND).first().waitFor({ state: 'visible' });
    const stopOk = await waitEngine(baseLeftDdi, baseLeftPending);
    const stopLeftDdi = await readLeftDdi();
    const stopRightDdi = await readRightDdi();
    const stopLeftPending = await readLeftPending();
    const stopRightPending = await readRightPending();
    const stoppedText = await page.locator('[data-stopped-meds]').innerText();
    check(
      'P0-1 停用后不刷新：左 DDI 红框消失且 = 右透视台',
      stopOk && stopLeftDdi === baseLeftDdi && stopRightDdi === stopLeftDdi,
      `left=${stopLeftDdi} right=${stopRightDdi} base=${baseLeftDdi}`,
    );
    check(
      'P0-1 停用后不刷新：今日待服回到基线、左右一致、药卡移出在服列表',
      stopLeftPending === baseLeftPending &&
        stopRightPending === stopLeftPending &&
        (await activeCard(TEST_MED_BRAND).count()) === 0,
      `left=${stopLeftPending} right=${stopRightPending} base=${baseLeftPending}`,
    );
    check(
      'P0-1 已停用区标注药名与「已停用」+ 不参与 DDI/待服/服药率说明',
      stoppedText.includes(TEST_MED_BRAND) &&
        stoppedText.includes('已停用') &&
        stoppedText.includes('不参与 DDI'),
      stoppedText.replace(/\s+/g, ' ').slice(0, 90),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '21_p0_stop_live_1280.png') });

    // 恢复在服：不刷新 → DDI 红框重新出现
    await stoppedCard(TEST_MED_BRAND).locator('[data-med-resume]').click();
    await activeCard(TEST_MED_BRAND).first().waitFor({ state: 'visible' });
    const resumeOk = await waitEngine(baseLeftDdi + 1, baseLeftPending + 1);
    const resumeLeftDdi = await readLeftDdi();
    const resumeRightDdi = await readRightDdi();
    check(
      'P0-1 恢复在服后不刷新：DDI 红框重新出现且左右一致',
      resumeOk && resumeLeftDdi === baseLeftDdi + 1 && resumeRightDdi === resumeLeftDdi,
      `left=${resumeLeftDdi} right=${resumeRightDdi}`,
    );

    // 删除（误录）：确认框写明药名与不可恢复 → 药卡/DDI/排程全部消失
    await activeCard(TEST_MED_BRAND).locator('[data-med-delete]').click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'visible' });
    const dialogText = await page.locator('[data-med-delete-dialog]').innerText();
    check(
      'P0-1 删除确认框写明药名与「删除后不可恢复」',
      dialogText.includes(TEST_MED_BRAND) && dialogText.includes('删除后不可恢复'),
      dialogText.replace(/\s+/g, ' ').slice(0, 70),
    );
    await page.locator('[data-med-delete-confirm]').click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'detached' });
    const delOk = await waitEngine(baseLeftDdi, baseLeftPending);
    const delLeftDdi = await readLeftDdi();
    const delRightDdi = await readRightDdi();
    const delLeftPending = await readLeftPending();
    check(
      'P0-1 删除后不刷新：药卡/DDI/排程全部消失且左右一致',
      delOk &&
        delLeftDdi === baseLeftDdi &&
        delRightDdi === delLeftDdi &&
        delLeftPending === baseLeftPending &&
        (await activeCard(TEST_MED_BRAND).count()) === 0,
      `left(ddi=${delLeftDdi},pending=${delLeftPending}) right(ddi=${delRightDdi})`,
    );

    // 刷新后状态保持
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    await openDadMeds();
    const medsAfterReload = await readMemberMeds(page, 'm_dad');
    check(
      'P0-1 删除后刷新：药品不回来（UI 与 IndexedDB 均无）',
      (await activeCard(TEST_MED_BRAND).count()) === 0 &&
        !medsAfterReload.some((row) => row.brandName === TEST_MED_BRAND),
    );

    // 停用再恢复一种原有药：历史打卡与就诊记录不被删除
    const amlodipineBefore = medsAfterReload.find((row) => row.brandName === '络活喜');
    const visitsBefore = (await readTableCounts(page))?.visits ?? -1;
    await activeCard('络活喜').locator('[data-med-stop]').click();
    await stoppedCard('络活喜').first().waitFor({ state: 'visible' });
    const amlodipineStopped = (await readMemberMeds(page, 'm_dad')).find(
      (row) => row.brandName === '络活喜',
    );
    await stoppedCard('络活喜').locator('[data-med-resume]').click();
    await activeCard('络活喜').first().waitFor({ state: 'visible' });
    const amlodipineAfter = (await readMemberMeds(page, 'm_dad')).find(
      (row) => row.brandName === '络活喜',
    );
    const visitsAfter = (await readTableCounts(page))?.visits ?? -2;
    check(
      'P0-1 停用再恢复原有药：历史打卡与就诊记录未被删除',
      amlodipineBefore.checkInLogs.length > 0 &&
        amlodipineStopped.isActive === false &&
        amlodipineAfter.isActive === true &&
        amlodipineAfter.checkInLogs.length === amlodipineBefore.checkInLogs.length &&
        visitsAfter === visitsBefore,
      `logs=${amlodipineAfter.checkInLogs.length}/${amlodipineBefore.checkInLogs.length} visits=${visitsAfter}/${visitsBefore}`,
    );

    // P0-3 存量迁移：注入「每日2次但仅 1 时段」的存量药 → 启动迁移补齐且幂等（刷新 3 次）
    await page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('medipouch');
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('medications', 'readwrite');
        tx.objectStore('medications').put({
          id: 'probe-legacy-2x',
          memberId: 'm_dad',
          brandName: '迁移测试药（每日2次仅1时段）',
          genericName: '迁移测试药',
          activeIngredients: ['维生素C'],
          dosage: '1片',
          frequency: '每日2次',
          scheduleType: 'regular',
          timeSlots: ['morning'],
          startDate: '2026-01-01',
          isActive: true,
          checkInLogs: [],
        });
        tx.oncomplete = () => { idb.close(); resolve(true); };
        tx.onerror = () => { idb.close(); resolve(false); };
      };
      req.onerror = () => resolve(false);
    }));
    const slotCounts = [];
    for (let round = 0; round < 3; round += 1) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForShelf(page);
      await openDadMeds();
      slotCounts.push({
        legacy: await slotButtons(LEGACY_MED_BRAND).count(),
        metformin: await slotButtons('格华止').count(),
      });
    }
    check(
      'P0-3 存量迁移：每日2次仅1时段的药自动补齐为 2 时段，刷新 3 次不重复不丢失',
      slotCounts.every((item) => item.legacy === 2 && item.metformin === 2),
      JSON.stringify(slotCounts),
    );
    await activeCard(LEGACY_MED_BRAND).locator('[data-med-delete]').click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'visible' });
    await page.locator('[data-med-delete-confirm]').click();
    await page.locator('[data-med-delete-dialog]').waitFor({ state: 'detached' });
    check(
      'P0-1 迁移测试药经删除入口清理（不污染后续备份基线）',
      (await activeCard(LEGACY_MED_BRAND).count()) === 0,
    );

    // 宝宝：被拦截的记录 → 透视台次数不增加（未刷新）
    await backToShelf();
    await page.locator('[data-pouch-card]').filter({ hasText: '宝宝' }).click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    await page.getByText('🧒 退烧安全锁').waitFor({ state: 'visible' });
    const babyPendingBefore = await readRightPending();
    const babyLogsBeforeDesktop = await countFeverLogs(page, 'm_baby');
    await page.getByRole('button', { name: '记录服用布洛芬' }).click();
    const babyBlockModal = page.getByRole('alertdialog', { name: '退烧药过量拦截' });
    await babyBlockModal.waitFor({ state: 'visible' });
    const babyPendingAfter = await readRightPending();
    const babyLogsAfterDesktop = await countFeverLogs(page, 'm_baby');
    check(
      'P0-2 宝宝被拦截记录：不刷新透视台次数不增加、退烧日志不新增',
      babyPendingAfter === babyPendingBefore &&
        babyLogsAfterDesktop === babyLogsBeforeDesktop,
      `pending=${babyPendingBefore}→${babyPendingAfter} logs=${babyLogsBeforeDesktop}→${babyLogsAfterDesktop}`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '22_baby_block_live_1280.png') });
    await babyBlockModal.getByRole('button', { name: '我知道了' }).click();
    await babyBlockModal.waitFor({ state: 'detached' });

    // 构造 4/4 次数锁触发态（测试数据：注入 3 条 24h 内布洛芬日志 + 既有 1 条）
    const injected = await page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('medipouch');
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('feverMedLogs', 'readwrite');
        const store = tx.objectStore('feverMedLogs');
        const now = Date.now();
        [20, 14, 8].forEach((hoursAgo, index) => {
          store.put({
            id: `probe-fml-ibu-${index + 1}`,
            memberId: 'm_baby',
            medClass: 'ibuprofen',
            medName: '美林（布洛芬混悬液）',
            takenAt: new Date(now - hoursAgo * 3600000).toISOString(),
            note: 'probe 构造 4/4 次数锁',
          });
        });
        tx.oncomplete = () => { idb.close(); resolve(true); };
        tx.onerror = () => { idb.close(); resolve(false); };
      };
      req.onerror = () => resolve(false);
    }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForShelf(page);
    await page.locator('[data-pouch-card]').filter({ hasText: '宝宝' }).click();
    await page.getByRole('button', { name: '在吃什么药', exact: true }).click();
    await page.getByText('🧒 退烧安全锁').waitFor({ state: 'visible' });
    const babyMaxText = await page.locator('body').innerText();
    check(
      '构造 4/4 触发态：24h 已服 4/4 次 + 今日禁止再服',
      injected &&
        babyMaxText.includes('24h 已服 4/4 次') &&
        babyMaxText.includes('24 小时次数已满，今日禁止再服'),
    );
    await page.getByRole('button', { name: '记录服用布洛芬' }).click();
    const maxModal = page.getByRole('alertdialog', { name: '退烧药过量拦截' });
    await maxModal.waitFor({ state: 'visible' });
    const maxText = await maxModal.innerText();
    check(
      '锁死项 24h 次数锁硬拦截文案（4/4 已达上限 + 最早可再服时间）',
      maxText.includes('24 小时内已记录') &&
        maxText.includes('4/4 次') &&
        maxText.includes('已达安全上限，禁止再服') &&
        maxText.includes('最早可再服时间'),
      maxText.replace(/\s+/g, ' ').slice(0, 90),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '23_baby_max_lock_1280.png') });
    await maxModal.getByRole('button', { name: '我知道了' }).click();
    await maxModal.waitFor({ state: 'detached' });
    await backToShelf();

    // ---------- 6d. V6-M1 / P0-4：加密备份 11 表全量往返 + 复诊诉求 + manifest 核对 ----------
    // 6d-0 爸爸复诊诉求：勾选 + 特殊字符自由文本 → 摘要实时显示（未刷新）
    await gotoHospitalSummary(page);
    await page.locator('[data-member-pill="m_dad"]').click();
    await page.locator('[data-edit-toggle]').click();
    await page.locator('[data-edit-drawer]').waitFor({ state: 'visible' });
    await page
      .locator('[data-edit-drawer]')
      .getByRole('button', { name: '复查异常指标', exact: true })
      .click();
    await page.locator('[data-appeal-custom]').fill(APPEAL_TEXT);
    await page.locator('[data-save-edit]').click();
    await page.locator('[data-edit-drawer]').waitFor({ state: 'detached' });
    const appealsText = await page
      .locator('[data-followup-module]')
      .filter({ hasText: '本次复诊诉求' })
      .innerText();
    check(
      'P0-4 复诊诉求勾选项 + 自由文本实时写入摘要（未刷新）',
      appealsText.includes('复查异常指标') && appealsText.includes(APPEAL_TEXT),
      appealsText.replace(/\s+/g, ' ').slice(0, 90),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '19_appeal_saved_1280.png') });
    const draftBefore = await readDraft(page, 'm_dad');
    check(
      'P0-4 复诊诉求草稿真实落库（followUpDrafts，memberId 主键）',
      Boolean(draftBefore) &&
        draftBefore.appeals.includes('复查异常指标') &&
        draftBefore.customAppeal === APPEAL_TEXT,
      JSON.stringify(draftBefore ?? null).slice(0, 120),
    );

    // 停用一种原有药（立普妥）→ 验证停用状态进备份且恢复后不复活
    await page.locator('nav[aria-label="主导航"] button').nth(0).click();
    await waitForShelf(page);
    await openDadMeds();
    await activeCard('立普妥').locator('[data-med-stop]').click();
    await stoppedCard('立普妥').first().waitFor({ state: 'visible' });
    check(
      'P0-1 停用状态准备：立普妥进入已停用区（备份前）',
      (await stoppedCard('立普妥').count()) === 1 && (await activeCard('立普妥').count()) === 0,
    );
    await backToShelf();

    await page.locator('[data-settings-open]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'visible' });
    const backupDescText = await page.locator('[data-settings-drawer]').innerText();
    check(
      'P0-4 备份说明声明 11 表范围（含复诊诉求）且不含 API Key/应用设置',
      backupDescText.includes('11 张健康数据表') &&
        backupDescText.includes('复诊诉求') &&
        backupDescText.includes('不含') &&
        backupDescText.includes('API Key 与应用设置'),
    );
    check(
      '赛前收口③ 设置抽屉隐私边界统一文案（含拍照识别入口，无绝对化承诺）',
      backupDescText.includes('健康档案默认本地存储') &&
        backupDescText.includes('拍照识别') &&
        !backupDescText.includes('所有数据仅保存在本机'),
    );
    const countsBefore = await readTableCounts(page);
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      (async () => {
        await page.locator('[data-backup-all]').click();
        await page.getByLabel('备份密码', { exact: true }).fill('123456');
        await page.locator('[data-backup-submit]').click();
      })(),
    ]);
    const backupPath = path.join(ARTIFACTS, 'backup_all.medipouch.json');
    await backupDownload.saveAs(backupPath);
    const envelope = JSON.parse(readFileSync(backupPath, 'utf8'));
    const bundle = await decryptBundle(envelope, '123456');
    check(
      'P0-4 全量备份 Node 解密：payload v2 + manifest 逐表条数一致、11 表齐全、无 appSettings/BYOK、含照片与复诊诉求',
      envelope.format === 'medipouch-backup' &&
        envelope.scope === 'all' &&
        bundle.version === 2 &&
        Boolean(bundle.manifest) &&
        HEALTH_TABLES.every(
          (t) => Array.isArray(bundle[t]) && bundle.manifest[t] === bundle[t].length,
        ) &&
        !('appSettings' in bundle) &&
        !JSON.stringify(bundle).includes('byokApiKey') &&
        bundle.members.length === 5 &&
        bundle.symptoms.length > 0 &&
        bundle.vaccines.length > 0 &&
        bundle.feverMedLogs.length > 0 &&
        bundle.followUpPhotos.length >= 1 &&
        bundle.followUpDrafts.some(
          (row) =>
            row.memberId === 'm_dad' &&
            row.customAppeal === APPEAL_TEXT &&
            Array.isArray(row.appeals) &&
            row.appeals.includes('复查异常指标'),
        ) &&
        bundle.medications.some(
          (row) => row.brandName === '立普妥' && row.isActive === false,
        ),
      `drafts=${bundle.followUpDrafts?.length} photos=${bundle.followUpPhotos?.length} meds=${bundle.medications?.length}`,
    );

    // 清空全部 → 11 表归零（含复诊诉求草稿与用药对账表）
    await page.locator('[data-clear-all]').click();
    await page.locator('[data-confirm-data-action]').click();
    await page.getByText('已清空全部档案数据').waitFor({ state: 'visible', timeout: 15000 });
    const countsCleared = await readTableCounts(page);
    check(
      'P0-4 清空全部数据覆盖 11 张健康表（含复诊诉求草稿）',
      countsCleared && HEALTH_TABLES.every((t) => countsCleared[t] === 0),
      JSON.stringify(countsCleared),
    );
    const panelAfterClear = (await page.locator('[data-engine-member]').textContent()) ?? '';
    check(
      'P0-2 清空数据后不刷新：透视台联动为「未选择」',
      panelAfterClear.includes('未选择'),
      panelAfterClear.trim(),
    );

    // UI 导入还原 → 逐表计数与导出前一致
    await page.locator('[data-backup-file-input]').setInputFiles(backupPath);
    await page.getByLabel('备份密码', { exact: true }).fill('123456');
    await page.locator('[data-backup-submit]').click();
    await page.getByText(/导入成功：新增 \d+ 条记录/).waitFor({ state: 'visible', timeout: 30000 });
    const importNoticeText = await page.locator('[data-settings-drawer]').innerText();
    const addedMatch = importNoticeText.match(/新增 (\d+) 条记录，跳过 (\d+) 条/);
    const countsRestored = await readTableCounts(page);
    const totalBefore = HEALTH_TABLES.reduce((sum, t) => sum + (countsBefore?.[t] ?? 0), 0);
    check(
      'V6-M1 清空后 UI 导入还原：新增=导出总量、逐表计数一致（含照片）',
      Boolean(addedMatch) &&
        Number(addedMatch[1]) === totalBefore &&
        Number(addedMatch[2]) === 0 &&
        countsRestored &&
        HEALTH_TABLES.every((t) => countsRestored[t] === countsBefore[t]),
      `added=${addedMatch?.[1]} expected=${totalBefore}`,
    );
    check(
      'P0-4 导入提示含「11 张表条数核对一致」（manifest 校验通过）',
      importNoticeText.includes('11 张表条数核对一致'),
    );
    const panelAfterImport = (await page.locator('[data-engine-member]').textContent()) ?? '';
    check(
      'P0-2 导入备份后不刷新：透视台联动恢复成员',
      panelAfterImport.includes('爸爸'),
      panelAfterImport.trim(),
    );

    // 同文件二次导入 → 非破坏去重新增 0
    await page.locator('[data-backup-file-input]').setInputFiles(backupPath);
    await page.getByLabel('备份密码', { exact: true }).fill('123456');
    await page.locator('[data-backup-submit]').click();
    await page.getByText('导入成功：新增 0 条记录').waitFor({ state: 'visible', timeout: 30000 });
    check('V6-M1 同文件二次导入非破坏去重（新增 0）', true);

    // P0-4 输错密码：明确报错且现有数据保持原样
    const countsBeforeWrong = await readTableCounts(page);
    await page.locator('[data-backup-file-input]').setInputFiles(backupPath);
    await page.getByLabel('备份密码', { exact: true }).fill('999999');
    await page.locator('[data-backup-submit]').click();
    const importDialog = page.getByRole('dialog', { name: '解密导入备份' });
    await importDialog
      .getByText('备份密码错误或文件已损坏')
      .waitFor({ state: 'visible', timeout: 10000 });
    const countsAfterWrong = await readTableCounts(page);
    check(
      'P0-4 输错密码导入：明确报错且现有数据不被清空',
      JSON.stringify(countsAfterWrong) === JSON.stringify(countsBeforeWrong),
      JSON.stringify(countsAfterWrong),
    );
    await importDialog.getByRole('button', { name: '关闭备份弹层' }).click();
    await importDialog.waitFor({ state: 'detached' });

    // P0-4 manifest 条数不符：显式报错且未导入任何数据（构造：删 1 条用药但不改清单）
    const tamperedEnvelope = await encryptLegacyFixture(
      { ...bundle, medications: bundle.medications.slice(1) },
      '123456',
    );
    const tamperedPath = path.join(ARTIFACTS, 'tampered_manifest.medipouch.json');
    writeFileSync(tamperedPath, JSON.stringify(tamperedEnvelope, null, 2));
    const countsBeforeTampered = await readTableCounts(page);
    await page.locator('[data-backup-file-input]').setInputFiles(tamperedPath);
    await page.getByLabel('备份密码', { exact: true }).fill('123456');
    await page.locator('[data-backup-submit]').click();
    const tamperedDialog = page.getByRole('dialog', { name: '解密导入备份' });
    await tamperedDialog
      .getByText('备份条数核对失败')
      .waitFor({ state: 'visible', timeout: 10000 });
    const countsAfterTampered = await readTableCounts(page);
    check(
      'P0-4 manifest 条数不符：显式报错「备份条数核对失败」且未导入任何数据',
      JSON.stringify(countsAfterTampered) === JSON.stringify(countsBeforeTampered),
      JSON.stringify(countsAfterTampered),
    );
    await tamperedDialog.getByRole('button', { name: '关闭备份弹层' }).click();
    await tamperedDialog.waitFor({ state: 'detached' });

    // 旧版 V5 五表 fixture → 兼容导入
    const legacyEnvelope = await encryptLegacyFixture(
      {
        format: 'medipouch-bundle', version: 1,
        members: [{
          id: 'm_legacy_v5', name: '旧备份成员', relation: '其他', gender: 'male',
          birthYear: 1950, themeColor: 'slate', allergies: [], chronicConditions: [],
        }],
        visits: [], labRecords: [], medications: [], vitals: [],
      },
      '246810',
    );
    const legacyPath = path.join(ARTIFACTS, 'legacy_v5.medipouch.json');
    writeFileSync(legacyPath, JSON.stringify(legacyEnvelope, null, 2));
    await page.locator('[data-backup-file-input]').setInputFiles(legacyPath);
    await page.getByLabel('备份密码', { exact: true }).fill('246810');
    await page.locator('[data-backup-submit]').click();
    await page.getByText('导入成功：新增 1 条记录，跳过 0 条').waitFor({ state: 'visible', timeout: 30000 });
    const legacyCounts = await readTableCounts(page);
    check(
      'V6-M1 旧版 V5 五表备份兼容导入（新表不被旧导入触碰）',
      legacyCounts && legacyCounts.members === 6 &&
        legacyCounts.medReconciliations === (countsRestored?.medReconciliations ?? 0),
      `members=${legacyCounts?.members} recon=${legacyCounts?.medReconciliations}`,
    );
    const legacyNoticeText = await page.locator('[data-settings-drawer]').innerText();
    check(
      'P0-4 旧版备份导入如实提示「无条数清单」且不报错',
      legacyNoticeText.includes('旧版备份，无条数清单'),
    );
    await page.locator('[data-settings-close]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'detached' });

    // P0-4 空库恢复后逐项核对：复诊诉求原文一字不差 + 停用状态不复活
    await gotoHospitalSummary(page);
    await page.locator('[data-member-pill="m_dad"]').click();
    const appealsAfter = await page
      .locator('[data-followup-module]')
      .filter({ hasText: '本次复诊诉求' })
      .innerText();
    check(
      'P0-4 空库恢复后复诊诉求勾选 + 原文一字不差',
      appealsAfter.includes('复查异常指标') && appealsAfter.includes(APPEAL_TEXT),
      appealsAfter.replace(/\s+/g, ' ').slice(0, 90),
    );
    await page.screenshot({ path: path.join(ARTIFACTS, '24_appeal_restored_1280.png') });
    const draftAfter = await readDraft(page, 'm_dad');
    check(
      'P0-4 恢复后 followUpDrafts 落库内容与导出前一致',
      Boolean(draftAfter) &&
        draftAfter.customAppeal === APPEAL_TEXT &&
        draftAfter.appeals.includes('复查异常指标'),
    );
    await page.locator('nav[aria-label="主导航"] button').nth(0).click();
    await waitForShelf(page);
    await openDadMeds();
    check(
      'P0-1 空库恢复后停用状态保持（立普妥仍在已停用区、未复活为在服）',
      (await stoppedCard('立普妥').count()) === 1 && (await activeCard('立普妥').count()) === 0,
    );
    await stoppedCard('立普妥').locator('[data-med-resume]').click();
    await activeCard('立普妥').first().waitFor({ state: 'visible' });
    check('P0-1 恢复后仍可恢复为在服', (await activeCard('立普妥').count()) === 1);

    // ---------- 7. Console / page errors / network panel ----------
    check('consoleErrors === 0', consoleErrors.length === 0, `count=${consoleErrors.length}`);
    check('pageErrors === 0', pageErrors.length === 0, `count=${pageErrors.length}`);
    check(
      '路径7 网络面板无失败请求（requestfailed === 0）',
      requestFailures.length === 0,
      `count=${requestFailures.length}`,
    );
    check(
      '路径7 网络面板无 4xx/5xx 响应',
      badResponses.length === 0,
      `count=${badResponses.length}`,
    );
    for (const text of consoleErrors.slice(0, 10)) console.log(`  console.error: ${text}`);
    for (const text of pageErrors.slice(0, 10)) console.log(`  pageerror: ${text}`);
    for (const text of requestFailures.slice(0, 10)) console.log(`  requestfailed: ${text}`);
    for (const text of badResponses.slice(0, 10)) console.log(`  bad response: ${text}`);

    console.log('----------------------------------------');
    console.log(`firstPouchTop: ${firstTop}`);
    console.log(`consoleErrors: ${consoleErrors.length}  pageErrors: ${pageErrors.length}`);
    console.log(`precache entries: ${precache.assets}（scripts ${precache.scripts ?? 0}）`);
    console.log(`screenshots: ${ARTIFACTS}`);
    console.log(`V6-M2 Final UI probe: ${results.length - failures}/${results.length} PASS`);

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
