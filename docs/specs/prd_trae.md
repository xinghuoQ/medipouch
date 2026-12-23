# TRAE Engineering Specification: MediPouch (家医袋)

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this specification inside TRAE.
**Audience**: This document is a strict machine-executable engineering spec for TRAE. Follow all constraints, file paths, TypeScript contracts, and module acceptance gates verbatim. Do not improvise unrequested features or skip verification commands.

---

## 1. Execution Protocol & Non-Negotiable Constraints

1. **Module-by-Module Execution**: Implement ONLY the module requested in the current prompt (`M1` through `M8`). Do not jump ahead to unrequested modules.
2. **5-Line Pre-Edit Gate**: Before modifying or creating more than 20 lines of code, output a maximum 5-line plan listing: (a) files to create/edit, (b) exact changes, (c) modules untouched. Wait for user confirmation (`确认`) before writing code.
3. **Architecture Lock (Local-First)**:
   - Stack: `React 19`, `TypeScript`, `Vite`, `Tailwind CSS v4`, `Dexie.js` (IndexedDB), `Recharts`, `lucide-react`, `html-to-image`, `Capacitor` (Android APK + Web/PWA).
   - **FORBIDDEN**: PostgreSQL/MySQL/Supabase/Firebase cloud databases, user registration/login walls, CAPTCHAs, RBAC admin dashboards, or mock-success fallbacks on real API failures.
   - Backend is strictly limited to ONE stateless Edge Function (`api/ai-proxy.ts`) for API key isolation, VLM/LLM proxying, and rate limiting. Zero PHI/medical records may be persisted server-side.
4. **4-View UI Lock & 390px Mobile Hardline**:
   - Design viewport baseline: `390×844` portrait mobile.
   - Only 4 primary views: `ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`.
   - Minimum touch target: `44px × 44px`. Safe area bottom padding: `env(safe-area-inset-bottom)`.
   - Zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
   - Primary interactive element (first member pouch card or main action) must have `getBoundingClientRect().top <= 220`.
   - Visual style: clean soft medical card elevation with pastel member themes. **FORBIDDEN**: thick black borders (`border-black`, `border-2` dark outlines), neon gradients, or desktop admin table layouts.
5. **Medical Safety & Anti-Hallucination Invariants**:
   - **Single Source of Truth**: All abnormal flags, longitudinal trends, duplicate-ingredient alerts, DDI warnings, and allergy blocks MUST be computed by deterministic TypeScript functions in `src/engine/` BEFORE calling any LLM. Pass the resulting `DeterministicSnapshot` JSON verbatim to the LLM context.
   - **Never Fabricate Values**: Missing reference ranges MUST return `status: 'unknown'` (render no normal/abnormal badge). BMI renders numeric value only (no color-coded judgment). Low-confidence or missing VLM OCR fields MUST remain empty with yellow highlight for mandatory human verification (HITL).
   - **Strict Separation of Demo vs. Real**: Demo sample triggers MUST display an explicit `演示样例` badge. If real capture fails (offline / missing key / rate limit), return an explicit Chinese error banner and offer manual entry; NEVER silently fall back to demo data.
   - **Non-Diagnostic Disclaimer**: Keep a compact 1-line non-diagnostic notice in the UI and AI drawer (`仅作健康信息整理与科普，不构成临床诊断或处方建议`).
6. **Evidence-Based Acceptance**: Never claim "fixed" or "adapted" without running the required verification command (`npm run build`, `node scripts/verify_rules.mjs`, or `node scripts/ui_probe.mjs`) and reporting exact stdout metrics.
7. **Session Handoff**: After finishing each module, update `PROGRESS.md` at repo root with completed module ID, created files, and verification stdout.

---

## 2. Target Directory Structure

