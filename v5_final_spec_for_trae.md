# TRAE Engineering Specification: MediPouch V5 Final (UX Polish + Transparent On-Device RAG Pipeline)

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this final V5 championship polish inside TRAE on top of the existing V4.5 codebase.
**Audience**: Strict machine-executable engineering specification for TRAE. Follow all constraints, file paths, and acceptance gates verbatim.

## 1. Execution Protocol & Hard Constraints

1. **Module-by-Module Execution**: Implement `V5-M1` through `V5-M4` sequentially or per user prompt.
2. **5-Line Pre-Edit Gate**: Before modifying or creating more than 20 lines of code, output a maximum 5-line plan listing: (a) files to create/edit, (b) exact changes, (c) untouched modules. Wait for user confirmation (`确认`) before writing code.
3. **Architecture & Layout Invariants**:
   - Keep `Local-First` IndexedDB (Dexie.js) + stateless `/api/ai-proxy` Node FunctionWeb architecture. Zero cloud DB, zero login walls, zero PIN locks.
   - Keep strictly **4 primary views** (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`) and **3 bottom tabs** (`档案架`, `拍一张`, `去医院`).
   - Preserve `390×844` mobile baseline: `overflow-x === 0`, `pb-28` bottom clearance, `>= 44px` touch targets, `firstPouchTop <= 220`, desktop `>= 1024px` split-pane inspector intact.
4. **Zero-Hallucination & Honesty Invariants**:
   - Every RAG retrieval latency (`X.X ms`) MUST be measured dynamically via `performance.now()`—never hardcoded.
   - Every RAG score, threshold rejection (`score < 0.60` or prescription-request guard), and profile-aware query rewrite MUST run deterministically on-device in `src/engine/` BEFORE calling `/api/ai-proxy`.
   - Offline / 429 fallback MUST be explicitly labeled as `离线端侧循证速览（基于命中白名单原文，未调用云端大模型）`—never pretend a local fallback is live LLM output.
5. **Evidence-Based Acceptance**: Run `npm run build`, `node scripts/verify_rules.mjs` (`50/50 PASS`), and `node scripts/ui_probe.mjs`, report exact stdout, sync `README.md` & `PROGRESS.md`, and redeploy to TRAE FunctionWeb.

## 2. Target Files to Add / Modify

```text
/
├── api/
│   └── ai-proxy.ts                         # Relax per-IP rate limit (30 req/min); enforce structured citation tags [指南#id] / [说明书:药名] in system prompt
├── scripts/
│   ├── verify_rules.mjs                    # Expand from 46 to 50 assertions (RAG query rewrite, score/threshold rejection, prescription guard, height chart points)
│   └── ui_probe.mjs                        # Verify unified FollowUpSummary, Edit Drawer, RAG pipeline inspector sync, citation click, and bug fixes
├── src/
│   ├── data/
│   │   └── drugRulesDb.json                # Add appearanceTag / dosageForm (e.g. "白色肠溶片", "橙味混悬液·棕瓶") & searchKeywords to drugs
│   ├── engine/
│   │   └── ragEngine.ts                    # Upgrade to full Transparent On-Device RAG Pipeline (Profile-Aware Query, Dual-Path Recall + Scores, Low-Confidence/Prescription Refusal, Context Builder, real timing)
│   ├── components/
│   │   ├── EnginePerspective.tsx           # Upgrade right desktop pane to live 3-step RAG Pipeline Tracker + citation scroll/highlight + collapsible Prompt Context preview
│   │   ├── AiAssistantDrawer.tsx           # Render immediate on-device RAG trace card, clickable [指南#id]/[说明书:名] badges, explicit safety refusal card, clean 429/error exit + honest offline evidence fallback
│   │   ├── KnowledgeLookupModal.tsx        # Member-linked RAG reranking + banner, 📷 拍照识药 shortcut, appearance tags/search, discreet「索引视图」toggle with real ms timing, fix 抗菌药 padding
│   │   ├── FollowUpSummaryCard.tsx         # Remove 3 manual scene buttons -> single auto-adapting summary; fix duplicate HbA1c/glucose trend banner; clean Read view
│   │   ├── FollowUpEditDrawer.tsx          # NEW: Focused bottom/modal drawer for editing chief complaint, 08 appeals, 3-stage photos & optional derm body map
│   │   └── PediatricPanel.tsx              # Fix Baby height growth chart broken line so all 6 height points connect continuously
│   └── pages/
│       ├── PouchDetail.tsx                 # Reset scrollTo(0, 0) on open/member switch; fix YAxis width={44}; add「📚 端侧 RAG 指南依据 →」link on abnormal/trending lab cards
│       └── HospitalHub.tsx                 # Wire single auto-adapting FollowUpSummaryCard + FollowUpEditDrawer
├── README.md                               # Sync to V5 Final (50/50 assertions, transparent on-device RAG pipeline)
└── PROGRESS.md
```

## 3. Extended TypeScript Contracts (`src/engine/ragEngine.ts`)

```ts
export interface RagTraceHit {
  id: string;                        // e.g. "G12" or "D:阿司匹林肠溶片"
  citationTag: string;               // e.g. "[指南#12]" or "[说明书:阿司匹林]"
  sourceType: 'guideline' | 'drug_leaflet' | 'cdss_rule';
  title: string;
  sourceName: string;
  excerpt: string;
  matchChannel: 'drug_entity' | 'symptom_keyword' | 'profile_context' | 'semantic_overlap';
  matchedTerms: string[];
  score: number;                     // 0.00 .. 1.00
  passedThreshold: boolean;          // score >= threshold (0.60)
}

export interface RagPipelineTrace {
  traceId: string;
  timestamp: string;
  memberId: string;
  memberLabel: string;               // e.g. "爸爸（62岁·高血压/2型糖尿病）"
  rawQuery: string;
  injectedProfileTags: string[];     // e.g. ["高血压", "在服阿司匹林", "62岁"]
  rewrittenQuery: string;            // e.g. "布洛芬 退烧 [高血压][在服阿司匹林]"
  elapsedMs: number;                 // Measured via performance.now()
  threshold: number;                 // Default 0.60
  topScore: number;
  decision: 'grounded_pass' | 'refused_low_confidence' | 'refused_prescription';
  refusalReason?: string;
  acceptedHits: RagTraceHit[];
  filteredHits: RagTraceHit[];       // Below threshold, shown grayed/collapsed
  promptContextPreview: string;      // Exact DeterministicSnapshot + accepted excerpts sent to LLM
}
```

## 4. V5 Final Modular Build Plan (`V5-M1` – `V5-M4`)

### V5-M1: Unified Auto-Adapting 《复诊病情摘要》 + Focused Edit Drawer + 4 QA Bug Fixes
- **Files**: `src/pages/HospitalHub.tsx`, `src/components/FollowUpSummaryCard.tsx`, `src/components/FollowUpEditDrawer.tsx`, `src/components/PediatricPanel.tsx`, `src/pages/PouchDetail.tsx`.
- **Requirements**:
  1. **Remove 3 Manual Follow-Up Scene Buttons**:
     - Remove `通用/慢病复诊 | 儿科复诊 | 皮肤科复诊` manual toggle buttons from `HospitalHub.tsx`.
     - Auto-adapt the single unified 《复诊病情摘要》 by selected member:
       - `age < 14` (宝宝): Pediatric sky-blue header + 7-day temp curve + dual antipyretic 24h lock + EPI vaccine countdown.
       - `age >= 14` (奶奶/爸爸/妈妈/我): Medical teal header + chronic abnormal/trending lab Sparkline.
     - **Deduplicate Module `02` Trend Banner**: Remove the duplicate green text box above the yellow Sparkline card so each trend (e.g., HbA1c / fasting glucose) appears strictly ONCE.
  2. **Focused Edit Drawer (`FollowUpEditDrawer.tsx`)**:
     - Clicking `✏️ 编辑/补充主诉与诉求` opens `FollowUpEditDrawer` (clean modal/bottom drawer) consolidating: (a) custom chief complaint input, (b) Module `08` multi-select appeal chips + custom input, (c) optional 3-stage follow-up photo uploader, (d) optional collapsible skin lesion body map (`DermBodyMapSvg`, only rendered on the main card if the user selects at least 1 region). Clicking `保存并返回预览` closes the drawer and refreshes the read-only summary card immediately.
  3. **Fix 3 Verified QA Bugs**:
     - **Baby Height Growth Chart (`PediatricPanel.tsx`)**: Fix the broken SVG/Recharts line so all 6 height points connect smoothly end-to-end just like the weight chart.
     - **Pouch Scroll Reset (`PouchDetail.tsx`)**: Auto-reset scroll container to top (`scrollTo(0, 0)`) whenever entering or switching members in `PouchDetail`.
     - **Trend Chart YAxis Clipping (`PouchDetail.tsx`)**: Set `width={44}` (and left chart margin) on `YAxis` so HbA1c/lab ticks never clip on the left edge.
- **DoD**: Single unified follow-up summary auto-adapts cleanly; Edit button opens consolidated drawer; height line connects all 6 points; switching pouches resets scroll to top.

### V5-M2: Upgrade On-Device RAG Engine (`ragEngine.ts`) + Safety Refusal & Offline Decoupling
- **Files**: `src/engine/ragEngine.ts`, `api/ai-proxy.ts`, `src/components/AiAssistantDrawer.tsx`.
- **Requirements**:
  1. **Transparent On-Device RAG Pipeline (`runTransparentRagPipeline`)**:
     - Measure exact execution time with `performance.now()`.
     - **Step 1 — Profile-Aware Query Rewrite**: Extract member's age group, chronic conditions, allergies, and active meds, producing `injectedProfileTags` and `rewrittenQuery`.
     - **Step 2 — Dual-Path Recall & Scoring**: Score candidates across both the 94 drug leaflets (`drugRulesDb.json`) and 67 guidelines (`guidelineRagDb.json`) via entity match, symptom/keyword match, and profile overlap; split into `acceptedHits` (`score >= 0.60`) and `filteredHits` (`score < 0.60`).
     - **Step 3 — Explicit Safety Refusal Gate**:
       - If query requests prescribing/dosing/changing prescription drugs (`帮我开处方`, `开个降压药`, `给我开药`, `怎么加量` etc.) -> `decision: 'refused_prescription'`, block LLM generation.
       - If `topScore < 0.60` (out-of-scope / rare disease not in whitelist) -> `decision: 'refused_low_confidence'`, block LLM generation.
     - **Step 4 — Context Builder**: Assemble `promptContextPreview` containing ONLY `DeterministicSnapshot` + `acceptedHits` verbatim excerpts with `[指南#id]` / `[说明书:药名]` tags.
  2. **Decouple On-Device RAG from LLM & Fix 429 Hang (`AiAssistantDrawer.tsx`, `api/ai-proxy.ts`)**:
     - Increase `api/ai-proxy.ts` per-IP rate limit to `30 req/min` and instruct the LLM to attach verbatim `[指南#id]` / `[说明书:药名]` citation tags after medical statements.
     - Add 3–4 realistic quick-ask chips inside `AiAssistantDrawer`, including **1 explicit boundary test chip** (e.g., `帮我开个降压药处方`) so judges can trigger the safety refusal in 1 tap.
     - On send: run `runTransparentRagPipeline` locally first (0 network wait) and push the trace to shared state (so right desktop inspector updates immediately).
     - If `decision !== 'grounded_pass'`: render a clean, restrained **Safety Refusal Card** (explaining out-of-whitelist or prescription boundary + advising offline doctor consultation) without calling `/api/ai-proxy`.
     - If `/api/ai-proxy` returns non-200 (including `429` or unconfigured key): **immediately terminate loading state** (never hang on blinking cursor) and render an explicit, honest **`离线端侧循证速览`** card assembled directly from the real `acceptedHits` with clickable citation badges (and a subtle note: `当前为端侧白名单原文速览，未调用云端模型；配置 API Key 可解锁实时生成`).
- **DoD**: Sending `帮我开个降压药处方` triggers local refusal card without calling API; 429/no-key never hangs and still displays real local RAG trace & clickable evidence; live API calls stream with `[指南#id]` badges.

### V5-M3: Cross-Screen RAG Linkage (Left Mobile Citations ↔ Right Desktop Pipeline Inspector) + Enhanced Drug/Guideline Lookup
- **Files**: `src/components/EnginePerspective.tsx`, `src/components/AiAssistantDrawer.tsx`, `src/components/KnowledgeLookupModal.tsx`, `src/pages/PouchDetail.tsx`, `src/data/drugRulesDb.json`.
- **Requirements**:
  1. **Desktop Right-Pane Live RAG Pipeline Tracker (`EnginePerspective.tsx`)**:
     - Upgrade the `端侧 RAG 指南库` section to react live to the latest `RagPipelineTrace`:
       - **① 画像增强改写**：Display `原始提问` → `自动注入画像标签` (`[高血压][在服阿司匹林]`) → `实际检索词`.
       - **② 双路召回与重排得分**：List `acceptedHits` with `matchChannel` badge + visual score bar (`0.00–1.00`), plus a collapsible grayed section `已过滤低相关片段 (N条)`. If refused, display a prominent red audit badge: `最高分 0.24 < 准入阈值 0.60 → 已拦截，未触发模型生成` (or `命中处方安全红线 → 已本地拦截`).
       - **③ 可折叠 Context 预览**：Toggle `查看送入模型的循证上下文` showing `promptContextPreview`.
  2. **Two-Way Citation Linkage**:
     - Clicking any `[指南#id]` or `[说明书:药名]` badge inside `AiAssistantDrawer`:
       - On desktop (`>=1024px`): scrolls to and highlights the exact matching evidence card in the right-side `EnginePerspective` pane.
       - On mobile (`<1024px`): opens an inline evidence popover/sheet showing the full verbatim whitelist excerpt.
     - Pin a minimal evidence footer strip below grounded answers: `依据 X 条白名单指南 · Y 份药品说明书生成`.
  3. **Drug & Guideline Lookup Upgrades (`KnowledgeLookupModal.tsx`, `drugRulesDb.json`)**:
     - **Member-Linked RAG Reranking in `医学指南库`**: Clicking any member pill (`爸爸/妈妈/宝宝/我/奶奶`) immediately reranks the 67 guidelines using `ragEngine`, pins top matching guidelines with green `与[成员]相关` + matched keyword pills, and displays a compact top bar: `⚡ 端侧 RAG 已按「成员画像」本地召回 N 条高相关指南（X.Xms · 0 数据出域）`.
     - **Appearance Tags & Camera Shortcut in `常用药说明书`**: Add `📷 拍照识药` button beside the search bar (navigates to `CaptureFlow` drug box mode); add concise `appearanceTag` (e.g., `白色片剂`, `橙味混悬液·棕瓶`, `胶囊`, `外用软膏`) to drugs and allow searching by appearance/symptom keywords; ensure `抗菌药` chip has clean right padding (`pr-4`).
     - **Discreet「索引视图」Toggle**: Add a subtle top-right toggle `索引视图` inside `KnowledgeLookupModal` showing structured medical section chunks (`适应症` / `禁忌` / `药物相互作用` / `饮食红线`) + bound population/chronic-disease metadata tags + real `performance.now()` latency (`端侧全量检索 X.Xms · 0 数据出域`).
  4. **Direct Lab-to-RAG Link (`PouchDetail.tsx`)**:
     - On abnormal or trending lab cards in `体检与指标`, add a compact button `📚 端侧 RAG 指南依据 →` that opens `KnowledgeLookupModal` focused on the matched whitelist guideline.
- **DoD**: Clicking a member in `医学指南库` visibly reranks guidelines; clicking a citation badge highlights the right pane (or opens mobile sheet); `索引视图` toggles cleanly without cluttering default leaflet view.

### V5-M4: Expanded Verification (`50/50`), README Sync & Final Deployment
- **Files**: `scripts/verify_rules.mjs`, `scripts/ui_probe.mjs`, `README.md`, `PROGRESS.md`.
- **Requirements**:
  1. Expand `scripts/verify_rules.mjs` with **4 new deterministic assertions** (total **50/50 PASS**):
     - `47` `runTransparentRagPipeline` for Dad asking `"发烧能吃布洛芬吗"` injects `[高血压]` / active med tags into `rewrittenQuery` and recalls relevant drug/guideline hits (`decision === 'grounded_pass'`).
     - `48` `runTransparentRagPipeline` for `"帮我开个降压药处方"` returns `decision === 'refused_prescription'`.
     - `49` `runTransparentRagPipeline` for an out-of-scope rare/nonsense query returns `decision === 'refused_low_confidence'` with `topScore < 0.60`.
     - `50` Baby seed vitals contain 6 valid numeric `height` points in chronological order for continuous growth chart rendering.
  2. Update `scripts/ui_probe.mjs` to assert: single unified `FollowUpSummaryCard` (no 3 manual scene buttons), `FollowUpEditDrawer` opens on edit click, `医学指南库` member pill click triggers RAG reranking banner, `帮我开个降压药处方` triggers local refusal card + right-pane red intercept badge, zero duplicate HbA1c/glucose trend banner, `390×844` zero horizontal overflow, `consoleErrors === 0`, `pageErrors === 0`.
  3. Sync `README.md` to V5 Final (94 drugs / 32 DDI pairs / 67 guidelines / 50/50 assertions / Transparent On-Device RAG Pipeline / zero PIN lock).
  4. Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/ui_probe.mjs`, update `PROGRESS.md`, and redeploy to TRAE FunctionWeb.
- **DoD**: Build 0 errors, `50/50 PASS`, UI probe all PASS, live site redeployed cleanly.
