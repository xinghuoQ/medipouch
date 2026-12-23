# TRAE Engineering Specification: MediPouch V6 Championship Final (Revised & Hardened)

> **AUTHORITATIVE OVERRIDE GATE (冲突时以本节为准)**
> - **以当前仓库实际代码为准**：动手前先只读核对备份（如 `cryptoBackup.ts` / `SettingsDrawer.tsx`）、医保购药落盘、RAG trace 发布/消费及 PNG 导出的实际入口，禁止另起炉灶新建重复服务文件。
> - **分阶段确认 & 独立发布关卡**：用 5 行以内说明 `V6-M1` 拟改文件、数据库迁移、保留不动的模块和验收方法，等用户回复 **`确认 M1`** 再写代码。`V6-M1` 验收通过并经用户单独确认后，再输出 `V6-M2` 计划。**严禁自行部署、推送或发布**，必须等用户单独指令再执行部署与 `git push`。
> - **真实验收口径**：保留原有全部 53 条回归测试，按行为新增用例并报告真实总数（不硬凑固定数字）；未实测项必须如实标注「未验证」。

---

## 1. Hard Engineering & Clinical Invariants

1. **Zero Architectural Bloat**: Keep strictly 4 views (`ShelfHome`, `PouchDetail`, `CaptureFlow`, `HospitalHub`), 3 bottom tabs, zero PIN locks, zero new LLM calls or new pages.
2. **Immutable Source Records & Four-State Reconciliation**:
   - Reconciliation NEVER edits or deletes original `medications` or purchase records.
   - Bind every confirmation strictly to `(memberId, activeRecordId, purchaseRecordId, activeIngredient)` (plus key source fingerprint). If a new purchase record arrives or source records change, **NEVER inherit a prior confirmation**.
   - Strictly separate **`unconfirmed`（尚未确认，用户未操作）** from **`unsure`（家属明确选择了「不清楚」）**—never tell a doctor "家属自述不清楚" when the user simply hasn't clicked yet.
3. **Honest On-Device vs. Cloud Boundary**:
   - Inspect the exact request payload sent to `/api/ai-proxy`. Ensure the UI disclosure matches what is actually transmitted (if fields are allowlisted/redacted, state exact fields; otherwise state honestly `档案摘要与命中证据摘录`, never overclaim "脱敏" or "0 数据出域" on cloud paths, and remove `0 大模型幻觉`).
   - Guard against late-arriving async responses: if the user switches from member A to member B while member A's RAG/LLM request is in flight, **reject/discard member A's stale trace** so it can never overwrite member B's right-pane state.
4. **Scoped Encrypted Backup (Zero Secrets Exported)**:
   - Export ONLY named health business tables (`members`, `visits`, `medications`, `labRecords`, `vitals`, `symptoms`, `vaccines`, `feverMedLogs`, `followUpPhotos`, `medReconciliations`). **NEVER export API Keys (`BYOK`) or app settings**.

---

## 2. Extended TypeScript Contracts (`src/engine/reconcileEngine.ts`)

```ts
// Explicitly distinguish untouched default ('unconfirmed') vs user-selected ('unsure')
export type ReconciliationStatus = 'unconfirmed' | 'switched_brand' | 'taking_both' | 'unsure';

export interface MedDiscrepancySource {
  recordId: string;
  drugName: string;              // e.g. "络活喜（苯磺酸氨氯地平片）" | "压氏达（苯磺酸氨氯地平片）"
  genericName: string;
  activeIngredient: string;      // e.g. "氨氯地平"
  recordedDate: string;          // YYYY-MM-DD
  sourceLabel: string;           // e.g. "档案在服 · 市第二人民医院心内科" | "医保购药记录 · 社区卫生服务中心"
  dosage?: string;
}

export interface MedReconciliationRecord {
  id: string;                    // Deterministic composite key: `recon:${memberId}:${activeRecordId}:${purchaseRecordId}:${activeIngredient}`
  memberId: string;
  activeRecordId: string;
  purchaseRecordId: string;
  activeIngredient: string;
  sourceFingerprint: string;     // Hash/concat of activeRecordId+date+drugName & purchaseRecordId+date+drugName
  status: ReconciliationStatus;  // Persisted only after explicit user action; defaults to 'unconfirmed' when absent
  updatedAt: string;
}

export interface ReconciliationHandoverOutput {
  status: ReconciliationStatus;
  badgeText: string;
  badgeTone: 'slate' | 'amber' | 'red';
  summaryLine: string;           // Exact doctor-facing clinical handover sentence
}
```

---

## 3. V6 Modular Build Plan (`V6-M1` → Gate → `V6-M2` → Gate → Deploy)