```text
/
├── api/
│   └── ai-proxy.ts                # Stateless Edge Function (VLM JSON + LLM SSE + rate limit)
├── scripts/
│   ├── verify_rules.mjs           # 30 deterministic clinical edge-case assertions
│   └── ui_probe.mjs               # Playwright 390x844 layout, overflow & console-0-error probe
├── src/
│   ├── data/
│   │   ├── labReferenceDb.json    # 50+ lab items: aliases, sex/age stratified ranges, red flags
│   │   ├── drugRulesDb.json       # 80+ OTC/chronic drugs (generic/brand/ingredients) + 25+ DDIs
│   │   ├── guidelineRagDb.json    # 60+ vetted medical guideline snippets with targetGroups
│   │   └── demoSeed.ts            # 4-member family seed (Dad, Mom, Baby, Me[PIN:1234])
│   ├── db/
│   │   └── dexieDb.ts             # IndexedDB schema (6 tables) & idempotent seeding
│   ├── engine/
│   │   ├── labEvaluator.ts        # Alias normalization + stratified range + red flag
│   │   ├── trendAnalyzer.ts       # Cross-visit longitudinal slope + rising-toward-limit alert
│   │   ├── cdssChecker.ts         # Duplicate ingredient + DDI + allergy cross-check
│   │   ├── snapshotBuilder.ts     # Builds DeterministicSnapshot (shared by UI & LLM)
│   │   ├── ragRetriever.ts        # Local RAG: population gating + alias expansion + BM25 rank
│   │   └── cryptoBackup.ts        # Web Crypto AES-GCM single-pouch / full encrypted export/import
│   ├── services/
│   │   ├── aiClient.ts            # Calls /api/ai-proxy or BYOK endpoint (JSON + SSE parser)
│   │   └── speechService.ts       # Web Speech API / Capacitor TTS slow-rate Chinese reader
│   ├── pages/
│   │   ├── ShelfHome.tsx          # View 1: Physical pouch shelf + PIN lock + 20s quick shortcuts
│   │   ├── PouchDetail.tsx        # View 2: ICE banner + Timeline / Labs / Meds + Elder mode
│   │   ├── CaptureFlow.tsx        # View 3: Camera/upload + PII redact canvas + HITL + CDSS alert
│   │   └── HospitalHub.tsx        # View 4: 30s Patient Summary PNG + ICE full-screen + Backup/BYOK
│   └── components/
│       ├── BottomNav.tsx          # Fixed 3-tab mobile navigation
│       ├── PinModal.tsx           # 4-digit PIN keypad (SHA-256)
│       ├── PiiRedactCanvas.tsx    # Finger-paint mask for name/ID/hospital-number
│       ├── AiAssistantDrawer.tsx  # Dual-mode SSE drawer (Snapshot Explain + RAG Q&A)
│       └── IceCardOverlay.tsx     # Offline full-screen high-contrast ICE card
├── capacitor.config.ts
├── PROGRESS.md
└── package.json
```

---

## 3. Core TypeScript Interfaces & Contracts

```ts
export type Gender = 'male' | 'female';
export type LabStatus = 'normal' | 'high' | 'low' | 'red_flag' | 'unknown';
export type AlertSeverity = 'critical' | 'warning';

export interface MemberPouch {
  id: string;
  name: string;
  relation: string;
  gender: Gender;
  birthYear: number;
  bloodType?: string;
  themeColor: 'amber' | 'mint' | 'yellow' | 'slate';
  allergies: string[];            // e.g. ["青霉素类"]
  chronicConditions: string[];    // e.g. ["高血压", "2型糖尿病"]
  emergencyContact?: { name: string; phone: string };
  pinHash?: string;               // SHA-256 hex of 4-digit PIN; undefined = unlocked
  isDemo?: boolean;
}

export interface VisitRecord {
  id: string;
  memberId: string;
  visitDate: string;              // YYYY-MM-DD
  hospital: string;
  department: string;
  chiefComplaint: string;         // SOAP: 主诉
  presentIllness?: string;        // SOAP: 现病史
  diagnosis: string;              // 诊断
  doctorAdvice?: string;          // 医嘱
  attachments: string[];          // compressed base64 data URLs
  linkedLabIds: string[];
  linkedMedIds: string[];
}

export interface LabItemInput {
  rawName: string;
  canonicalId?: string;
  value: number | null;           // null when unrecognized in HITL
  unit: string;
  refLow?: number;
  refHigh?: number;
}

export interface LabRecord {
  id: string;
  memberId: string;
  testDate: string;               // YYYY-MM-DD
  hospital: string;
  title: string;
  items: LabItemInput[];
  imageBase64?: string;
  isDemo?: boolean;
}

export interface MedicationRecord {
  id: string;
  memberId: string;
  brandName: string;              // 商品名, e.g. "络活喜"
  genericName: string;            // 通用名, e.g. "苯磺酸氨氯地平片"
  activeIngredients: string[];    // 核心活性成分, e.g. ["氨氯地平"]
  allergyClass?: string;          // e.g. "青霉素类"
  dosage: string;                 // e.g. "5mg 每次1片"
  frequency: string;              // e.g. "每日1次 早餐后"
  scheduleType: 'regular' | 'prn';
  timeSlots: ('morning' | 'noon' | 'evening' | 'bedtime')[];
  startDate: string;
  isActive: boolean;
  checkInLogs: { date: string; slot: string; takenAt: string }[];
}

export interface VitalRecord {
  id: string;
  memberId: string;
  measuredAt: string;             // ISO timestamp
  type: 'bp' | 'glucose' | 'hr' | 'spo2' | 'weight' | 'height';
  value1: number;
  value2?: number;                // diastolic BP
}

export interface SafetyAlert {
  type: 'duplicate_ingredient' | 'ddi' | 'allergy';
  severity: AlertSeverity;
  title: string;
  detail: string;
  conflictingDrugNames: string[];
  matchedIngredientOrClass: string;
}

export interface DeterministicSnapshot {
  generatedAt: string;
  member: { id: string; name: string; gender: Gender; age: number; allergies: string[]; chronicConditions: string[] };
  labEvaluations: Array<{
    testDate: string;
    hospital: string;
    rawName: string;
    canonicalId: string | null;
    standardName: string;
    value: number;
    unit: string;
    refRangeText: string | null;
    status: LabStatus;
  }>;
  trendAlerts: Array<{
    canonicalId: string;
    standardName: string;
    points: { date: string; value: number; hospital: string }[];
    trendAlert: 'rising_toward_limit' | 'falling_toward_limit' | 'stable';
    summary: string;
  }>;
  activeMedications: MedicationRecord[];
  medicationSafetyAlerts: SafetyAlert[];
  adherence7dPercent: number | null;
}
```

