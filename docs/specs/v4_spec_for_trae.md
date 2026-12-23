# TRAE Engineering Specification: MediPouch V4 Upgrade

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this V4 upgrade specification inside TRAE on top of the existing V3 codebase.
**Audience**: This document is a strict, machine-executable engineering specification for TRAE. Follow all constraints, schema migrations, seed upgrades, file paths, TypeScript contracts, and module acceptance gates verbatim.

## 1. Execution Protocol & Hard Constraints

1. **Module-by-Module Execution**: Implement ONLY the module requested (`V4-M1` through `V4-M5`), or execute sequentially if asked to run all V4 modules.
2. **5-Line Pre-Edit Gate**: Before modifying or creating more than 20 lines of code, output a maximum 5-line plan listing: (a) files to create/edit, (b) exact changes, (c) untouched modules. Wait for user confirmation (`确认`) before writing code.
3. **Architecture & Layout Invariants**:
   - Keep `Local-First` IndexedDB (Dexie.js) + single stateless `/api/ai-proxy` Node FunctionWeb architecture. Zero cloud DB or login walls.
   - Keep strictly **4 primary views** (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`) and **3 bottom tabs** (`档案架`, `拍一张`, `去医院`).
   - Preserve `390×844` mobile baseline: `overflow-x === 0`, `pb-28` bottom clearance, `>= 44px` touch targets, `firstPouchTop <= 220`, and desktop `>= 1024px` split-pane inspector intact.
   - Keep `大字` mode removed; keep TTS voice readout (`🔊 念给我听`) intact and enhanced for senior pouches.
4. **Medical Safety Invariants**:
   - Never build a prescription dosage calculator. Keep pediatric antipyretic guard strictly as cooldown-interval & 24h max-frequency safety locks plus authoritative red-flag triage checklists.
   - Every clinical summary item in 《复诊病情摘要》 and every imported medication safety alert MUST be computed deterministically in `src/engine/` from IndexedDB records—never fabricated by an LLM.
   - All imported records from 国家医保局「连续用药管理」screenshots MUST pass through human-in-the-loop (HITL) verification before saving to IndexedDB.
5. **Non-Destructive Seed & Schema Upgrade**:
   - Bump Dexie schema version cleanly (`version(3).stores(...)`) and introduce `SEED_VERSION = 'v4.0'` idempotent migration so existing V3 IndexedDB users automatically receive the new `奶奶` pouch and enriched family records without losing any user-created records or crashing on reload.
6. **Evidence-Based Acceptance**: Never claim completion without running `npm run build`, `node scripts/verify_rules.mjs` (`44/44 PASS`), and `node scripts/ui_probe.mjs`, reporting exact stdout and updating `PROGRESS.md`.

## 2. Target Files to Add / Modify

```text
/
├── api/
│   └── ai-proxy.ts                      # Add action: "medicare_history_extract" for 国家医保局 screenshots
├── scripts/
│   ├── verify_rules.mjs                 # Expand from 38 to 44 deterministic clinical assertions
│   └── ui_probe.mjs                     # Verify 5 pouches, 8-module Patient Summary, 4 UI fixes, 医保 import UI
├── src/
│   ├── data/
│   │   ├── drugRulesDb.json             # Ensure rules & dietaryWarnings for 奶奶/妈妈/我新增药物
│   │   └── demoSeed.ts                  # Upgrade to 5-member rich family dataset (add 奶奶 78F + enrich 爸爸/妈妈/宝宝/我)
│   ├── db/
│   │   └── dexieDb.ts                   # Bump schema version; add followUpPhotos & medication efficacyNote/course support
│   ├── engine/
│   │   ├── cdssChecker.ts               # Support batch CDSS check for imported 医保 medications + bleeding/fall senior flags
│   │   └── snapshotBuilder.ts           # Build structured 8-module ClinicalFollowUpSummary payload
│   ├── components/
│   │   ├── KnowledgeLookupModal.tsx     # Fix duplicate 📖 emoji & 医学指南库 member row padding
│   │   ├── DermBodyMapSvg.tsx           # NEW: Clean interactive SVG face/body region selector for dermatology follow-up
│   │   └── FollowUpSummaryCard.tsx      # NEW: 8-module clinical 《复诊病情摘要》 card (通用/儿科/皮肤科) + PNG export
│   └── pages/
│       ├── ShelfHome.tsx                # Add 查药 text label; show 老人专属 & 儿童专属 cover badges; 5-pouch grid; settings reset seed
│       ├── PouchDetail.tsx              # Editable medication efficacyNote; reinforce Senior (>=60) & Pediatric (<14) panels
│       ├── CaptureFlow.tsx              # Add 国家医保局「连续用药管理」截图批量导入 + HITL batch review & CDSS check
│       └── HospitalHub.tsx              # Replace old Patient Summary with 8-module FollowUpSummaryCard + scene switcher
└── PROGRESS.md
```

## 3. Extended TypeScript Contracts

```ts
// Additions to MedicationRecord
export interface MedicationRecordV4 extends MedicationRecord {
  startDate?: string;              // YYYY-MM-DD
  course?: string;                 // e.g. "长期维持", "14天疗程", "按需退热"
  efficacyNote?: string;           // e.g. "LDL-C 由 3.4 降至 1.72，无肌肉酸痛"
  sourceType?: 'manual' | 'ocr_box' | 'medicare_import';
}

// 3-stage follow-up photo comparison (stored locally in IndexedDB)
export type FollowUpPhotoStage = 'before' | 'during' | 'current';

export interface FollowUpPhoto {
  id: string;
  memberId: string;
  stage: FollowUpPhotoStage;
  takenDate: string;               // YYYY-MM-DD
  dataUrl: string;                 // Client-compressed JPEG DataURL (<= 300KB)
  caption?: string;
}

export type FollowUpScene = 'general' | 'pediatric' | 'dermatology';

export interface FollowUpAppealState {
  memberId: string;
  scene: FollowUpScene;
  chiefComplaintOverride?: string;
  dermRegions?: string[];          // e.g. ["额头", "双颊", "鼻翼"]
  dermSymptoms?: string[];         // e.g. ["泛红", "脱屑", "瘙痒"]
  selectedAppeals: string[];       // e.g. ["评估当前疗效", "咨询能否减停药"]
  customAppeal?: string;
}

// 国家医保局「连续用药管理」screenshot batch extraction contract
export interface MedicareImportedDrug {
  name: string;
  spec: string;                    // e.g. "10mg*6片"
  quantity: string;                // e.g. "1盒" or "105g"
  insuranceClass?: string;         // e.g. "甲类" | "乙类" | ""
  unitPrice: number | null;
}

export interface MedicareImportedVisit {
  date: string;                    // YYYY-MM-DD
  hospital: string;
  department: string;
  visitType: string;               // e.g. "门诊"
  drugs: MedicareImportedDrug[];
}
```

### Proxy API Extension (`POST /api/ai-proxy`)
- Add `action: "medicare_history_extract"`:
  - Request: `{ action: "medicare_history_extract", imageBase64: string }`
  - Response `200 JSON`: `{ sourceLabel: "国家医保局·连续用药管理", year: string | null, visits: MedicareImportedVisit[], lowConfidenceFields: string[] }`
  - Prompt requirement: Extract each timeline block (date, hospital, department, visitType, drug list with name/spec/quantity/insuranceClass/unitPrice) strictly from the screenshot. Support both Western medicines and TCM herbs/patent medicines. Never fabricate missing values (`null` or `""` if unreadable).

## 4. V4 Modular Build Plan (`V4-M1` – `V4-M5`)

### V4-M1: 5-Member Rich Family Dataset (Add 奶奶 78F + Full Senior & Pediatric Enrichment)
- **Files**: `src/db/dexieDb.ts`, `src/data/drugRulesDb.json`, `src/data/demoSeed.ts`, `src/pages/ShelfHome.tsx`.
- **Requirements**:
  1. **Dexie Schema Migration (`version(3)`)**:
     - Add table `followUpPhotos: 'id, memberId, stage, takenDate'`.
     - Add optional fields `startDate`, `course`, `efficacyNote`, `sourceType` to medication records (backward-compatible).
     - Implement `SEED_VERSION = 'v4.0'` idempotent upgrade in `demoSeed.ts`: when upgrading from V3, insert `奶奶` and upsert missing V4 demo records for `爸爸`, `妈妈`, `宝宝`, `我` by stable deterministic IDs (`seed-v4-*`) so user-added records are never overwritten or duplicated.
     - Add a `恢复默认示例家庭数据` button inside the Home `⚙️` settings drawer (with confirmation prompt) to cleanly re-seed the 5-member dataset for demos/testing.
  2. **Ensure `drugRulesDb.json` covers all V4 seeded drugs** with accurate `activeIngredients`, `allergyClass`, `usageSummary`, and `dietaryWarnings[]`:
     - Add/verify: `阿司匹林肠溶片（拜阿司匹灵）`, `硫酸氢氯吡格雷片（波立维）`, `瑞舒伐他汀钙片（可定）`, `碳酸钙D3片（钙尔奇D）`, `左甲状腺素钠片（优甲乐）`, `氯雷他定片`, `他克莫司软膏`, `海盐水鼻喷雾剂`.
  3. **Enrich 5 Family Pouches in `demoSeed.ts` (Three-Generation Family)**:
     - **奶奶（78岁 · 女 — 高龄慢病核心展示，老人专属全开）**:
       - `bloodType`: `'B型'`, `allergies`: `['头孢类抗生素']`
       - `chronicConditions`: `['冠心病（支架术后）', '2型糖尿病', '骨质疏松症', '阵发性房颤']`
       - `surgeries`: `['2021年 冠状动脉支架植入术（前降支 1 枚）', '2023年 右眼白内障超声乳化联合人工晶体植入术']`
       - `transfusions`: `['2021年 心脏介入围术期备血，未实际输血']`
       - **5 Active Medications** (each with `startDate`, `course`, `efficacyNote`):
         - `拜阿司匹灵（阿司匹林肠溶片）` 100mg qd（`efficacyNote`: `"支架术后规律抗栓，近3月无胸痛，偶有刷牙牙龈轻度出血"`）
         - `波立维（硫酸氢氯吡格雷片）` 75mg qd（`efficacyNote`: `"联用耐受良好，无皮下大片瘀斑"`）
         - `可定（瑞舒伐他汀钙片）` 10mg qn（`efficacyNote`: `"LDL-C 由 3.40 降至 1.72 mmol/L，无肌肉酸痛"`）
         - `二甲双胍缓释片` 500mg bid（`efficacyNote`: `"空腹血糖稳定在 6.5 左右，餐后偶波动"`）
         - `钙尔奇D（碳酸钙D3片）` 600mg qd（`efficacyNote`: `"规律补钙，夜间小腿抽筋明显减少"`）
       - **4 Longitudinal Visits** (心内科支架复查、内分泌科调糖、骨科骨密度评估、眼科术后复查).
       - **Multi-Point Lab Records**: `LDL-C` 3 points (`3.40 → 2.15 → 1.72 mmol/L`), `HbA1c` 3 points (`7.8% → 7.1% → 6.8%`), `空腹血糖` (`6.6 mmol/L`), `血红蛋白` (`112 g/L`, 轻度偏低).
       - **2 Recent Symptoms (within 7 days)**: `清晨起床短暂头晕` (severity `4`, trigger `起身过快`), `夜间偶发轻微心悸` (severity `3`, trigger `睡眠欠佳`).
       - **4 Home Vitals**: recent BP & fasting glucose readings.
     - **爸爸（62岁 · 男 — 老人专属 + 跨院趋势）**:
       - Populate `efficacyNote`, `startDate`, `course` on all 4 active meds (`络活喜`, `立普妥`, `格华止`, `阿司匹林肠溶片`).
       - Expand to **4 Visits** (心内科初诊、体检中心年检、内分泌科血糖边界复查、社区医院续方).
       - Keep 3-point `空腹血糖` rising-toward-limit trend (`5.6 → 5.9 → 6.08 mmol/L`) + add `尿酸` (`452 μmol/L`, 偏高), `甘油三酯` (`2.15 mmol/L`, 偏高), and **4 Home BP Readings**.
       - Seed **2 Recent Symptoms (within 7 days)**: `晨起后颈发紧伴轻微头胀` (severity `4`, trigger `熬夜/早起未测血压`), `晚餐后轻微泛酸` (severity `2`, trigger `饮食偏油腻`).
     - **妈妈（59岁 · 女 — 甲减随访 + 皮肤科复诊演示）**:
       - `surgeries`: `['2017年 腹腔镜子宫肌瘤剔除术']`, `transfusions`: `['无输血史']`, `allergies`: `['磺胺类药物']`.
       - Active meds: `优甲乐（左甲状腺素钠片）` 50μg qd (`efficacyNote`: `"晨起空腹服用，TSH 从 6.8 逐步回落"`), `立普妥（阿托伐他汀钙片）` 10mg qn, `维生素D3软胶囊`.
       - Expand to **3 Visits** (内分泌科甲功复查、年度体检随访、皮肤科季节性面部湿疹复诊).
       - Multi-point `TSH` (`6.8 → 5.1 → 4.6 mIU/L`) + `LDL-C` (`3.85 mmol/L`, 偏高).
       - Seed **2 Recent Symptoms (within 7 days)**: `双颊及鼻翼季节性泛红脱屑伴轻度瘙痒` (severity `4`, trigger `换季干燥`), `午后轻度乏力畏寒` (severity `3`, trigger `劳累`).
     - **宝宝（6岁 · 女 — 儿童专属全功能展示）**:
       - Keep `allergies: ['青霉素类']`, `surgeries: ['无手术史']`, `transfusions: ['无输血史']`.
       - **Dual Antipyretic Logs**:
         - `美林（布洛芬混悬液）` taken **2 hours ago** (`1/4 次`, cooldown active: red lock).
         - `泰诺林（对乙酰氨基酚混悬滴剂）` taken **8 hours ago** (`1/4 次`, cooldown cleared: green ready—lets judges compare active lock vs ready state side-by-side).
       - **6 EPI Vaccines**: 4 `done` (`乙肝疫苗 第3剂`, `百白破疫苗 第4剂`, `麻腮风疫苗 第2剂`, `水痘疫苗 第1剂`) + 2 `upcoming` (`白破疫苗 第1剂` due in **7 days**, `四价流感疫苗 年度接种` due in **21 days**).
       - **6 Growth Points** (ages `3.5y`, `4.0y`, `4.5y`, `5.0y`, `5.5y`, `6.0y` with realistic height cm & weight kg for smooth Recharts growth curve).
       - **3 Visits** (本次急性上呼吸道感染发热就诊、半年前过敏性鼻炎复查、1年前支原体肺炎康复随访).
       - **3 Recent Fever Symptoms (within 7 days)** showing fever fluctuation (`38.9°C` → `37.4°C` → `38.6°C` 伴轻咳).
       - **2 Active/Care Meds**: `美林（布洛芬混悬液）` (按需退热), `生理性海盐水鼻喷雾剂` (鼻腔护理).
     - **我（22岁 · 男，PIN `1234` — 青年皮肤科/鼻炎复诊）**:
       - Seed realistic data visible after unlocking PIN `1234`: 2 visits (皮肤科脂溢性皮炎初诊、校医院全科过敏性鼻炎复查), active meds `氯雷他定片` 10mg qn + `他克莫司软膏` 外用 (with `efficacyNote`), 2 recent symptoms (`T区泛红脱屑伴轻度瘙痒`, `晨起打喷嚏流清涕`), and 1 clean annual physical lab set.
- **DoD**: All 5 pouches render cleanly with rich longitudinal records; upgrading over V3 IndexedDB adds 奶奶 and enriches existing pouches with 0 console errors.

### V4-M2: Upgrade 《复诊一页纸》 to Clinical 8-Module 《复诊病情摘要》
- **Files**: `src/engine/snapshotBuilder.ts`, `src/components/DermBodyMapSvg.tsx`, `src/components/FollowUpSummaryCard.tsx`, `src/pages/HospitalHub.tsx`, `src/pages/PouchDetail.tsx`.
- **Requirements**:
  1. **Scene Switcher** at the top of `HospitalHub` Patient Summary: `通用/慢病复诊` | `儿科复诊` | `皮肤科复诊` (auto-defaults to `儿科复诊` when `age < 14`, else `通用/慢病复诊`).
  2. **8-Module Structured Clinical Layout** (`FollowUpSummaryCard.tsx`):
     - Header: `[场景] · 复诊病情摘要` + subtitle `患者自述与结构化档案摘要 | 供接诊医生参考`.
     - **`01 / 基本信息与既往史`**: 年龄、性别、血型、确诊慢病、红色过敏史标签、手术与输血史。
     - **`02 / 当前主诉`**: Auto-generated from recent 7-day symptoms (core symptom, duration, severity `x/10`, peak temperature if present) with inline quick-edit input.
     - **`03 / 病程时间轴`**: Horizontal 5-node timeline (`初诊/发病` → `确诊` → `治疗` → `随访/调药` → `本次复诊`) populated from member's `visits` and recent symptoms.
     - **`04 / 症状分布与核心指标`** (responsive: side-by-side with `05` on wide/export canvas, clean vertical stack on narrow mobile):
       - `通用/慢病`: Key abnormal/trending lab Sparkline (e.g., 爸爸空腹血糖 `5.6→5.9→6.08`, 奶奶 LDL-C `3.4→2.15→1.72`) + abnormal badge.
       - `儿科`: Recent fever temperature curve + 24h antipyretic count/cooldown status + next EPI vaccine countdown.
       - `皮肤科`: Clean interactive `DermBodyMapSvg.tsx` (face/body region toggles: 额头/双颊/鼻翼/下颌/躯干/四肢 + manifestation chips: 泛红/脱屑/丘疹/瘙痒).
     - **`05 / 治疗记录`**: Each active/recent medication displays name, dosage/frequency, course/start date, and **`efficacyNote`（疗效及停药/不良反应反馈）** (also editable in `PouchDetail` medication edit modal).
     - **`06 / 病情照片对比`**: 3-slot comparison grid (`治疗前` | `治疗期间` | `目前状态`) supporting local image upload (client-side compressed JPEG stored in Dexie `followUpPhotos`). **Auto-hide Rule**: If the member has 0 uploaded photos, collapse/hide Module `06` completely during PNG export and print view so there are no empty placeholders; show a compact `+ 添加三阶段对比照` toggle in edit mode.
     - **`07 / 诱发因素、禁忌与日常护理`**: Aggregates recent symptom `trigger` tags + senior/medication `dietaryWarnings` + care notes.
     - **`08 / 本次复诊诉求`**: Quick multi-select chips (`评估当前疗效` / `咨询能否减停药` / `疑似药物不良反应` / `开具慢病续方` / `复查异常指标`) + custom 1-line input.
     - Footer disclaimer: `患者自述整理摘要，非正式医疗病历，不包含实际诊断结论`.
  3. **Export**: Preserve one-tap `保存高清复诊长图 (PNG)` (`html2canvas`, `scale: 2`, clean light medical card theme for instant readability on a doctor's desk).
- **DoD**: Switching among 奶奶/爸爸/宝宝/妈妈 updates all 8 modules accurately; PNG export hides empty Module `06` automatically; `390×844` has zero horizontal overflow.

### V4-M3: 国家医保局「连续用药管理」截图批量导入
- **Files**: `api/ai-proxy.ts`, `src/engine/cdssChecker.ts`, `src/pages/CaptureFlow.tsx`.
- **Requirements**:
  1. In `CaptureFlow.tsx`, add a dedicated capture mode chip **`医保用药截图`** alongside `药盒` / `化验单` / `体检 PDF`, with helper copy: `上传国家医保局「连续用药管理」页面截图，自动批量提取购药时间轴并核对用药安全`.
  2. In `api/ai-proxy.ts`, implement `action: "medicare_history_extract"` returning `MedicareImportedVisit[]`. When API key is unconfigured or request fails, return explicit Chinese error and allow manual quick-entry fallback.
  3. In `CaptureFlow.tsx` HITL verification screen for `medicare_history_extract`:
     - Display extracted visits and drugs as editable, checkable rows (with toggle per drug: `导入为当前在服` vs `仅记为历史购药`).
     - Automatically run `cdssChecker.ts` on all items toggled as `当前在服` against the target member's existing pouch (immediately surfacing red duplicate-ingredient, allergy, or dietary warnings before saving).
     - One-tap confirm writes checked visits to `visits` and medications to `medications` (`sourceType: 'medicare_import'`) in IndexedDB.
- **DoD**: Mode selector works cleanly in `CaptureFlow`; mock/live `medicare_history_extract` response renders batch HITL checklist and triggers live CDSS checks before saving.

### V4-M4: 4 UI Micro-Fixes + Senior/Pediatric Shelf Cover Reinforcement
- **Files**: `src/pages/ShelfHome.tsx`, `src/components/KnowledgeLookupModal.tsx`, `src/pages/PouchDetail.tsx`.
- **Requirements**:
  1. **Fix #1 (`ShelfHome.tsx`)**: Add compact text label `查药` next to the top-bar book icon so judges immediately recognize the Drug/Guideline lookup entry without wrapping at `390px`.
  2. **Fix #2 (`KnowledgeLookupModal.tsx`)**: Remove duplicate `📖` emoji in the drawer header (keep only the clean Lucide/SVG book icon + `常用药说明书与医学指南速查`).
  3. **Fix #3 (`KnowledgeLookupModal.tsx`)**: Add consistent horizontal padding (`px-4`) to the `家人` selector row inside the `医学指南库` tab.
  4. **Fix #4 (`demoSeed.ts` / `PouchDetail.tsx`)**: Verified by V4-M1 (爸爸 now has 2 seeded recent symptoms).
  5. **ShelfHome Cover Badges for Senior (`>=60`) & Pediatric (`<14`)**:
     - For `age >= 60` pouches (奶奶, 爸爸), display a crisp amber badge on the pouch cover: `长辈守护` + dietary warning count (e.g., `⚠️ 5项禁忌`), and ensure `PouchDetail` pins the senior dietary/behavioral warning card + slow TTS `🔊 念给我听` readout prominently.
     - For `age < 14` pouches (宝宝), display `儿童专属` + `💉 7天后打疫苗` + active cooldown pill `🌡️ 退烧药冷却中` whenever any antipyretic is in cooldown.
- **DoD**: All 4 UI issues resolved; 5 pouches render cleanly on `390×844` with `firstPouchTop <= 220` and `overflow-x === 0`.

### V4-M5: Expanded Verification (`44/44`) & Redeployment
- **Files**: `scripts/verify_rules.mjs`, `scripts/ui_probe.mjs`, `PROGRESS.md`.
- **Requirements**:
  1. Expand `scripts/verify_rules.mjs` with **6 new deterministic assertions** (total **44/44 PASS**):
     - `39` Grandma (78F) active 5-drug profile triggers expected dietary & bleeding warnings (`西柚`, `饮酒`, `出血`).
     - `40` Grandma penicillin/cephalosporin allergy check blocks `头孢克肟` with red allergy alert.
     - `41` Dual antipyretic simultaneous check for Baby: ibuprofen (2h ago) returns `canTakeNow=false` while acetaminophen (8h ago) returns `canTakeNow=true`.
     - `42` `buildFollowUpSummary` populates all 8 modules deterministically and marks `hasPhotos=false` when no follow-up photos exist.
     - `43` Default follow-up scene resolves to `'pediatric'` for `age < 14` and `'general'` for `age >= 14`.
     - `44` Batch CDSS check on imported `MedicareImportedVisit` drugs detects duplicate active ingredient (`氨氯地平`) or allergy conflict (`青霉素类`) before save.
  2. Update `scripts/ui_probe.mjs` to assert:
     - 5 pouches rendered on `ShelfHome` (including `奶奶` 78岁 with `长辈守护` badge and `宝宝` 6岁 with `儿童专属` & vaccine/cooldown badges).
     - Top bar `查药` label visible; `KnowledgeLookupModal` has no duplicate `📖` emoji.
     - `爸爸` symptom diary tab is non-empty.
     - `HospitalHub` renders 8-module 《复诊病情摘要》 and switches cleanly across `通用/慢病复诊`, `儿科复诊`, `皮肤科复诊`.
     - `CaptureFlow` displays `医保用药截图` mode chip.
     - `390×844` zero horizontal overflow, `firstPouchTop <= 220`, `consoleErrors === 0`, `pageErrors === 0`.
  3. Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/ui_probe.mjs`, update `PROGRESS.md`, and redeploy to TRAE FunctionWeb.
- **DoD**: Build 0 errors, `44/44 PASS`, UI probe all PASS, live TRAE site redeployed and updated screenshots saved to `artifacts/probe/`.
