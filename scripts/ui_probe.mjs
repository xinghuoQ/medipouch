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
    () => document.querySelectorAll('[data-pouch-card]').length >= 5,
    null,
    { timeout: 15000 },
  );
}

const HEALTH_TABLES = [
  'members', 'visits', 'labRecords', 'medications', 'vitals',
  'symptoms', 'vaccines', 'feverMedLogs', 'followUpPhotos', 'medReconciliations',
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

/** 直接读 IndexedDB 统计 10 张健康表行数（绕过 UI，验证真实落盘）。 */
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
    const { consoleErrors, pageErrors } = wireErrors(page);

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

    // ---------- 3. PouchDetail (390x844) ----------
    await page.locator('[data-pouch-card]').first().click();
    await page.getByText('看病时间轴', { exact: true }).waitFor({ state: 'visible' });
    const detailHasHeader = await page.getByText('ICE 急救卡', { exact: true }).first().isVisible();
    check('PouchDetail 渲染成员头与 ICE 入口', detailHasHeader);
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
      /按当前规则筛选 \d+ 条 \/ 全库 67 条/.test(guideCountText),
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
    const pngBytes = statSync(exportPath).size;
    const pngBuf = readFileSync(exportPath);
    const pngWidth = pngBuf.readUInt32BE(16);
    const pngHeight = pngBuf.readUInt32BE(20);
    check(
      '保存高清长图 PNG 下载成功（2x 高清、含完整一页纸）',
      pngBytes > 20000 && pngWidth >= 700 && pngHeight >= 1200,
      `bytes=${pngBytes} size=${pngWidth}x${pngHeight}`,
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
      'V5 切回爸爸后编辑草稿复位（身体图移除）',
      (await page.locator('[data-summary-card] [data-derm-body-map]').count()) === 0,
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

    await aiDialog.getByLabel('健康问题输入框').fill('发烧能吃布洛芬吗？');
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

    // ---------- 6d. V6-M1: 加密备份 10 表全量往返 ----------
    await page.getByRole('button', { name: '返回档案架' }).first().click();
    await waitForShelf(page);
    await page.locator('[data-settings-open]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'visible' });
    const backupDescText = await page.locator('[data-settings-drawer]').innerText();
    check(
      'V6-M1 备份说明声明 10 表范围且不含 API Key/应用设置',
      backupDescText.includes('10 张健康数据表') &&
        backupDescText.includes('不含') &&
        backupDescText.includes('API Key 与应用设置'),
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
      'V6-M1 全量备份 Node 解密：10 张健康表齐全、无 appSettings/BYOK、含照片',
      envelope.format === 'medipouch-backup' &&
        envelope.scope === 'all' &&
        HEALTH_TABLES.every((t) => Array.isArray(bundle[t])) &&
        !('appSettings' in bundle) &&
        !JSON.stringify(bundle).includes('byokApiKey') &&
        bundle.members.length === 5 &&
        bundle.symptoms.length > 0 &&
        bundle.vaccines.length > 0 &&
        bundle.feverMedLogs.length > 0 &&
        bundle.followUpPhotos.length >= 1,
      `photos=${bundle.followUpPhotos?.length} symptoms=${bundle.symptoms?.length}`,
    );

    // 清空全部 → 10 表归零（含新表 medReconciliations）
    await page.locator('[data-clear-all]').click();
    await page.locator('[data-confirm-data-action]').click();
    await page.getByText('已清空全部档案数据').waitFor({ state: 'visible', timeout: 15000 });
    const countsCleared = await readTableCounts(page);
    check(
      'V6-M1 清空全部数据覆盖 10 张健康表',
      countsCleared && HEALTH_TABLES.every((t) => countsCleared[t] === 0),
      JSON.stringify(countsCleared),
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

    // 同文件二次导入 → 非破坏去重新增 0
    await page.locator('[data-backup-file-input]').setInputFiles(backupPath);
    await page.getByLabel('备份密码', { exact: true }).fill('123456');
    await page.locator('[data-backup-submit]').click();
    await page.getByText('导入成功：新增 0 条记录').waitFor({ state: 'visible', timeout: 30000 });
    check('V6-M1 同文件二次导入非破坏去重（新增 0）', true);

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
    await page.locator('[data-settings-close]').click();
    await page.locator('[data-settings-drawer]').waitFor({ state: 'detached' });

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