### Proxy API Contract (`POST /api/ai-proxy`)

- **Headers**: `Content-Type: application/json`; optional `X-Device-Id: <uuid>`; optional BYOK override headers `X-BYOK-Key`, `X-BYOK-BaseUrl`, `X-BYOK-Model` (when present, bypass server rate limit and forward using user credentials).
- **Action 1 — VLM Structured Extraction**:
  - Request: `{ action: "vision_extract", docType: "auto" | "drug_box" | "lab_report" | "visit_note", imageBase64: string }`
  - Response `200 JSON`: `{ docType: "drug_box" | "lab_report" | "visit_note", confidence: number, lowConfidenceFields: string[], extracted: Record<string, unknown> }`
  - Prompt requirement: Instruct VLM to return strict JSON only; leave unreadable fields as `null` and list their keys in `lowConfidenceFields`.
- **Action 2 — Streaming Interpretation / RAG Q&A**:
  - Request: `{ action: "chat_stream", mode: "snapshot_explain" | "rag_qa", userQuery: string, snapshot: DeterministicSnapshot, ragSnippets: Array<{ id: string; title: string; sourceName: string; content: string }> }`
  - Response `200 text/event-stream`: Standard SSE frames (`data: {"delta":"..."}\n\n`, terminating with `data: [DONE]\n\n`).
- **Rate Limit Error**: Return HTTP `429` with `{ error: "RATE_LIMIT_EXCEEDED", message: "今日公网体验额度已用完，可在设置中填入个人 API Key 继续使用" }`.

---

## 4. Modular Build Plan (`M1` – `M8`)