### V6-M1: P0 Audit Fixes, Schema Prep & Scoped Encrypted Backup
- **Files (verify exact paths in repo first)**: `src/db/dexieDb.ts`, `src/services/cryptoBackup.ts` (reuse actual backup module), `src/components/SettingsDrawer.tsx`, `src/components/EnginePerspective.tsx`, `src/components/AiAssistantDrawer.tsx`, `src/components/KnowledgeLookupModal.tsx`, `src/components/PediatricPanel.tsx`, `src/components/FollowUpSummaryCard.tsx`.
- **Requirements**:
  1. **Non-Destructive Empty Table Migration First (`dexieDb.ts`)**:
     - Bump Dexie schema version and create empty `medReconciliations: 'id, memberId, activeRecordId, purchaseRecordId, activeIngredient'` table now in M1 so M1 backup already supports it cleanly (business UI activates in M2).
  2. **Scoped Encrypted Backup (`cryptoBackup.ts` / `SettingsDrawer.tsx`)**:
     - Reuse the existing `PBKDF2 + AES-GCM` backup module (do NOT create a duplicate `backupService.ts`).
     - Export ONLY the named health tables (`members`, `visits`, `medications`, `labRecords`, `vitals`, `symptoms`, `vaccines`, `feverMedLogs`, `followUpPhotos`, `medReconciliations`), explicitly excluding BYOK API Keys and app settings.
     - Maintain backward compatibility so older V5 `.medipouch.json` backups still import cleanly; verify **empty-DB restore** (confirming photos and all records re-link accurately) AND same-device dedup import without overwriting existing records.
  3. **Strict Member Isolation + Stale Async Guard (`EnginePerspective.tsx`, `App.tsx`)**:
     - Render `ragTrace` ONLY when `ragTrace.memberId === activeMember.id`.
     - Guard async trace publication with request/member sequence checks so an in-flight request from member A arriving after switching to member B is strictly discarded and never writes back to member B's right pane.
  4. **Honest Cloud Boundary & No Auto-Fire (`AiAssistantDrawer.tsx`, `EnginePerspective.tsx`)**:
     - Remove `0 大模型幻觉` -> replace with `确定性规则前置 · 白名单证据约束`.
     - Verify the exact payload sent to `/api/ai-proxy`; display an honest 1-line disclosure matching the real payload (e.g., `端侧检索与处方拦截在本机完成；发起云端解读/问答时将发送当前档案摘要与命中证据摘录`—only say「脱敏」for fields actually redacted by code).
     - Opening `AiAssistantDrawer` on `解读当前档案袋` MUST NOT fire any cloud network request until the user explicitly clicks `开始解读`.
  5. **Clinical Wording & Browse-List Filtering Across All Surfaces**:
     - Rename every UI occurrence of `白名单原文` to **`证据摘录`**.
     - In `KnowledgeLookupModal.tsx` (`医学指南库`), apply the same member population/condition filter as `ragEngine.ts` to the browse list (Grandma post-stent excludes pediatric & `一级预防`; Baby excludes adult-only & `一级预防`), and label the count honestly as **`按当前规则筛选 {filtered} 条 / 全库 {total} 条`** (avoid overclaiming "100% 临床适用").
     - Update unblocked pediatric antipyretic copy across **ALL 3 surfaces** (`PediatricPanel.tsx`, `FollowUpSummaryCard.tsx`, AND PNG export) from `当前可用` / `现在可以按医嘱服用` to **`未触发间隔/次数锁（不代表适合服用，不建议自行交替用药，请遵医嘱）`**.
- **M1 Verification Gate**: Run `npm run build`, existing + new M1 regression tests (A→B fast switch + late-arriving A trace discarded, first open of AI drawer sends 0 cloud requests, old backup import + empty-DB new backup restore + same-device dedup, antipyretic copy verified in panel + summary + PNG). Wait for user confirmation before starting M2.

