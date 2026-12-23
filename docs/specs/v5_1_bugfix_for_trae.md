# TRAE Engineering Specification: MediPouch V5.1 Finals-Grade Bugfix & Clinical Rigor Pass

**Role**: You are the Lead Full-Stack & Mobile Engineer executing this surgical V5.1 finals bugfix pass inside TRAE on top of the existing V5 codebase.
**Audience**: Strict machine-executable engineering specification for TRAE. Fix every verified P0/P1/P2 defect cleanly without regressing existing features.

## 1. Execution Protocol & Hard Constraints

1. **Module-by-Module Execution**: Execute `V5.1-M1` (P0 Demo Blockers) then `V5.1-M2` (P1/P2 Clinical Rigor & Layout Polish).
2. **5-Line Pre-Edit Gate**: Before modifying more than 20 lines, output a maximum 5-line plan listing files, exact changes, and untouched modules, and wait for user confirmation (`确认`).
3. **Layout & Purity Invariants**:
   - Keep strictly 4 views (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`), 3 bottom tabs, zero PIN locks, zero "演示/一键体验" demo clutter on live UI.
   - Preserve `390×844` mobile baseline: `overflow-x === 0`, zero bottom-nav occlusion on all pages (`pb-32` clearance on scrollable forms/lists), `consoleErrors === 0`, `pageErrors === 0`.
4. **Evidence-Based Acceptance**: Run `npm run build`, `node scripts/verify_rules.mjs` (all PASS), and `node scripts/ui_probe.mjs` (all PASS), report exact stdout, redeploy to TRAE FunctionWeb, and push to GitHub (`fix: resolve finals audit P0/P1 clinical and UX defects`).

## 2. V5.1 Modular Fix Plan (`V5.1-M1` – `V5.1-M2`)

### V5.1-M1: Fix All 5 P0 Demo-Blocker Bugs
- **Files**: `src/components/AiAssistantDrawer.tsx`, `src/components/EnginePerspective.tsx`, `src/pages/PouchDetail.tsx`, `src/services/speechService.ts`, `src/components/PediatricPanel.tsx`.
- **Requirements**:
  1. **P0-1 — Persist AI Drawer State & Stop Forced Re-Generation (`AiAssistantDrawer.tsx`)**:
     - Persist per-member `messages` (循证健康问答), `activeTab` (`解读当前档案袋` | `循证健康问答`), and `summaryReport` (解读结果) in an app-level store or `sessionStorage` keyed by `memberId`.
     - Closing and reopening `AiAssistantDrawer` MUST restore the exact tab and full conversation history without clearing messages or re-triggering streaming generation.
     - Add a discreet `清空` button in the drawer header. Hide the bottom `🔄 重新解读` button when no summary report exists yet.
  2. **P0-2 — Proper Rich Markdown Rendering + Inline Citations (`AiAssistantDrawer.tsx`)**:
     - Render Markdown headings (`###`), bold (`**text**`), bullet/numbered lists (`- `, `* `, `1. `), and paragraphs cleanly in both `解读当前档案袋` and `循证健康问答` bubbles—zero raw `###` or `**` symbols visible.
     - Keep `[指南#id]` / `[说明书:名]` citation chips `inline-flex` so trailing punctuation (`。`, `，`) never wraps onto an orphan line.
     - Collapse the green `端侧 RAG 管线` header inside mobile chat bubbles to a compact single-line expandable pill (`⚡ 端侧 RAG X.Xms · 采纳 N 条 / 过滤 M 条 ▾`) so answers stay readable above the fold.
  3. **P0-3 — Fix `[指南#id]` Citation Click Linkage & Auto-Expand Verbatim Excerpt (`AiAssistantDrawer.tsx`, `EnginePerspective.tsx`)**:
     - Ensure clicking ANY `[指南#id]` (e.g. `[指南#31]`) as well as `[说明书:名]` matches the exact `RagTraceHit.id` / `citationTag` in `EnginePerspective.tsx`, scrolls it into view, applies the teal highlight ring, **and automatically expands its verbatim whitelist excerpt** so judges immediately see the exact source text.
  4. **P0-4 — Visual Playback State & Fallback for `🔊 念给我听` (`PouchDetail.tsx`, `speechService.ts`)**:
     - Track live `isSpeaking` state: while reading aloud, change button label/style to `⏹ 停止朗读` with an active pulse indicator; clicking again cancels speech cleanly (`speechSynthesis.cancel()`).
     - If `window.speechSynthesis` is unavailable or fails, display a brief toast/inline notice (`当前浏览器暂不支持语音朗读，请直接在页面查看红黄分级禁忌`) instead of failing silently.
  5. **P0-5 — Fix Baby Height Growth Curve Broken Line & Duplicate X-Axis Dates (`PediatricPanel.tsx`, `src/data/demoSeed.ts`)**:
     - Format growth chart X-axis labels as `YYYY-MM` (e.g. `2024-06` .. `2026-12`) instead of `MM-DD` (which produced duplicate `12-10` keys and broke the SVG polyline).
     - Sort points strictly ascending by date and disable flaky initial SVG line animation (`isAnimationActive={false}`) so all 6 height points render as a clean, unbroken line on first paint.
- **DoD**: Closing/reopening AI drawer retains full chat; zero raw `**`/`###`; clicking `[指南#31]` highlights AND expands the right-pane excerpt; `念给我听` toggles `⏹ 停止朗读`; Baby height curve connects all 6 points with unique `YYYY-MM` ticks.

### V5.1-M2: Fix P1 Clinical Rigor, Inspector Sync, Bottom Occlusion & P2 Polish
- **Files**: `src/App.tsx`, `src/components/EnginePerspective.tsx`, `src/components/KnowledgeLookupModal.tsx`, `src/engine/ragEngine.ts`, `src/engine/cdssChecker.ts`, `src/data/drugRulesDb.json`, `src/components/FollowUpSummaryCard.tsx`, `src/pages/ShelfHome.tsx`, `src/pages/CaptureFlow.tsx`, `scripts/verify_rules.mjs`, `scripts/ui_probe.mjs`.
- **Requirements**:
  1. **P1-1 — Unified State Sync on Right-Side `EnginePerspective`**:
     - When switching members or running「一键核对」inside `KnowledgeLookupModal`, sync `activeMemberId` AND live CDSS check status to `EnginePerspective` so the top member card, CDSS safety status, and bottom RAG section ALWAYS reflect the exact same member—never showing Dad on top and Grandma on bottom.
     - Rename the green CDSS status label from `通过` to the clinically safer **`未检出高危冲突`** (to avoid implying "guaranteed 100% safe").
  2. **P1-2 — Fix 3 Clinical Rigor Gaps**:
     - **Primary vs. Secondary Prevention Gating (`ragEngine.ts`)**: When a member's `chronicConditions` or `surgeries` include established ASCVD (`冠心病`, `支架`, `心梗`, `脑卒中`), hard-filter out guidelines tagged or titled `一级预防` (so Grandma 78F post-stent never recalls `阿司匹林一级预防的适用人群`).
     - **Single-Ingredient Acetaminophen vs. Combo Cold Med (`drugRulesDb.json`, `ragEngine.ts`)**: Ensure single-ingredient `对乙酰氨基酚片（泰诺林 / 必理通）` exists in `drugRulesDb.json` with `isCombo: false`, and rank single-ingredient antipyretics strictly above combo cold meds (`酚麻美敏片（泰诺）`, `isCombo: true`) whenever the user asks about fever/acetaminophen—so `[说明书:对乙酰氨基酚]` links to single-ingredient acetaminophen, never a combo cold med.
     - **Sync High-Risk DDI into Senior Red-Line Card (`cdssChecker.ts`, `PouchDetail.tsx`)**: Automatically surface active high-risk DDI alerts (e.g., Grandma's `拜阿司匹灵 + 波立维` dual-antiplatelet bleeding risk) inside the top `🔴 高危红线` section of `PouchDetail` so seniors and families see it in their daily medication view.
  3. **P1-3 — Fix 《复诊病情摘要》 Sequential Numbering & High-Risk Red Bar Noise (`FollowUpSummaryCard.tsx`)**:
     - Ensure visible modules strictly follow ascending sequential numbering (`01` 基本信息与既往史 → `02` 当前主诉与核心趋势 → `03` 病程时间轴 → `04` 治疗记录 → `05` 诱因与禁忌 → `06` 本次复诊诉求, dynamically inserting `病情照片对比` without skipping or reversing numbers), and replace hardcoded `8 模块结构化` subtitle with `结构化临床摘要 · 30 秒向医生说明关键信息`.
     - Exclude negative strings (`无手术史`, `无输血史`, `无已知药物过敏`) from the red `高危提醒` banner so Baby's red bar never flags `手术史：无手术史` as high risk.
  4. **P1-4 — Fix Bottom Nav Occlusion (`ShelfHome.tsx`, `CaptureFlow.tsx`)**:
     - Increase bottom padding (`pb-32`) on `ShelfHome` list and `CaptureFlow` manual-entry / HITL submit containers so the 5th pouch (`奶奶`) and the green `核对无误，存入档案袋` submit button are completely clear of the floating center camera tab button.
  5. **P2 Quick Polish**:
     - **Echo Searched Brand Name (`KnowledgeLookupModal.tsx`)**: When a user searches `压氏达` or `阿莫西林` and triggers「一键核对」, echo their matched term cleanly (e.g. `压氏达（通用名：苯磺酸氨氯地平片）`) instead of hardcoding the first brand alias (`络活喜`).
     - **Trend Chart Label Spacing (`FollowUpSummaryCard.tsx`)**: Offset `参考上限 6.1` / `参考下限 4` labels slightly so they never overlap `6.08` or X-axis date ticks (`09-18`).
     - **Separate Diagnosis Quick Chips (`CaptureFlow.tsx`)**: Give the `诊断（选填）` field diagnosis-appropriate chips (`原发性高血压`, `2型糖尿病`, `急性上呼吸道感染`, `湿疹/皮炎`, `暂未明确诊断`) instead of reusing chief-complaint chips.
  6. **Verification & Redeploy**:
     - Add 3 deterministic assertions to `scripts/verify_rules.mjs` (total **53/53 PASS**):
       - `51` Grandma (post-stent coronary disease) RAG recall excludes `一级预防` guidelines.
       - `52` Acetaminophen fever lookup ranks single-ingredient `对乙酰氨基酚` above combo cold med `酚麻美敏片`.
       - `53` Grandma's dual-antiplatelet DDI (`阿司匹林 + 氯吡格雷`) surfaces as a `critical` item in senior red-line warnings.
     - Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/ui_probe.mjs`, redeploy to TRAE FunctionWeb, and push to GitHub.
- **DoD**: `npm run build` 0 errors, `53/53 PASS`, UI probe all PASS, live site redeployed cleanly.