### M1: Project Scaffold, IndexedDB & Medical Knowledge Assets
- **Files**: `package.json`, `vite.config.ts`, `capacitor.config.ts`, `src/db/dexieDb.ts`, `src/data/labReferenceDb.json`, `src/data/drugRulesDb.json`, `src/data/guidelineRagDb.json`, `src/data/demoSeed.ts`.
- **Requirements**:
  1. Initialize Vite + React 19 + TypeScript + Tailwind v4 + Dexie + Recharts + Lucide + Capacitor.
  2. Define 6 Dexie tables: `members`, `visits`, `labRecords`, `medications`, `vitals`, `appSettings`.
  3. Author `labReferenceDb.json` (50+ indicators with `canonicalId`, `standardName`, `aliases[]`, `unit`, stratified `ranges` by `gender` & `ageMin/ageMax`, `redFlagLow/redFlagHigh`). Must include fasting glucose (`GLU`/`FBG`/`空腹血糖`), HbA1c, hemoglobin (sex-stratified), uric acid (sex-stratified), total cholesterol, LDL-C, creatinine, ALT, AST, TSH, WBC, platelets, etc.
  4. Author `drugRulesDb.json` (80+ drugs with `genericName`, `brandNames[]`, `activeIngredients[]`, `allergyClass`, `defaultDosage`, `defaultFrequency` + 25+ DDI pairs with `ingredientA`, `ingredientB`, `severity`, `riskText`). Must include 络活喜/压氏达 (`氨氯地平`), 二甲双胍, 阿司匹林, 布洛芬, 阿莫西林 (`青霉素类`), 头孢克肟, 华法林, 阿托伐他汀, 克拉霉素, 对乙酰氨基酚复方感冒药.
  5. Author `guidelineRagDb.json` (60+ vetted snippets with `id`, `title`, `sourceName`, `targetGroups: ('elder'|'adult'|'child'|'all')[]`, `keywords[]`, `content`).
  6. Author idempotent `demoSeed.ts` populating 4 pouches on first launch:
     - **爸爸** (amber, 62M, 高血压+2型糖尿病, active meds: 络活喜 + 二甲双胍, 3 cross-hospital fasting glucose labs `5.6` -> `5.9` -> `6.08` using aliases `空腹血糖`/`GLU`/`FBG`, 2 cardiology visits).
     - **妈妈** (mint, 59F, 2 annual physical labs with mild high TC & sex-normal hemoglobin).
     - **宝宝** (yellow, 6yo, allergy `青霉素类`, 1 pediatric fever visit + PRN 布洛芬混悬液).
     - **我** (slate, 22yo, `pinHash` = SHA-256 of `"1234"`).
- **DoD**: `npm run build` exits 0; first page load seeds all 4 pouches into IndexedDB without duplicating on reload.

