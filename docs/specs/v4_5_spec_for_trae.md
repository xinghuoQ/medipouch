# TRAE Engineering Specification: MediPouch V4.5 Clinical Polish & UX Fix

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this V4.5 polish specification inside TRAE on top of the existing V4 codebase.
**Audience**: Strict machine-executable engineering specification for TRAE. Follow all constraints, file paths, and acceptance gates verbatim.

## 1. Execution Protocol & Hard Constraints

1. **Module-by-Module Execution**: Implement `V4.5-M1` through `V4.5-M4` sequentially or per user prompt.
2. **5-Line Pre-Edit Gate**: Before modifying or creating more than 20 lines of code, output a maximum 5-line plan listing: (a) files to create/edit, (b) exact changes, (c) untouched modules. Wait for user confirmation (`确认`) before writing code.
3. **Architecture & Layout Invariants**:
   - Keep `Local-First` IndexedDB (Dexie.js) + stateless `/api/ai-proxy` Node FunctionWeb architecture.
   - Keep strictly **4 primary views** (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`) and **3 bottom tabs** (`档案架`, `拍一张`, `去医院`).
   - Preserve `390×844` mobile baseline: `overflow-x === 0`, `pb-28` bottom clearance, `>= 44px` touch targets, `firstPouchTop <= 220`, desktop `>= 1024px` split-pane inspector intact.
4. **Evidence-Based Acceptance**: Run `npm run build`, `node scripts/verify_rules.mjs` (all PASS), and `node scripts/ui_probe.mjs` (all PASS), report exact stdout, update `PROGRESS.md` and `README.md`, and redeploy to TRAE FunctionWeb.

## 2. Target Files to Modify

```text
/
├── README.md                              # Sync full documentation to V4.5 (remove outdated V1 30/30 & PIN lock claims)
├── scripts/
│   ├── verify_rules.mjs                   # Add assertions for dietary warning deduplication/severity tiers & timeline chronological sort
│   └── ui_probe.mjs                       # Verify zero PIN lock UI, clean HospitalHub member strip, distinct 3-scene first screen, optional chiefComplaint save
├── src/
│   ├── data/
│   │   └── demoSeed.ts                    # Remove pinHash/isLocked on 我 (22M); ensure clean chronological visit dates across all 5 members
│   ├── engine/
│   │   ├── cdssChecker.ts                 # Deduplicate & merge dietaryWarnings into tiered critical (🔴) vs caution (🟡) items
│   │   └── snapshotBuilder.ts             # Strictly sort timeline nodes chronologically ascending; produce scene-specific summary blocks
│   ├── components/
│   │   ├── FollowUpSummaryCard.tsx        # Clinical SBAR/SOAP visual upgrade, Read/Edit mode split, immediate above-the-fold scene switching
│   │   └── KnowledgeLookupModal.tsx       # Fix horizontal scroll right-edge padding for category chips (抗菌药)
│   └── pages/
│       ├── ShelfHome.tsx                  # Remove all PIN lock icons, overlays, modals, and PIN settings
│       ├── PouchDetail.tsx                # Remove PIN lock gate; display tiered 🔴/🟡 senior dietary warnings cleanly
│       ├── CaptureFlow.tsx                # Relax required fields (allow blank chiefComplaint/diagnosis); add quick-pick reason chips & Medicare drug rule coverage badges
│       └── HospitalHub.tsx                # Fix member selector strip spacing/padding; wire Read/Edit mode & 3-scene differentiation
└── PROGRESS.md
```

## 3. V4.5 Modular Build Plan (`V4.5-M1` – `V4.5-M4`)

### V4.5-M1: Completely Remove PIN Lock & Fix Two Layout Glitches
- **Files**: `src/pages/ShelfHome.tsx`, `src/pages/PouchDetail.tsx`, `src/pages/HospitalHub.tsx`, `src/components/KnowledgeLookupModal.tsx`, `src/data/demoSeed.ts`.
- **Requirements**:
  1. **Remove PIN Lock Everywhere**:
     - Remove all PIN lock badges, lock icons, PIN unlock modals, and PIN setup/change controls from `ShelfHome.tsx`, `PouchDetail.tsx`, member create/edit modals, and the `⚙️` settings drawer.
     - Set `我 (22岁)` in `demoSeed.ts` (and upgrade existing IndexedDB records on boot) so `isLocked: false` / `pinHash: undefined`—tapping `我` opens the pouch directly with zero password prompt.
  2. **Fix `HospitalHub.tsx` Top Member Selector Strip**:
     - Add generous vertical spacing (`mt-3 mb-3`) between the top disclaimer subtitle and the 5-member pill strip (`爸爸`, `妈妈`, `宝宝`, `我`, `奶奶`).
     - Render the member pill strip as a clean horizontally scrollable row (`flex items-center gap-2 overflow-x-auto py-1.5 px-0.5 no-scrollbar`) with `shrink-0 whitespace-nowrap` on each pill so no pill border or top edge is ever clipped or crowded against surrounding text.
  3. **Fix `KnowledgeLookupModal.tsx` Category Filter Right Padding**:
     - Add trailing right padding (`pr-4`) and clean scroll snap on the drug category chips row so the rightmost chip (`抗菌药`) is never awkwardly clipped at the container edge.
- **DoD**: Zero PIN lock prompts or lock icons anywhere in the app; `HospitalHub` member selector has clean breathing room at `390px`; `抗菌药` chip scrolls cleanly without edge clipping.

### V4.5-M2: Smart Non-Blocking Capture HITL & Medicare Import Clinical Boundaries
- **Files**: `src/pages/CaptureFlow.tsx`.
- **Requirements**:
  1. **Never Block Save When Chief Complaint / HPI / Diagnosis Are Forgotten**:
     - In the outpatient visit (`门诊病历`) HITL form, change `主诉`, `现病史`, and `诊断` from hard-required to **optional** (`选填 · 想不起来可留空`).
     - Validation rule: Allow saving (`核对无误，存入档案袋`) as long as `就诊日期` and `医院` are present AND **at least one** of (`主诉`, `诊断`, `医嘱/药品`) is non-empty. If `主诉` and `诊断` are left blank, store cleanly as `"未填写（仅记录购药/医嘱）"` without blocking the user.
  2. **Quick-Pick Visit Reason Chips (1-Tap Fill)**:
     - Directly under `主诉` and `诊断`, render compact 1-tap helper chips: `常规复查/开药`, `体检异常随访`, `感冒发热/急诊`, `外伤/筋骨不适`, `暂不记得（仅存购药记录）`. Clicking a chip fills the field immediately.
  3. **Auto-Hint for Medicare History Screenshots Uploaded in General Mode**:
     - If an extracted visit has empty `主诉`/`诊断` but non-empty medication list containing unit prices or `甲类`/`乙类`, display a subtle blue helper banner: `检测到这像医保购药记录，主诉和诊断可留空直接保存，或切换顶部「医保用药截图」批量导入`.
  4. **Clinical Boundary Badges on Medicare Import (`医保用药截图`) HITL Rows**:
     - For every extracted drug in the Medicare import HITL list, match against `drugRulesDb.json` and display an explicit status pill:
       - Matched: green pill `已匹配规则库 · 自动核对冲突`
       - Unmatched (e.g., TCM herbs/patent meds like 瘀血痹胶囊, 陈皮): neutral slate pill `中药/库外药品 · 仅归档记录`
- **DoD**: Uploading a screenshot with only date, hospital, and drug list saves smoothly without red validation blockers; quick-pick chips populate fields in 1 tap; Medicare HITL rows clearly distinguish rule-matched drugs vs archival-only TCM/unlisted drugs.

### V4.5-M3: Clinical-Grade 《复诊病情摘要》 Redesign (SBAR/SOAP + True 3-Scene Above-the-Fold Differentiation)
- **Files**: `src/engine/snapshotBuilder.ts`, `src/components/FollowUpSummaryCard.tsx`, `src/pages/HospitalHub.tsx`.
- **Requirements**:
  1. **Fix `03 / 病程时间轴` Chronological Sorting Bug**:
     - Strictly sort all timeline nodes in **ascending chronological order** by ISO date (`earliest → latest`, ending with `本次复诊`). Never display an earlier year (e.g., `2024-01-10`) after a later year (`2026-05-20`).
  2. **Strict Separation of "Doctor Read View" vs "Patient Edit Mode"**:
     - Default state of `FollowUpSummaryCard` is a **pure, clean clinical summary sheet** (zero raw `<input>` boxes embedded inside the body text) designed to hand directly to a doctor or export as PNG.
     - Add a clean `✏️ 编辑/补充主诉与诉求` toggle button in the card toolbar. Only when Edit Mode is active do inline inputs (chief complaint override, 3-stage photo uploader, follow-up appeal selector) appear; closing Edit Mode or clicking `保存高清复诊长图` always renders the crisp Read View.
  3. **Professional Clinical Header & Card Hierarchy (SBAR/SOAP Style)**:
     - Replace the plain white flat header with a structured clinical banner strip (color-coded per scene) showing: Scene Title (`复诊病情摘要 · [场景]`), Patient Key Strip (`姓名 · 年龄 · 性别 · 血型`), Generation Timestamp, and an immediate **High-Risk Alert Bar** (Red banner for allergies / dual-antiplatelet bleeding risk / surgery history; calm green pill if no known allergies).
     - Wrap each numbered clinical module (`01`–`08`) in a clean light-surface card (`bg-slate-50/70 border border-slate-200/80 rounded-xl p-3`) with crisp section badges so doctors can scan in 15 seconds.
  4. **Make Switching `通用/慢病复诊` | `儿科复诊` | `皮肤科复诊` Immediately Distinct Above the Fold**:
     - **`通用/慢病复诊`** (Medical Teal header `#0F766E`): Places **慢病核心指标与趋势微图** (e.g. 爸爸空腹血糖 `5.6→5.9→6.08` Sparkline / 奶奶 `LDL-C` + 双抗提示) right at the top highlight band (Module `02`) immediately visible without scrolling.
     - **`儿科复诊`** (Warm Sky/Amber Pediatric header `#0284C7`): Places **儿科高热与退烧锁速览** (7-day peak temp curve, 布洛芬 vs 对乙酰氨基酚 24h count & cooldown status, next EPI vaccine countdown) right at the top highlight band (`02`) immediately visible without scrolling. If the selected member is `age >= 14`, show a gentle 1-line banner `当前成员为成人，点击切换至「宝宝」查看完整儿科数据` with a 1-tap `切到宝宝` button.
     - **`皮肤科复诊`** (Clinical Indigo header `#4338CA`): Places the **交互式面部/四肢患处示意图 (`DermBodyMapSvg`) + 皮疹表现标签（泛红/脱屑/丘疹/瘙痒）** right at the top highlight band (`02`) immediately visible without scrolling.
- **DoD**: Switching among `通用/慢病复诊`, `儿科复诊`, and `皮肤科复诊` visibly transforms the first screen immediately; timeline dates are strictly ascending; default view has zero raw input boxes and exports a crisp PNG.

### V4.5-M4: Senior Dietary Warning Deduplication & Tiering + README Sync + Verification & Redeploy
- **Files**: `src/engine/cdssChecker.ts`, `src/pages/ShelfHome.tsx`, `src/pages/PouchDetail.tsx`, `README.md`, `scripts/verify_rules.mjs`, `scripts/ui_probe.mjs`, `PROGRESS.md`.
- **Requirements**:
  1. **Deduplicate & Tier Senior Dietary/Behavioral Warnings (`cdssChecker.ts`)**:
     - Merge identical or semantically overlapping warnings across a member's active medications (e.g., multiple drugs warning about alcohol or grapefruit merge into 1 concise entry listing the involved drugs in parentheses).
     - Classify each merged warning into two clear tiers sorted high-to-low:
       - `severity: 'critical'` (`🔴 高危红线` — e.g., 双抗防出血监测黑便/牙龈出血、服药严禁饮酒、做增强CT造影前停二甲双胍)
       - `severity: 'caution'` (`🟡 日常注意` — e.g., 忌食西柚及西柚汁、起床缓慢防体位性低血压、钙片与抗生素错开2小时)
     - Keep senior cover badge concise (e.g. `⚠️ 5项核心禁忌` instead of `13项禁忌`) and render grouped `🔴 高危红线` + `🟡 日常注意` sections in `PouchDetail.tsx`.
  2. **Sync `README.md` to V4.5**:
     - Update `README.md` to reflect all current features (5-member family, Senior Guardian & Pediatric Antipyretic Lock, 91 drugs / 67 RAG guidelines lookup, Electronic Exam PDF PII-redacted parser, 国家医保局 screenshot batch import, 8-module SBAR/SOAP Clinical Follow-Up Summary, `46/46` deterministic clinical assertions, zero PIN wall). Fix code block formatting so commands copy cleanly.
  3. **Verification & Redeploy**:
     - Expand `scripts/verify_rules.mjs` with 2 new assertions (total **46/46 PASS**):
       - `45` `collectDietaryWarnings` for Grandma deduplicates overlapping warnings into `<= 6` tiered items with `critical` items sorted before `caution`.
       - `46` `buildFollowUpSummary` timeline nodes are strictly sorted in ascending chronological order.
     - Update `scripts/ui_probe.mjs` to assert zero PIN lock prompts when opening `我`, distinct above-the-fold content across all 3 follow-up scenes, optional `主诉/诊断` save in `CaptureFlow`, clean `HospitalHub` member strip, `390×844` zero overflow, `consoleErrors === 0`.
     - Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/ui_probe.mjs`, update `PROGRESS.md`, and redeploy to TRAE FunctionWeb.
- **DoD**: Build 0 errors, `46/46 PASS`, UI probe all PASS, live site redeployed cleanly, `README.md` fully synced.