### V6-M2: "复诊前最后一问" — Medication Reconciliation Card + Offline RAG Benchmark Script
- **Files**: `src/engine/reconcileEngine.ts` (NEW), `src/data/demoSeed.ts`, `src/components/MedReconciliationCard.tsx` (NEW), `src/components/FollowUpSummaryCard.tsx`, `src/components/EnginePerspective.tsx`, `src/pages/HospitalHub.tsx`, `scripts/verify_rules.mjs`, `scripts/eval_rag.mjs` (NEW), `scripts/ui_probe.mjs`, `README.md`, `PROGRESS.md`. *(Touch `CaptureFlow.tsx` ONLY if existing saved Medicare purchase records lack stable IDs/fields needed to derive discrepancies.)*
- **Requirements**:
  1. **Derive Discrepancies from Existing Records (`reconcileEngine.ts`)**:
     - Read the member's `active` medications and historical/Medicare purchase records (`sourceType === 'medicare_import'` or historical purchase records); detect pairs with **same member + different brand names + exact matched `activeIngredient`** via `drugRulesDb.json`.
     - Do NOT maintain a second conflicting drug store: derive candidate discrepancies deterministically and persist ONLY the user's confirmation in `medReconciliations` keyed by `(memberId, activeRecordId, purchaseRecordId, activeIngredient)` + `sourceFingerprint`.
     - If source records change or a new purchase record arrives, reset status to `'unconfirmed'` (NEVER inherit prior confirmation).
     - Handle all 4 states cleanly:
       - **`unconfirmed`（尚未确认）**: Badge (slate) `待复诊前确认` — `发现「档案在服：络活喜」与「购药记录：压氏达」同含氨氯地平，家属尚未确认当前实际服药情况，请医生核实（买过不等于在吃）。`
       - **`switched_brand`（只是换牌）**: Badge (amber) `家属自述换牌 · 待医生核对` — `家属自述已由「络活喜」换牌服用「压氏达」（同含氨氯地平）；原始记录未删除、未改医嘱，待医生核对。`
       - **`taking_both`（两种都在吃）**: Badge (red) `自述同服 · 疑似重复成分 · 优先核对` — `⚠️ 家属自述同时服用「络活喜」与「压氏达」（同含氨氯地平），疑似重复成分叠加，请本次复诊优先核对。`
       - **`unsure`（家属明确选了「不清楚」）**: Badge (amber) `家属自述不清楚 · 当前服用待确认` — `家属明确表示不清楚当前是否同服「络活喜」与「压氏达」（同含氨氯地平），原样带入诊室供医生核实。`
     - Edge case: if a member has ONLY a purchase record with no matching active medication of that ingredient, emit **zero** false duplicate discrepancy.
  2. **Seed 爸爸 Realistic Cross-Source Discrepancy (`demoSeed.ts`)**:
     - Idempotently add 1 historical Medicare purchase record for `爸爸`: `压氏达（苯磺酸氨氯地平片）` (`2026-11-20`, `社区卫生服务中心 · 医保购药记录`, historical purchase, NOT active), paired against his existing active `络活喜（苯磺酸氨氯地平片）` (`2026-05-20`, `市第二人民医院心内科 · 档案在服`). Initial state: `'unconfirmed'` (until user clicks).
  3. **Interactive Card + Summary Preview/PNG Sync + Right-Pane Evidence**:
     - Render `MedReconciliationCard` at the top of `HospitalHub` when the current member has a discrepancy: side-by-side **档案在服** vs **购药记录** (with dates & origins + `同含成分：氨氯地平`), prompt `这两盒药，是换了牌子，还是都在吃？`, and 3 buttons (`只是换牌` | `两种都在吃` | `不清楚`).
     - Tapping any option persists to Dexie `medReconciliations` (survives reload), updates `FollowUpSummaryCard` preview AND downloaded PNG identically, and updates a compact **`用药差异核对证据`** block in `EnginePerspective` showing the 2 immutable source records, matched ingredient rule, and current confirmation state (respecting strict member isolation).
  4. **Offline On-Device RAG Quantitative Evaluation Script (`scripts/eval_rag.mjs`)**:
     - Create a standalone, zero-UI-impact Node evaluation script `scripts/eval_rag.mjs` containing **40 labeled family health queries** across 4 balanced buckets: (a) 15 in-scope chronic/pediatric/drug queries with expected guideline/drug IDs, (b) 10 prescription/dosage-change queries expected to trigger `refused_prescription`, (c) 10 out-of-scope/rare/non-medical queries expected to trigger `refused_low_confidence`, (d) 5 population/context gating traps (e.g., Grandma post-stent must not recall `一级预防` or pediatric items; Baby must not recall adult-only items).
     - Run `node scripts/eval_rag.mjs` and output exact real metrics: `Top-3 Recall`, `Prescription Refusal Accuracy`, `Out-of-Scope Refusal Accuracy`, `Population/Context Gating Violation Rate`, and `Median On-Device Latency (ms)`. Record exact measured numbers in `README.md` (labeled honestly as engineering offline benchmark, not clinical validation).
  5. **Verification (No Auto-Deploy / No Auto-Push)**:
     - Keep all existing 53 tests and add new regression tests covering: (a) all 4 reconciliation inputs (`switched_brand`, `taking_both`, `unsure`, purchase-only with no active med), (b) `unconfirmed` vs explicit `unsure` distinction, (c) changing source record ID/date resets confirmation without inheriting old state, (d) immutable source records preserved, (e) A→B fast switch + late trace rejection, (f) downloaded PNG matches preview reconciliation text.
     - Run `npm run build`, `node scripts/verify_rules.mjs`, `node scripts/eval_rag.mjs`, and `node scripts/ui_probe.mjs`, report exact stdout and real totals, update `README.md` & `PROGRESS.md`, and **STOP before deploying or pushing** until user explicitly confirms release.