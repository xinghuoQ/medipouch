# TRAE Engineering Specification: MediPouch V3 Upgrade

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this V3 upgrade specification inside TRAE on top of the existing V2 codebase.
**Audience**: This document is a strict machine-executable engineering spec for TRAE. Follow all constraints, schema migrations, file paths, TypeScript contracts, and module acceptance gates verbatim.

---

## 1. Execution Protocol & Hard Constraints

1. **Module-by-Module Execution**: Implement ONLY the module requested (`V3-M0` through `V3-M6`), or execute sequentially if asked to run all V3 modules.
2. **5-Line Pre-Edit Gate**: Before modifying or creating more than 20 lines of code, output a maximum 5-line plan listing: (a) files to create/edit, (b) exact changes, (c) untouched modules. Wait for user confirmation (`确认`) before writing code.
3. **Architecture & Layout Invariants**:
   - Keep `Local-First` IndexedDB (Dexie.js) + single stateless `/api/ai-proxy` Node FunctionWeb architecture. Zero cloud DB or login walls.
   - Keep strictly **4 primary views** (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`) and **3 bottom tabs** (`档案架`, `拍一张`, `去医院`).
   - Preserve `390×844` mobile baseline: `overflow-x === 0`, `pb-28` bottom clearance, `>= 44px` touch targets, `firstPouchTop <= 220`, desktop `>= 1024px` split-pane inspector intact.
4. **Medical Safety Invariants**:
   - **Never build a prescription dosage calculator** (especially for pediatrics). Pediatric antipyretic guard strictly enforces **minimum cooldown intervals & 24h max-frequency safety locks** + authoritative red-flag triage checklists.
   - All pediatric cooldown alerts, dietary contraindications, and lab flags MUST be computed deterministically in `src/engine/` before passing `DeterministicSnapshot` to any LLM.
   - Missing or unreadable PDF fields MUST remain empty (`null`) with yellow highlight in HITL for mandatory human verification.
5. **Safe Dexie Migration**: Increment Dexie schema version cleanly (e.g., `version(2).stores(...)`) with non-destructive upgrade logic so existing IndexedDB records never crash or wipe on reload.
6. **Evidence-Based Acceptance**: Never claim completion without running `npm run build`, `node scripts/verify_rules.mjs` (`38/38 PASS`), and `node scripts/ui_probe.mjs`, reporting exact stdout and updating `PROGRESS.md`.

---

## 2. Target Files to Add / Modify

```text
/
├── api/
│   └── ai-proxy.ts                      # Extend to support batch PDF text/multi-image lab extraction
├── scripts/
│   ├── verify_rules.mjs                 # Expand from 30 to 38 deterministic clinical assertions
│   └── ui_probe.mjs                     # Remove elder-font assertions; add V3 pediatric/lookup/symptom probes
├── src/
│   ├── data/
│   │   ├── drugRulesDb.json             # Add dietaryWarnings[], feverMedClass, usageSummary to drugs
│   │   └── demoSeed.ts                  # Add surgeries, transfusions, statin dietary warning, baby vaccines/symptoms/fever logs
│   ├── db/
│   │   └── dexieDb.ts                   # Bump schema version; add symptoms, vaccines, feverMedLogs tables
│   ├── engine/
│   │   ├── pediatricGuard.ts            # NEW: Dual antipyretic cooldown/24h lock + red-flag rules
│   │   ├── pdfReportParser.ts           # NEW: pdfjs-dist local text/canvas extraction + PII regex redaction
│   │   ├── cdssChecker.ts               # Extend: aggregate active medication dietaryWarnings[]
│   │   └── snapshotBuilder.ts           # Extend: include surgeries, transfusions, 7d symptoms, dietaryWarnings, pediatric status
│   ├── components/
│   │   ├── KnowledgeLookupModal.tsx     # NEW: Dual-tab Drug Leaflet & Guideline Lookup drawer with live family conflict check
│   │   ├── PediatricPanel.tsx           # NEW: Antipyretic timer + EPI Vaccine Book + Height/Weight growth chart
│   │   └── IceCardOverlay.tsx           # Extend: display surgeries & transfusions
│   └── pages/
│       ├── ShelfHome.tsx                # Remove 大字 toggle; add 📖 查药/指南 button; show baby next vaccine countdown badge
│       ├── PouchDetail.tsx              # Remove 大字 mode; add Timeline|Symptoms toggle, PediatricPanel (<14), Senior Dietary Card (>=60)
│       ├── CaptureFlow.tsx              # Extend: .pdf upload + local PII preview + batch lab HITL
│       └── HospitalHub.tsx              # Extend: surgeries, transfusions, 7d symptom summary in Patient Summary PNG
└── PROGRESS.md
```

---

## 3. Extended TypeScript Contracts

```ts
// Additions to MemberPouch
export interface MemberPouchV3 extends MemberPouch {
  surgeries: string[];            // e.g. ["2019年 腹腔镜胆囊切除术"]
  transfusions: string[];         // e.g. ["无输血史"] or ["2018年 术中输注红细胞 2U"]
}

export interface SymptomRecord {
  id: string;
  memberId: string;
  recordedAt: string;             // ISO timestamp
  symptomName: string;            // e.g. "发热", "晨起头胀", "干咳"
  severity: number;               // integer 1..10
  temperature?: number;           // °C, optional
  trigger?: string;               // e.g. "受凉", "餐后", "劳累"
  note?: string;
}

export interface VaccineRecord {
  id: string;
  memberId: string;
  vaccineName: string;            // e.g. "白破疫苗", "流感疫苗（四价）"
  doseLabel: string;              // e.g. "第4剂", "年度接种"
  dueDate: string;                // YYYY-MM-DD
  completedDate?: string;         // YYYY-MM-DD
  status: 'done' | 'upcoming';
}

export type FeverMedClass = 'ibuprofen' | 'acetaminophen';

export interface FeverMedLog {
  id: string;
  memberId: string;
  medClass: FeverMedClass;
  medName: string;                // e.g. "美林（布洛芬混悬液）"
  takenAt: string;                // ISO timestamp
  note?: string;
}

export interface AntipyreticGuardStatus {
  medClass: FeverMedClass;
  minIntervalHours: number;       // 6 for ibuprofen, 4 for acetaminophen
  maxDosesPer24h: number;         // 4 for both
  dosesLast24h: number;
  lastTakenAt: string | null;
  nextSafeAt: string | null;
  remainingCooldownMinutes: number;
  canTakeNow: boolean;
  blockReason: 'cooldown' | 'max_24h_reached' | null;
}

export interface DietaryWarningItem {
  drugName: string;
  genericName: string;
  warning: string;                // e.g. "服药期间忌食西柚及西柚汁"
  severity: 'critical' | 'warning';
}

// Additions to DrugRule in drugRulesDb.json
export interface DrugRuleV3 {
  genericName: string;
  brandNames: string[];
  activeIngredients: string[];
  allergyClass?: string;
  defaultDosage: string;
  defaultFrequency: string;
  usageSummary: string;           // Plain-language leaflet summary
  dietaryWarnings: string[];      // e.g. ["忌西柚/西柚汁", "服药及停药7天内严禁饮酒"]
  feverMedClass?: FeverMedClass;
}
```

### Proxy API Extension (`POST /api/ai-proxy`)
- Add `action: "pdf_lab_extract"`:
  - Request: `{ action: "pdf_lab_extract", redactedText?: string, pageImagesBase64?: string[] }`
  - Response `200 JSON`: `{ hospital: string | null, testDate: string | null, title: string | null, items: Array<{ rawName: string, value: number | null, unit: string, refLow: number | null, refHigh: number | null }>, lowConfidenceIndices: number[] }`
  - Prompt requirement: Extract all lab rows strictly from provided text/images; never fabricate missing numeric values (`null` if unclear).

---

## 4. V3 Modular Build Plan (`V3-M0` – `V3-M6`)

### V3-M0: Remove Elder Large-Font (`大字`) Feature Cleanly
- **Files**: `src/pages/ShelfHome.tsx`, `src/pages/PouchDetail.tsx`, `src/db/dexieDb.ts`, `src/index.css` (or App root).
- **Requirements**:
  1. Remove the `大字` toggle button from `ShelfHome.tsx` top bar and any `elderMode` font-scaling classes/CSS across the app.
  2. Remove `elderMode` state management from App context/settings while **keeping** `speechService.ts` (`🔊 念给我听` voice readout button on medication & dietary warning cards).
  3. Confirm top bar of `ShelfHome.tsx` cleanly accommodates `📖 查药/指南`, `⚙️` settings icon, and `+ 新建档案袋` at `390px` without wrapping or overflow.
- **DoD**: `npm run build` exits 0; zero occurrences of `大字` toggle in UI.

### V3-M1: Dexie Schema Migration & Enriched Medical Data Assets
- **Files**: `src/db/dexieDb.ts`, `src/data/drugRulesDb.json`, `src/data/demoSeed.ts`.
- **Requirements**:
  1. Bump Dexie schema version and add stores: `symptoms: 'id, memberId, recordedAt'`, `vaccines: 'id, memberId, dueDate, status'`, `feverMedLogs: 'id, memberId, medClass, takenAt'`. Ensure existing members seamlessly default `surgeries: []` and `transfusions: []`.
  2. Enrich `drugRulesDb.json` (80+ drugs): add `usageSummary`, `dietaryWarnings[]` (cover statins/西柚, cephalosporins & metronidazole/7天禁酒, aspirin & NSAIDs/餐后服用防伤胃, antihypertensives/缓慢起身防体位性低血压, tetracycline & quinolones/避开牛奶钙片), and `feverMedClass` on ibuprofen & acetaminophen drugs.
  3. Update `demoSeed.ts` (idempotently enrich seeded members if missing new tables):
     - **爸爸 (62M)**: `surgeries: ["2019年 腹腔镜胆囊切除术"]`, `transfusions: ["无输血史"]`; add active `立普妥（阿托伐他汀钙片）` or ensure at least one active medication carries a clear `dietaryWarnings` (`服药期间忌食西柚及西柚汁`) + `缓慢起身防体位性低血压`.
     - **宝宝 (6F)**: `surgeries: ["无手术史"]`, `transfusions: ["无输血史"]`; seed 3 EPI vaccines (2 `done`, 1 `upcoming` due in 7 days from seed date), 1 recent fever `SymptomRecord` (`38.6°C`), 1 `FeverMedLog` (ibuprofen taken 2 hours ago so cooldown timer is visibly active), and 3 pediatric height/weight `vitals` points for growth chart.
- **DoD**: Reloading over an existing V2 IndexedDB upgrades smoothly with 0 console errors and populates V3 tables without duplicating V2 records.

### V3-M2: Pediatric Guardian Suite (Priority 1 — Auto-Activated for `age < 14`)
- **Files**: `src/engine/pediatricGuard.ts`, `src/components/PediatricPanel.tsx`, `src/pages/PouchDetail.tsx`, `src/pages/ShelfHome.tsx`.
- **Requirements**:
  1. Implement `pediatricGuard.ts` pure functions:
     - `evaluateAntipyreticGuard(logs: FeverMedLog[], medClass: FeverMedClass, nowIso: string): AntipyreticGuardStatus`
     - Rules: `ibuprofen` min interval = `6h`, max 24h doses = `4`; `acetaminophen` min interval = `4h`, max 24h doses = `4`.
     - Return exact `remainingCooldownMinutes`, `dosesLast24h`, `canTakeNow`, and `blockReason` (`'cooldown'` | `'max_24h_reached'` | `null`).
  2. Render `PediatricPanel.tsx` automatically inside `PouchDetail.tsx` when `memberAge < 14`:
     - **Dual Antipyretic Cooldown Card** (top of `在吃什么药` tab): live status for 布洛芬 (6h) & 对乙酰氨基酚 (4h) with remaining cooldown countdown and 24h count (`x/4 次`). Clicking「记录服药」during cooldown or when `dosesLast24h >= 4` triggers a prominent **red overdose-prevention block modal** (explicitly states remaining wait time and warns against stacking same-ingredient combo cold meds).
     - **Collapsible Pediatric High-Fever Red-Flag Checklist**: static vetted triage cues (`<3个月发热≥38℃`, `高热惊厥/抽搐`, `精神萎靡/嗜睡难以唤醒`, `呼吸急促/三凹征`, `皮疹压之不褪色`, `持续高热超72小时`).
     - **EPI Vaccination Book**: list `done` vs `upcoming` vaccines, one-tap mark as done, add custom vaccine.
     - **Growth Curve Card**: Recharts height (cm) / weight (kg) trend chart inside `体检与指标` tab with quick-add button.
  3. In `ShelfHome.tsx`: for pediatric pouches with an `upcoming` vaccine, render a crisp countdown badge on the pouch cover (e.g., `💉 7天后打疫苗`).
- **DoD**: Opening 宝宝 pouch auto-displays pediatric guard with active ibuprofen cooldown countdown; attempting to log ibuprofen during cooldown triggers red block modal; marking vaccine done updates home shelf badge immediately.

### V3-M3: Interactive Drug Leaflet & Medical Guideline Lookup Drawer (Priority 2)
- **Files**: `src/components/KnowledgeLookupModal.tsx`, `src/pages/ShelfHome.tsx`, `src/pages/PouchDetail.tsx`.
- **Requirements**:
  1. Add compact `📖 查药/指南` trigger button in `ShelfHome` top bar and `PouchDetail` header.
  2. Implement `KnowledgeLookupModal.tsx` with 2 tabs:
     - **Tab 1 — 常用药说明书 (`drugRulesDb.json`, 80+ drugs)**:
       - Instant search by brand name, generic name, or active ingredient + category filter chips (降压/降糖/降脂/解热镇痛/抗生素/胃药等).
       - Detail view displays structured plain-language leaflet: 通用名、常见商品名、核心活性成分、参考用法说明、**饮食与行为禁忌（琥珀色高亮）**、所属过敏大类。
       - **Killer Interactive Action**: Member selector + **`一键核对：能不能给 [爸爸/妈妈/宝宝] 吃？`** button -> runs `cdssChecker.ts` live against that member's active meds & allergies and displays instant green「未发现与当前在服药/过敏史冲突」or red「拦截警告」card with exact reason.
     - **Tab 2 — 医学指南库 (`guidelineRagDb.json`, 60+ guidelines)**:
       - Search + population filter (`全部` / `长辈` / `成人` / `儿童`).
       - Expandable full guideline text with authoritative `sourceName` badge.
       - One-tap **`结合家人档案问 AI`** button that opens `AiAssistantDrawer` prefilled with that guideline topic.
- **DoD**: Search filters instantaneously (<50ms); clicking「一键核对」for `压氏达` against 爸爸 shows red `氨氯地平` duplicate alert; checking `阿莫西林` against 宝宝 shows red `青霉素类` allergy alert.

### V3-M4: Surgeries/Transfusions, Symptom Diary & Senior Dietary Warnings
- **Files**: `src/pages/PouchDetail.tsx`, `src/engine/cdssChecker.ts`, `src/engine/snapshotBuilder.ts`, `src/pages/HospitalHub.tsx`, `src/components/IceCardOverlay.tsx`, `src/services/speechService.ts`.
- **Requirements**:
  1. **Surgeries & Transfusions**: Add editable fields in Member create/edit modal; display clearly in `HospitalHub` Patient Summary card and `IceCardOverlay` (critical for ER/pre-op).
  2. **Symptom Diary**: Inside `PouchDetail` `看病时间轴` tab, add segmented switcher `就诊记录 | 症状日记`. Quick-add form captures `symptomName`, `severity` (1–10 slider), optional `temperature`, `trigger`, `note`. Include recent 7-day symptoms in `DeterministicSnapshot` and Patient Summary card.
  3. **Senior Dietary & Behavioral Contraindications**:
     - Add `collectDietaryWarnings(activeMeds, drugRulesDb): DietaryWarningItem[]` in `cdssChecker.ts` and attach to `DeterministicSnapshot`.
     - For `age >= 60` pouches, pin an amber **`⚠️ 长辈服药饮食与行为禁忌`** summary card at the top of `在吃什么药` tab (e.g., `立普妥：忌西柚及西柚汁`; `络活喜：起床缓慢防头晕`).
     - Update `speechService.ts` (`🔊 念给我听`) so reading today's meds also reads out active dietary/behavioral warnings in slow Chinese (`rate: 0.85`).
- **DoD**: 爸爸 pouch displays pinned dietary warnings card and reads them aloud via TTS; Patient Summary PNG & ICE card include surgeries, transfusions, and recent symptoms.

### V3-M5: Electronic Physical Exam PDF Full-Report Parser
- **Files**: `package.json` (`pdfjs-dist`), `src/engine/pdfReportParser.ts`, `src/pages/CaptureFlow.tsx`, `api/ai-proxy.ts`.
- **Requirements**:
  1. Install `pdfjs-dist` and implement `pdfReportParser.ts`:
     - Extract text layer from uploaded `.pdf` locally in browser.
     - If extracted text length < 40 chars (scanned PDF), automatically render first 2 pages onto offscreen canvas and export compressed JPEG Base64.
     - Run client-side PII regex redaction on extracted text (`身份证号`, `11位手机号`, `姓名：xxx`, `住院号/体检号`) and display a **脱敏预览确认区** before uploading.
  2. Update `CaptureFlow.tsx` file picker to accept `image/*,application/pdf` with clear label `拍照 / 上传化验单或体检 PDF`.
  3. Extend `api/ai-proxy.ts` with `action: "pdf_lab_extract"` to batch-extract multiple lab items from the redacted PDF text or rendered pages, then feed into `labEvaluator` + `trendAnalyzer` and open the multi-item **HITL Verification Screen** (editable rows, yellow highlight on `null` values, one-tap save into `labRecords`).
- **DoD**: Uploading a text-based or scanned `.pdf` runs local extraction + PII redaction preview without crashing; missing key/offline shows explicit Chinese error with manual entry fallback.

### V3-M6: Expanded Verification (`38/38`) & Redeployment
- **Files**: `scripts/verify_rules.mjs`, `scripts/ui_probe.mjs`, `PROGRESS.md`.
- **Requirements**:
  1. Expand `scripts/verify_rules.mjs` with **8 new deterministic assertions** (total **38/38 PASS**):
     - `31` Ibuprofen taken 2h ago -> `canTakeNow=false`, `blockReason='cooldown'`, `remainingCooldownMinutes=240`.
     - `32` Ibuprofen taken 6.5h ago -> `canTakeNow=true`.
     - `33` Acetaminophen taken 4 times in 24h (even if >4h since last) -> `canTakeNow=false`, `blockReason='max_24h_reached'`.
     - `34` Acetaminophen taken 4.5h ago (2 doses in 24h) -> `canTakeNow=true`.
     - `35` `collectDietaryWarnings` returns `忌西柚` for active statin and `禁酒` for active cephalosporin.
     - `36` `buildMemberSnapshot` includes `surgeries`, `transfusions`, and `dietaryWarnings` for Dad.
     - `37` `buildMemberSnapshot` includes recent 7-day `symptoms` summary and excludes symptoms older than 7 days.
     - `38` `pdfReportParser` PII regex redacts 18-digit ID card, 11-digit phone, and `姓名：张三`.
  2. Update `scripts/ui_probe.mjs` to verify: zero `大字` toggle on `ShelfHome`, `📖 查药/指南` drawer opens and live conflict check works, 宝宝 pediatric panel & cooldown card render, 爸爸 dietary warnings & symptom diary tab render, `390×844` zero horizontal overflow, `firstPouchTop <= 220`, `consoleErrors === 0`, `pageErrors === 0`.
  3. Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/ui_probe.mjs`, update `PROGRESS.md`, and redeploy to TRAE FunctionWeb.
- **DoD**: Build 0 errors, `38/38 PASS`, UI probe all PASS, live TRAE site redeployed and updated screenshots saved to `artifacts/probe/`.