### M2: `ShelfHome` View & Per-Pouch PIN Lock
- **Files**: `src/pages/ShelfHome.tsx`, `src/components/BottomNav.tsx`, `src/components/PinModal.tsx`.
- **Requirements**:
  1. Compact top bar: app title, 1-line non-diagnostic badge, Elder Mode toggle, `+ 新建档案袋` button.
  2. Dismissible 20-second quick-demo banner with 2 direct action buttons: `试拍重复用药拦截` (routes to CaptureFlow demo 1) and `看爸爸30秒复诊卡` (routes to HospitalHub for Dad).
  3. Physical folder-tab card list for each `MemberPouch`. Each card renders theme color, folder tab label, and live summary badges from `DeterministicSnapshot` (chronic tags, today's pending regular meds count, abnormal/trend count, red allergy pill).
  4. Locked pouches mask sensitive badges and open `PinModal` (4-digit keypad, SHA-256 comparison; demo pouch shows subtle hint `演示密码 1234`). Include add/edit/lock/unlock pouch modal.
  5. Fixed `BottomNav` with 3 items: `档案架`, centered elevated circular `拍一张`, `去医院`.
- **DoD**: At `390×844`, first pouch card `getBoundingClientRect().top <= 220`, `scrollWidth <= innerWidth`, PIN lock and newly created pouches persist across reload.

### M3: `PouchDetail` View (Timeline, Lab Trends, Meds Check-In & Elder TTS)
- **Files**: `src/pages/PouchDetail.tsx`, `src/services/speechService.ts`.
- **Requirements**:
  1. Top member header: demographics, blood type, red allergy pills, and persistent red-white `ICE 急救卡` button.
  2. Three clean sub-tabs:
     - **看病时间轴**: reverse-chronological visit cards displaying SOAP fields (`主诉`, `现病史`, `诊断`, `医嘱`), linked labs/meds, image thumbnails, and manual add/edit/delete (cascade delete attachments).
     - **体检与指标**: grouped by `testDate` + `hospital`; renders status badges (`偏高` amber, `偏低` teal, `红旗警报` red, `unknown` renders no status badge). Clicking any normalized indicator opens a Recharts longitudinal line chart with shaded normal reference band and yellow rising-trend alert banner if triggered.
     - **在吃什么药**: split into `每日定时服药` (brand + generic name, dosage, today's morning/noon/evening check-in toggles, 7-day adherence %) and `必要时服用 (PRN)` (excluded from daily checklist).
  3. **Elder Large-Font + TTS Mode**: When `elderMode` is ON, increase base typography scale (`>= 18px`), boost contrast, and show `🔊 念给我听` buttons using `speechService.ts` (`zh-CN`, rate `0.85`, play/stop toggle) to read today's medication schedule or abnormal lab summary.
- **DoD**: All 4 seeded pouches render cleanly; tapping Dad's `空腹血糖` displays 3-point cross-hospital chart with rising-trend banner; TTS plays and stops with 0 console errors.

### M4: 3-Layer Deterministic Rules Engine & 30-Case Verification Script
- **Files**: `src/engine/labEvaluator.ts`, `src/engine/trendAnalyzer.ts`, `src/engine/cdssChecker.ts`, `src/engine/snapshotBuilder.ts`, `scripts/verify_rules.mjs`.
- **Requirements**:
  1. `labEvaluator.ts`: normalize `rawName` via `labReferenceDb.json` aliases; select sex/age-stratified range; return `unknown` when unmapped/no range; BMI returns number only; evaluate `low`, `normal`, `high`, `red_flag`.
  2. `trendAnalyzer.ts`: group normalized lab items by `canonicalId`, sort by date, detect `rising_toward_limit` when last >=3 points strictly increase and latest value is within 10% of upper limit (or rise exceeds 25% of reference span), even if latest status is still `normal`.
  3. `cdssChecker.ts`: check candidate medication against member's active meds & allergies:
     - `duplicate_ingredient` (`critical`): any overlap in `activeIngredients` across active meds regardless of `brandName`.
     - `ddi` (`critical` | `warning`): match against `drugRulesDb.json` DDI pairs.
     - `allergy` (`critical`): candidate `allergyClass` matches member `allergies[]`.
  4. `snapshotBuilder.ts`: aggregate all 3 layers into `DeterministicSnapshot`. Wire `ShelfHome` and `PouchDetail` to consume this exact snapshot.
  5. `scripts/verify_rules.mjs`: executable Node ESM script running **30 clinical edge-case assertions** (sex-stratified hemoglobin, unknown indicator returns `unknown`, BMI has no status color, 3-hospital glucose alias normalization + rising alert, 络活喜+压氏达 duplicate block, 青霉素 allergy blocks 阿莫西林, 阿司匹林+布洛芬 DDI warning, PRN excluded from adherence, etc.).
- **DoD**: `node scripts/verify_rules.mjs` exits 0 and prints `30/30 PASS`.

### M5: Stateless AI Proxy, PII Redaction, Real VLM Capture & HITL
- **Files**: `api/ai-proxy.ts`, `src/services/aiClient.ts`, `src/components/PiiRedactCanvas.tsx`, `src/pages/CaptureFlow.tsx`.
- **Requirements**:
  1. Implement `api/ai-proxy.ts` compatible with Vercel Edge / Cloudflare Workers. Read `DOUBAO_API_KEY` (or OpenAI-compatible VLM/LLM env vars) from server env; enforce daily per-device (10/day) and global (200/day) caps unless BYOK headers are provided.
  2. Implement `CaptureFlow.tsx`: member pouch selector + camera/file upload (`<input accept="image/*" capture="environment">`) + `PiiRedactCanvas.tsx` (touch/mouse black-bar brush to mask name/ID/hospital number before upload, plus undo/reset).
  3. Send masked compressed image to `vision_extract`. Route response into **HITL Verification Screen**:
     - Editable form pre-filled with extracted JSON; fields listed in `lowConfidenceFields` or `null` render with yellow highlight border and empty value.
     - For `drug_box`, run `cdssChecker.ts` live on the HITL screen; if any `critical` or `warning` alert triggers, render a prominent full-width red/amber safety alert banner BEFORE the save button.
  4. Place 2 clearly badged (`演示样例`) one-tap demo buttons at top of `CaptureFlow`:
     - Demo 1: Simulated scan of `压氏达` into Dad's pouch -> immediately triggers red `duplicate_ingredient` (`氨氯地平`) block.
     - Demo 2: Simulated scan of cross-hospital lab report into Dad's pouch -> immediately triggers `rising_toward_limit` trend alert.
  5. On real-capture network/key/429 error, display clear Chinese error message + `转为手动录入` button (never silently load demo data).
- **DoD**: Real image upload flows through PII mask -> proxy -> HITL -> IndexedDB persistence; both one-tap demo buttons trigger exact CDSS/trend alerts within 3s.

### M6: Local RAG Retriever & Dual-Mode SSE AI Assistant
- **Files**: `src/engine/ragRetriever.ts`, `src/components/AiAssistantDrawer.tsx`.
- **Requirements**:
  1. Implement `ragRetriever.ts`: filter `guidelineRagDb.json` by member age group (`child < 14`, `elder >= 60`, `adult` otherwise, plus `all`); expand query with medical aliases; score deterministically via keyword/BM25 weighting; return Top 3 snippets with scores.
  2. Implement `AiAssistantDrawer.tsx` accessible from `PouchDetail`:
     - **Mode A (`解读当前档案袋`)**: sends current member's `DeterministicSnapshot` + Top 3 RAG snippets to `chat_stream`; streams plain-language explanation of abnormal items/trends, safety alerts, and **3 specific questions to ask the doctor at the next visit**.
     - **Mode B (`循证健康问答`)**: user input + quick chips -> runs `ragRetriever` -> streams grounded answer.
  3. Beneath every assistant message, render 2 collapsible provenance panels: `查看参考指南原文（白名单）` (showing `sourceName`, `title`, `content`) and `查看本次解读依据的档案快照`.
- **DoD**: SSE streams token-by-token without UI jank; provenance panels expand to show exact matched guidelines and snapshot items; missing key/rate limit displays graceful error message.

### M7: `HospitalHub` View (30s Patient Summary PNG, ICE Card & AES-GCM Backup)
- **Files**: `src/pages/HospitalHub.tsx`, `src/components/IceCardOverlay.tsx`, `src/engine/cryptoBackup.ts`.
- **Requirements**:
  1. **30-Second Patient Summary (`复诊一页纸`)**: member switcher + clean clinical single-column card (name/age/sex, red-background allergy banner, chronic conditions, active regular meds with generic+brand+dosage, recent abnormal/rising labs). Include `一键保存高清长图` button using `html-to-image` (`toPng`, `pixelRatio: 2`) for instant download/share.
  2. **Offline Full-Screen `IceCardOverlay.tsx`**: high-contrast red/white full-screen card showing blood type, allergies, chronic conditions, high-risk active meds, and one-tap `tel:` emergency contact button.
  3. **Encrypted Backup/Share (`cryptoBackup.ts`)**: PBKDF2 + AES-GCM encryption using user-entered 4–8 char passphrase; export single pouch or all pouches as `.medipouch.json`; import with passphrase validation and non-destructive merge into IndexedDB.
  4. **BYOK Settings Panel (compact modal inside `HospitalHub`)**: allow user to save/clear personal `byokApiKey`, `byokBaseUrl`, `byokModel` in `appSettings`.
- **DoD**: Exported Patient Summary PNG renders cleanly without clipping; ICE card opens offline; encrypted single-pouch export restores 100% identically after DB clear (wrong passphrase shows explicit error).

### M8: PWA/Capacitor Packaging & Dual Automated Verification
- **Files**: `public/manifest.json`, `vite.config.ts` (PWA plugin), `capacitor.config.ts`, `scripts/ui_probe.mjs`, `PROGRESS.md`.
- **Requirements**:
  1. Configure PWA (`manifest.json`, icons, `vite-plugin-pwa` offline precaching) and Capacitor (`appId: 'com.medipouch.app'`, `appName: '家医袋'`, `webDir: 'dist'`). Verify `npm run build` produces clean `dist/`.
  2. Implement `scripts/ui_probe.mjs` using Playwright against local preview server at `390×844` and `1280×800`:
     - Visit all 4 primary views (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`) and trigger Demo 1 (duplicate drug alert) + Patient Summary view.
     - Assert `consoleErrors === 0` and `pageErrors === 0`.
     - Assert `scrollWidth <= innerWidth` on every view.
     - Print exact `getBoundingClientRect().top` of the first pouch card on `ShelfHome` (assert `<= 220`).
     - Save 390px screenshots to `artifacts/probe/` for inspection.
  3. Execute both `node scripts/verify_rules.mjs` and `node scripts/ui_probe.mjs`, and record final pass metrics in `PROGRESS.md`.
- **DoD**: `npm run build` succeeds, `verify_rules.mjs` prints `30/30 PASS`, and `ui_probe.mjs` prints `0 console errors`, `0 horizontal overflow`, and `firstPouchTop <= 220`.