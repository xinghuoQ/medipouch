# 家医袋 · 开发进度

## M1 — Project Scaffold, IndexedDB & Medical Knowledge Assets ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- 脚手架：Vite 8 + React 19.3 + TypeScript 7 + Tailwind CSS v4（`@tailwindcss/vite`）+ Dexie 4 + Recharts 3 + lucide-react + html-to-image + Capacitor 9。
- IndexedDB：`src/db/dexieDb.ts` 定义 6 张表 `members` / `visits` / `labRecords` / `medications` / `vitals` / `appSettings`。
- 知识资产：
  - `src/data/labReferenceDb.json`：63 个检验指标，含别名、性别/年龄分层参考区间、红旗阈值；HGB / UA / CREA 分性别。
  - `src/data/drugRulesDb.json`：90 种药品（通用名/商品名/活性成分/过敏类别/默认用法）+ 31 对 DDI。
  - `src/data/guidelineRagDb.json`：67 条指南片段（targetGroups / keywords）。
- 演示种子：`src/data/demoSeed.ts` 幂等播种 4 个档案袋（爸爸 / 妈妈 / 宝宝 / 我），固定主键 + `appSettings.seedVersion` 防重复；「我」的 PIN 为 SHA-256("1234")。
- 临时入口：`src/App.tsx` 仅用于验证 M1 播种（M2 将被 `ShelfHome` 替换）。

### 新增文件

```text
package.json
tsconfig.json
vite.config.ts
capacitor.config.ts
index.html
src/main.tsx
src/App.tsx
src/index.css
src/types.ts
src/db/dexieDb.ts
src/data/demoSeed.ts
src/data/labReferenceDb.json
src/data/drugRulesDb.json
src/data/guidelineRagDb.json
```

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）stdout：

```text
vite v8.4.2 building client environment for production...
transforming...
✓ 20 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-BGlVKAR0.css   10.49 kB │ gzip:   2.91 kB
dist/assets/index-BnKpMbJu.js   324.65 kB │ gzip: 102.41 kB
✓ built in 214ms
```

数据校验 stdout：

```text
labReferenceDb: items 63 / uniqueIds 63 / bad 0
drugRulesDb:    drugs 90 / ddi 31 / badDrugs 0 / dangling [] / badSev 0
guidelineRagDb: snippets 67 / uniqueIds 67 / bad 0 / child 9 / elder 57 / badGroups 0
```

浏览器首屏（http://localhost:4173）：首次加载显示 4 个成员卡片，刷新后仍为 4 个且无重复 —— **PASS**。

---

## M2 — ShelfHome View & Per-Pouch PIN Lock ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `ShelfHome`：紧凑顶栏（标题 / 1 行非诊断免责声明 / 大字模式开关 / `+ 新建档案袋`）、可关闭的 20 秒快速体验横幅（`试拍重复用药拦截`、`看爸爸30秒复诊卡`，含 `演示样例` 徽章）。
- 物理文件夹标签卡片：4 种 pastel 主题（amber / mint / yellow / slate），标签显示关系，徽章展示慢性病标签、今日待服药数、异常/上升趋势数、红色过敏药丸；「指标平稳」占位。
- PIN 锁：4 位数字键盘 + Web Crypto SHA-256 校验；锁定袋隐藏全部敏感徽章并提示「敏感信息已加密锁定」；演示袋显示 `演示密码 1234`。
- 新建 / 编辑 / 加锁 / 解除锁定弹层：称呼、关系、性别、出生年份、血型、主题色、过敏史、慢性病、紧急联系人、4 位 PIN，保存写入 Dexie 并即时刷新档案架。
- `BottomNav`：固定 3 栏（档案架 / 中央凸起圆形 `拍一张` / 去医院），触摸目标 ≥44px，`env(safe-area-inset-bottom)` 适配。
- `App.tsx` 改为 4 视图状态容器；`PouchDetail` / `CaptureFlow` / `HospitalHub` 暂为占位页（M3/M5/M7 接入），演示横幅路由已打通。
- 大字模式持久化到 `appSettings.elderMode`，刷新后保持。
- 徽章统计为临时轻量实现（`buildProvisionalSummary`），M4 接入 `snapshotBuilder` 后替换。

### 新增 / 修改文件

```text
src/pages/ShelfHome.tsx      (新增)
src/components/BottomNav.tsx (新增)
src/components/PinModal.tsx  (新增，导出 sha256Hex)
src/App.tsx                  (重写为视图容器)
PROGRESS.md
```

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2219 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-DU7-TjCS.css   30.55 kB │ gzip:   6.09 kB
dist/assets/index-C6DWHnCK.js   369.92 kB │ gzip: 116.19 kB
✓ built in 1.34s
```

390×844 headless Edge（CDP）实测：

```text
seeded: true                         cards: 4
firstCardTop: 211 (<= 220)
scrollWidth: 390 / innerWidth: 390  (shelf / capture / hospital 均为 0 横向溢出)
pinDialogOpened: true               pinDemoHint: true (演示密码 1234)
pinUnlockedNavigates: true
createPouchSaved: true              createdVisible: true
afterReload: cards 5, createdPersisted true, lockedMaskPersisted true
pinAfterReload: true
consoleErrors: []                   pageErrors: []
关闭演示横幅后 firstCardTop: 122
```

---

## M3 — PouchDetail (Timeline, Lab Trends, Meds Check-In & Elder TTS) ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `PouchDetail` 吸顶成员头：姓名/关系、性别年龄、血型、慢性病标签、红色过敏药丸、常驻红白 `ICE 急救卡` 按钮（跳转 HospitalHub）。
- 三个子标签：
  - **看病时间轴**：倒序就诊卡渲染 SOAP（主诉/现病史/诊断/医嘱）、关联化验/用药 chips、附件缩略图（点击放大）；新增/编辑弹层（图片压缩 ≤1000px JPEG 0.72、关联勾选）；删除二次确认，附件随记录级联删除。
  - **体检与指标**：按 `testDate + hospital` 分组；状态徽章 偏高 amber / 偏低 teal / 红旗警报 red / 正常 emerald，未匹配（unknown）与 BMI 不渲染判定徽章；点击指标打开 Recharts 纵贯折线 + 参考区间阴影 + 黄色上升趋势横幅。
  - **在吃什么药**：近 7 天服药率（PRN 不计入）、今日时段打卡写回 Dexie、`每日定时服药` 与 `必要时服用（PRN）` 分区。
- 大字模式：`main` 基准字号 18px / 行高 28px、增强对比；`🔊 念给我听`（今日用药 / 最近异常指标摘要），`speechService` 使用 `zh-CN`、rate `0.85`，播放/停止切换并在切标签/卸载时停止。
- `App.tsx` 详情占位替换为真实 `PouchDetail`；ICE 按钮路由到 `hospital` 视图。
- 检验评估与趋势判断暂为页面内实现，M4 将由 `src/engine/labEvaluator.ts` / `trendAnalyzer.ts` / `snapshotBuilder.ts` 取代。

### 新增 / 修改文件

```text
src/pages/PouchDetail.tsx    (新增)
src/services/speechService.ts (新增)
src/App.tsx                   (详情视图接入)
PROGRESS.md
```

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2821 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-CQZ6_2cM.css   36.81 kB │ gzip:   7.04 kB
dist/assets/index-CkPtCcAY.js   820.83 kB │ gzip: 243.69 kB
✓ built in 1.97s
（提示：单 chunk >500kB，Recharts 体积原因，非错误）
```

390×844 headless Edge（CDP）实测：

```text
seeded 4 pouches
dad timeline: 血压控制复诊 / 主诉+现病史+诊断+医嘱 / 关联生化检查+络活喜 / ICE 急救卡 = true
dad labs: 空腹血糖 3 条 / 正常徽章 / 参考 3.9 – 6.1 = true
chart: rising banner true / 3 points / 5.6+5.9+6.08 / 市第一+市第二人民医院 / svg 1
meds: 服药率显示 / 络活喜+通用名 / 格华止 / PRN 分区 = true
check-in: 早上 aria-pressed true → false，刷新后保持 false
elder: main font-size 18px / line-height 28px / scrollWidth 390 = innerWidth 390
TTS: utterance "今天的用药安排…" / lang zh-CN / rate 0.85 / voice Microsoft Huihui
     play → 停止朗读 (aria-pressed true) → stop → 念给我听，cancel 调用 2 次
mom: 偏高徽章 + TC 5.8/5.6 true；baby: 过敏 青霉素类 + 美林 PRN true
me: PIN 1234 解锁后详情渲染，空时间轴提示 true
consoleErrors: []   pageErrors: []
```

---

## M4 — 3-Layer Deterministic Rules Engine & 30-Case Verification ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `src/engine/labEvaluator.ts`：别名归一（rawName 大小写/空白容错 → canonicalId 兜底）、性别+年龄分层区间选择、红旗阈值判定；未匹配/缺值/无区间 → `unknown`；BMI 仅返回数值（`status` 恒 `unknown`、`isBmi=true`）。
- `src/engine/trendAnalyzer.ts`：跨院序列按 `canonicalId` 归一 + 日期升序；最近 ≥3 点严格递增且最新值 ≥ 上限×0.9 或升幅 ≥ 参考跨度 25% → `rising_toward_limit`（即使最新值仍 normal）；对称规则判定 `falling_toward_limit`；`buildTrendAlerts` 汇总全部指标（BMI 排除）。
- `src/engine/cdssChecker.ts`：`duplicate_ingredient`（critical，成分重叠与商品名无关，支持仅通用名经规则库解析）、`ddi`（critical/warning，DDI 对无序双向匹配）、`allergy`（critical，过敏类别命中）；`checkActiveMedications` 对全部在用药互查并去重。
- `src/engine/snapshotBuilder.ts`：聚合三层为 `DeterministicSnapshot`（单一事实来源）；`computeMedStats` 近 7 天服药率（PRN 排除、日期不早于 startDate）+ 今日待服/已服统计。
- `scripts/verify_rules.mjs`：Node ESM，利用 Node ≥23.6 原生 TS 类型剥离 + `registerHooks`（无扩展名解析补 `.ts`、JSON 转 ESM 默认导出）直接加载引擎源码，零新增依赖；30 条临床边界断言。
- `ShelfHome.tsx`：删除 `buildProvisionalSummary` 及页内别名索引，徽章（今日待服/异常数/上升趋势数）改由 `buildDeterministicSnapshot` + `computeMedStats` 驱动。
- `PouchDetail.tsx`：删除页内 `evaluateLabItem` / `analyzeRising` / `collectSeries` / `computeMedStats` 临时实现，全部改用 `src/engine/` 导出；图表趋势横幅条件改为 `trendAlert === 'rising_toward_limit'`，UI 行为不变。

### 新增 / 修改文件

```text
src/engine/labEvaluator.ts     (新增)
src/engine/trendAnalyzer.ts    (新增)
src/engine/cdssChecker.ts      (新增)
src/engine/snapshotBuilder.ts  (新增)
scripts/verify_rules.mjs       (新增)
src/pages/ShelfHome.tsx        (徽章接入快照)
src/pages/PouchDetail.tsx      (评估/趋势/服药统计接入引擎)
PROGRESS.md
```

### 验证记录

`node scripts/verify_rules.mjs` 退出码 0，stdout（节选）：

```text
PASS 01 HGB 男性 125 g/L → low（男性下限 130）
PASS 05 未匹配指标 → unknown 且 canonicalId=null
PASS 07 BMI 27 → 仅数值，status=unknown 且 isBmi=true
PASS 09 空腹血糖/GLU/FBG 三别名归一到 GLU
PASS 12 5.6→5.9→6.08 触发 rising_toward_limit
PASS 13 最新 6.08 仍 normal 但趋势照样预警
PASS 22 络活喜在用 + 压氏达 → duplicate_ingredient critical（氨氯地平）
PASS 24 青霉素类过敏成员 + 阿莫西林 → allergy critical
PASS 26 阿司匹林在用 + 布洛芬 → ddi warning
PASS 29 PRN 排除服药率：宝宝 null；爸爸 16/21=76%（固定日期）
PASS 30 爸爸快照聚合：age 62 / 3 条评估 / GLU 上升预警 / 2 种在用药 / 无安全警报
----------------------------------------
30/30 PASS
```

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2826 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-CQZ6_2cM.css   36.81 kB │ gzip:   7.04 kB
dist/assets/index-Dkj8vKVV.js   848.65 kB │ gzip: 250.04 kB
✓ built in 2.48s
（提示：单 chunk >500kB，Recharts 体积原因，非错误）
```

浏览器冒烟（http://localhost:4173，引擎接线回归）：

```text
档案架 4 卡片；爸爸徽章「上升趋势 1」「今日待服药 2」
爸爸 → 体检与指标 → 空腹血糖 6.08 → 图表 3 点（01-15/05-20/09-25）+ 参考 3.9–6.1
黄色横幅「上升趋势提醒：最近 3 次检测持续上升（5.6 → 6.08），已接近参考上限…」
console messages: (none) —— PASS
```

## M5 — Stateless AI Proxy, PII Redaction, Real VLM Capture & HITL ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `api/ai-proxy.ts`：Vercel Edge / Cloudflare Workers 兼容（仅 Web 标准 API，零 Node 依赖）。`vision_extract` 严格 JSON 提取（读不清字段置 null + lowConfidenceFields，严禁编造）；`chat_stream` 上游 SSE → 标准 `data: {"delta"}` 帧 + `[DONE]`；内存级限流 设备 10/日 + 全局 200/日，BYOK 头（X-BYOK-Key/BaseUrl/Model）直通免限流；429 精确文案「今日公网体验额度已用完…」；缺 key 503 / 上游失败 502 显式中文错误，绝不 mock 成功；零 PHI 落盘。支持 `DOUBAO_API_KEY`（Ark，可配 VLM/CHAT 模型）或 `OPENAI_API_KEY` 兼容 env。
- `src/services/aiClient.ts`：持久化 `X-Device-Id`（localStorage uuid）、从 `appSettings` 读 BYOK、`visionExtract` JSON 调用 + `chatStream` SSE 解析器（M6 复用）、`AiError` 四类错误（network / missing_key / rate_limit / server）。
- `src/components/PiiRedactCanvas.tsx`：Pointer 事件黑条笔刷（触摸/鼠标，touch-action:none），归一化笔画支持撤销/重置；导出遮罩后 ≤1000px JPEG 0.72 压缩图。
- `src/pages/CaptureFlow.tsx`：成员选择 + `<input accept="image/*" capture="environment">` 拍照/上传 → 涂抹 → 识别 → HITL 核对表单（lowConfidenceFields / null 字段黄框留空 + 「请人工核对」标签 + 置信度显示）；`drug_box` 实时 `checkMedicationSafety`，critical/warning 红/黄横幅置于保存按钮之前，critical 禁用保存（已拦截）；`lab_report` 候选单据并入既有记录做确定性趋势预览（黄色横幅）；保存写入 Dexie（药品/化验/病历），跳转档案详情。顶部 2 个「演示样例」一键演示；真实失败显式中文错误 + `重试` / `转为手动录入`（手动模式支持三类单据切换），绝不静默回退演示数据。
- `src/App.tsx`：capture 占位替换为真实 `CaptureFlow`，保存后路由到 `PouchDetail`；档案架演示横幅直达对应演示。
- `vite.config.ts`：dev/preview 中间件挂载与生产同一 `handleRequest`（Node req → Web Request 适配），本地可验证真实链路；`tsconfig.json` 开启 `allowImportingTsExtensions`。

### 新增 / 修改文件

```text
api/ai-proxy.ts                  (新增)
src/services/aiClient.ts         (新增)
src/components/PiiRedactCanvas.tsx (新增)
src/pages/CaptureFlow.tsx        (新增)
src/App.tsx                      (capture 视图接入)
vite.config.ts                   (dev/preview 代理中间件)
tsconfig.json                    (allowImportingTsExtensions)
PROGRESS.md
```

### 验证记录

`node scripts/verify_rules.mjs` 回归：`30/30 PASS`（退出码 0）。

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2829 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-Du5vwKVx.css   39.47 kB │ gzip:   7.55 kB
dist/assets/index-CcKLvD1a.js   878.26 kB │ gzip: 257.42 kB
✓ built in 1.63s
（提示：单 chunk >500kB，Recharts 体积原因，非错误）
```

390×844 headless Edge（CDP）+ 本地 OpenAI 兼容 mock 上游（验证真实代理链路，非应用内 mock）实测 `27/27 PASS`：

```text
T1a 档案架横幅直达演示1 红色拦截 229ms (<3000)；演示样例徽章；critical 保存禁用
T2a 演示2 上升趋势预警 814ms (<3000)；空腹血糖 5.6→6.3；保存后详情可见市第三人民医院 6.3
T2d IndexedDB dadLabs=4 且新记录 isDemo=true
T3a capture scrollWidth<=innerWidth；首个演示按钮 top=100 (<=220)
T3c 涂抹黑条 rgb=15,23,42；T3d 撤销恢复 rgb=255,255,255
T3e 缺 key → 503 显式中文错误 + 转为手动录入（无演示回退、未进 HITL）
T4a BYOK 真实链路：遮罩图 → /api/ai-proxy → mock VLM → HITL
T4b 置信度 62%；T4c hospital/数值 null → 黄框留空；T4d testDate/肌酐 预填
T4e 代理转发 Authorization=Bearer probe-key + data:image/jpeg;base64（遮罩压缩 9819 vs 原图 22106）
T4f 人工补全（医院/88）保存 → IndexedDB 含遮罩图；T5 刷新后保持
T6 手动录入 宝宝+阿莫西林 → 过敏冲突：青霉素类 critical 拦截
T7 SSE：content-type=text/event-stream，data: {"delta":…} 帧 + data: [DONE]
T8a 设备限流：1..10=503，第11次=429；T8b 429 文案精确匹配
T8c BYOK 免限流（上游不可达 → 502，非 429、非 mock）
T8d 全局 200/日 封顶（total503=200 后 429）
T9a 档案架无横向溢出；T9b consoleErrors=[] pageErrors=[]
（network log 205 条为限流/缺 key 探针的预期 HTTP 503/429/502 响应）
```

---

## M6 — Local RAG Retriever & Dual-Mode SSE AI Assistant ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `src/engine/ragRetriever.ts`：纯确定性本地 RAG。人群门控（child<14 / elder≥60 / adult，`targetGroups` 含成员组或 `all`）；查询扩展（检验 canonicalId/标准名/别名 + 药品通用名/商品名/活性成分整组扩展，白名单关键词命中，未命中退化 CJK 二元组）；BM25 打分（k1=1.5、b=0.75，标题×3/关键词×3/正文×1 权重，idf 含平滑），同分按 id 升序保证可复现；返回带分数 Top 3。`buildSnapshotQuery` 从快照提取慢性病+异常/趋势指标+在用药名作模式 A 检索词。
- `src/components/AiAssistantDrawer.tsx`：底部抽屉（86dvh，max-w-430，safe-area 适配），双模式分段切换：
  - **解读当前档案袋**：打开即自动将 `DeterministicSnapshot` + 引擎 Top3 片段送 `chat_stream`（snapshot_explain），流式输出异常/趋势/安全警报解读与「复诊问医生的 3 个问题」；支持停止生成（AbortController，保留部分文本）与重新解读。
  - **循证健康问答**：输入框 + 按年龄组快捷 chips（儿童/成人老人各 3 条）→ 本地 `retrieveGuidelines` → rag_qa 流式回答。
  - SSE 增量经 rAF 合帧渲染（避免逐 token setState 卡顿）；每条回复下 2 个折叠溯源面板：`查看参考指南原文（白名单）`（sourceName/标题/全文/匹配分）与 `查看本次解读依据的档案快照`（格式化 JSON）；1 行非诊断声明常驻。
  - 缺 key/429/网络错误：显式中文错误横幅 + 重试按钮，绝不静默回退演示数据；关闭/卸载即中断流。
- `src/pages/PouchDetail.tsx`：头部新增 `AI 助手` 入口（≥44px），抽屉快照由 `buildDeterministicSnapshot` 引擎产物驱动（打开时按需计算）。

### 新增 / 修改文件

```text
src/engine/ragRetriever.ts          (新增)
src/components/AiAssistantDrawer.tsx (新增)
src/pages/PouchDetail.tsx            (AI 助手入口 + 抽屉接线)
PROGRESS.md
```

### 验证记录

`node scripts/verify_rules.mjs` 回归：`30/30 PASS`（退出码 0）。

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2832 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-B6GbxuLR.css   41.42 kB │ gzip:   7.91 kB
dist/assets/index-gT5GhhyH.js   934.69 kB │ gzip: 277.21 kB
✓ built in 2.61s
（提示：单 chunk >500kB，Recharts 体积原因，非错误）
```

RAG 引擎确定性断言（临时脚本，Node 原生 TS 剥离加载源码）`10/10 PASS`：

```text
R1 年龄分组边界 13/14/59/60；R2 child 检索全部 child/all；R3 elder 排除 child-only
R4 络活喜 → 氨氯地平/压氏达/苯磺酸氨氯地平片；R5 空腹血糖 → glu/fbg
R6 Top3 限制+分数降序；R7 同输入两次结果完全一致；R8 血压查询 Top1 相关
R9 任意查询不抛错；R10 快照检索词组成正确
```

390×844 headless Edge（CDP）+ 本地 OpenAI 兼容 mock 上游（验证真实代理链路，非应用内 mock）实测 `27/27 PASS`：

```text
T0 播种 4 袋；爸爸详情 AI 助手入口存在
T1 抽屉打开自动 SSE：文本逐 token 增长；全文与上游一致（含 3 个问医生问题）；0 横向溢出
T2 每条回复 2 个溯源面板；白名单面板展开含《中国…》来源/标题/匹配分；
   快照面板展开含 labEvaluations/trendAlerts/6.08；展开后 0 横向溢出
T3 代理转发 mode=snapshot_explain + Bearer；快照=引擎产物（爸爸/62/3评估/GLU上升/2在用药）；
   ragSnippets 与本地引擎 Top3 逐字段一致（含分数）
T4 模式切换/关闭按钮高度 >= 44px
T5 模式 B chips 问答：SSE 全文一致；mode=rag_qa + userQuery + Top3 与引擎一致；用户气泡渲染
T6 手动输入（爸爸问儿童问题）：elder 门控，无 child-only 片段送入 LLM
T7 停止生成：保留部分文本、无错误横幅（首个 delta 前中止则移除空气泡）
T8 设备限流：恰好 10 次真实请求后，第 11 次 429 精确文案「今日公网体验额度已用完…」+ 重试；0 横向溢出
T9 缺 key（4174 无 env）：显式中文错误「服务端未配置 AI API Key…」+ 重试，无演示回退
T10 consoleErrors=[] pageErrors=[]
```

截图证据：`%TEMP%\m6probe\shots\`（01_explain_streamed / 02_provenance_expanded / 03_qa_answer / 04_rate_limit_banner / 05_missing_key_banner）。

---

## M7 — HospitalHub (30s 复诊一页纸 / ICE 急救卡 / AES-GCM 备份) ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `src/pages/HospitalHub.tsx`：
  - 成员切换 pills（主题色点 + 锁定图标）；锁定袋进入 PIN 门控，解锁后才加载该成员数据；切换成员按 `memberId` 重新读取 Dexie。
  - **复诊一页纸**：姓名/关系/年龄/性别/血型、红底过敏横幅（无过敏为绿色「无已知药物过敏」）、慢病标签、在服定时用药（商品名 + 通用名 + 剂量 + 频次，PRN 不计入）、近期异常指标（按 canonicalId 去重取最新，偏高端 amber / 偏低 teal / 红旗 red，含参考区间）、趋势提醒（rising/falling 黄色横幅）；全部数值来自 `buildDeterministicSnapshot` 引擎产物。
  - `一键保存高清长图`：`html-to-image` `toPng(node, { pixelRatio: 2, backgroundColor: '#ffffff' })`，卡片内部全部使用内联 hex 色值（规避 Tailwind v4 oklch 在 SVG foreignObject 的兼容风险），下载文件名 `复诊一页纸_<成员>_<日期>.png`。
  - 加密备份：`导出本袋` / `导出全部` / `导入 .medipouch.json`，4–8 位密码弹层，导出/导入错误中文提示；导入成功后刷新成员列表。
  - BYOK 紧凑弹层：保存/清除 `byokApiKey`、`byokBaseUrl`、`byokModel` 至 `appSettings`，显示「已配置/未配置」状态与「不占公网额度」说明。
- `src/components/IceCardOverlay.tsx`：全屏红白高对比离线急救卡，血型大字、过敏红区、慢病、在服药物（PRN 标注「必要时」）、`tel:` 一键拨打紧急联系人、关闭按钮 44px；纯本地数据渲染，断网可打开。
- `src/engine/cryptoBackup.ts`：PBKDF2-SHA256（150,000 次，16B salt）派生 256-bit AES-GCM 密钥（12B IV）；信封 `medipouch-backup`（format/version/scope/createdAt/kdf/cipher/data）；单袋导出含成员 + 关联就诊/化验/用药/体征，全部导出不含 `appSettings`（避免备份 BYOK 与设备标识）；导入解密失败显式报错「备份密码错误或文件已损坏，请重新输入」；非破坏合并仅 `bulkAdd` 本机不存在的 id，绝不覆盖或删除现有记录。
- `src/App.tsx`：`hospital` 占位页替换为真实 `HospitalHub`（members / initialMemberId / unlockedIds / onUnlock / onMembersChanged）。
- 顶部操作行放置 `保存高清长图` 与 `ICE 急救卡（离线）`，避免被固定 BottomNav 中央凸起相机按钮遮挡。

### 新增 / 修改文件

```text
src/pages/HospitalHub.tsx           (新增)
src/components/IceCardOverlay.tsx   (新增)
src/engine/cryptoBackup.ts          (新增)
src/App.tsx                         (hospital 视图接入)
PROGRESS.md
```

### 验证记录

`node scripts/verify_rules.mjs` 回归：`30/30 PASS`（退出码 0）。

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2845 modules transformed.
dist/index.html                   0.69 kB │ gzip:   0.47 kB
dist/assets/index-BYkuqoKq.css   44.00 kB │ gzip:   8.32 kB
dist/assets/index-D4nYwvhU.js   980.01 kB │ gzip: 290.92 kB
✓ built in 1.86s
（提示：单 chunk >500kB，Recharts 体积原因，非错误）
```

390×844 headless Edge（CDP，全新 profile）实测 `41/41 PASS`：

```text
T0 播种 4 袋；去医院渲染复诊一页纸
T1 爸爸：62 岁/男/血型 A/高血压/2型糖尿病；络活喜（苯磺酸氨氯地平片）+ 格华止（盐酸二甲双胍片）；
   无异常指标 + 空腹血糖 5.6→6.08 上升趋势；无过敏绿色横幅；0 横向溢出
T2 妈妈：总胆固醇 5.6 偏高 + 参考区间；0 横向溢出
T3 宝宝：红底过敏横幅（青霉素类，rgb(220,38,38)）；PRN 美林不计入每日定时用药
T4 「我」锁定袋需 PIN；1234 解锁后 22 岁一页纸渲染；0 横向溢出
T5 真实 toPng 输出：复诊一页纸_爸爸_2026-12-10.png 716×1128（卡片 358×564.19 ×2），160,087 bytes；
   卡片 scrollHeight=562=clientHeight（无内部裁切）
T6 ICE：A 型/高血压/2型糖尿病/络活喜/格华止/妈妈 13800000001；tel:13800000001；
   断网（Network offline）后仍可打开；0 横向溢出
T7 加密导出：家医袋备份_爸爸_2026-12-10.medipouch.json 6,069 bytes；
   format=medipouch-backup / scope=single / PBKDF2 150000 / AES-GCM / ciphertext 5,744 chars；
   密文不含络活喜/氨氯地平/m_dad 明文
   清库（删除 m_dad 及关联 9 条）→ 刷新剩 3 袋（seedVersion 防止重复播种）
   错误密码 0000 → 「备份密码错误或文件已损坏，请重新输入」且弹层不关闭
   正确密码 2468 → 新增 10 条（1 成员 + 2 就诊 + 3 化验 + 2 用药 + 2 体征），逐记录 stable-JSON 100% 一致
   重复导入同文件 → 新增 0 / 跳过 10，非破坏合并不重复不覆盖
T8 BYOK：保存 sk-m7-probe / https://example.com/v1 / probe-model 至 appSettings；刷新后仍「已配置」；
   清除后三键删除并回到「未配置：使用公网体验额度」
T9 1280×800：0 横向溢出，卡片宽 398（保持 390 设计基线）
T10 consoleErrors = 0；pageErrors = 0
```

截图与导出物：`%TEMP%\m7probe\shots\`（01_hospital_summary / 02_ice_card / 03_after_restore / 04_byok_section / 05_wide_hospital）、`%TEMP%\m7probe\downloads\`（PNG + .medipouch.json）。

### 未开始

无。M1 – M8 全部完成。

---

## M8 — PWA/Capacitor Packaging & Dual Automated Verification ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- **PWA**：
  - `public/manifest.json`：`家医袋` / zh-CN / `standalone` / `portrait` / theme `#0f766e`，图标 192、512（any）+ 512（maskable）。
  - `public/icons/`：纯 Node 生成 4 张 PNG（icon-192 / icon-512 / icon-maskable-512 / apple-touch-icon-180），青绿圆角底 + 白色医疗十字；`public/favicon.svg`。
  - `index.html`：manifest / favicon / apple-touch-icon / apple-mobile-web-app-* / mobile-web-app-capable 声明。
  - `vite.config.ts`：接入 `vite-plugin-pwa` 2.0（`generateSW`、`autoUpdate`、`manifest: false` 使用手写 manifest、`skipWaiting`/`clientsClaim`、navigateFallback 且 `/api/*` 排除在回退之外）；构建产出 `dist/sw.js` + `dist/workbox-*.js`，precache 15 entries（1010.88 KiB）。
- **Capacitor**：核验 `capacitor.config.ts` 已符合 `appId: 'com.medipouch.app'`、`appName: '家医袋'`、`webDir: 'dist'`，无需修改。
- **`scripts/ui_probe.mjs`**（Playwright + 已安装 Edge/Chrome channel）：
  - 自动拉起 `vite preview`（4173，strictPort），390×844 与 1280×800 双视口巡检。
  - 覆盖 ShelfHome / PouchDetail / CaptureFlow / HospitalHub，触发 Demo1 重复用药拦截与复诊一页纸。
  - 断言 `consoleErrors === 0`、`pageErrors === 0`、各视图 `scrollWidth <= innerWidth`、首卡片 `getBoundingClientRect().top <= 220`。
  - PWA 附加检查：manifest 可访问且含 192/512/maskable；SW 注册激活；Workbox precache（按路径匹配 `index.html` + 静态资源）；断网刷新仍可从预缓存渲染档案架。
  - 390px 截图输出至 `artifacts/probe/`（7 张）。

### 新增 / 修改文件

```text
public/manifest.json                (新增)
public/favicon.svg                  (新增)
public/icons/icon-192.png           (新增)
public/icons/icon-512.png           (新增)
public/icons/icon-maskable-512.png  (新增)
public/icons/apple-touch-icon-180.png (新增)
scripts/ui_probe.mjs                (新增)
index.html                          (PWA 声明)
vite.config.ts                      (VitePWA 离线预缓存)
package.json                        (devDeps: vite-plugin-pwa / playwright-core)
artifacts/probe/*.png               (探针截图)
PROGRESS.md
```

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
vite v8.4.2 building client environment for production...
✓ 2845 modules transformed.
dist/registerSW.js                0.13 kB
dist/index.html                   1.22 kB │ gzip:   0.63 kB
dist/assets/index-BYkuqoKq.css   44.00 kB │ gzip:   8.32 kB
dist/assets/index-D4nYwvhU.js   980.01 kB │ gzip: 290.92 kB
✓ built in 2.62s
PWA v2.0.0
mode      generateSW
precache  15 entries (1010.88 KiB)
files generated
  dist/sw.js
  dist/workbox-9c191d2f.js
```

`dist/` 含 `manifest.json`、`favicon.svg`、`icons/`（4 张 PNG）、`sw.js`、`workbox-9c191d2f.js`、`registerSW.js`。

`node scripts/verify_rules.mjs` 退出码 0：`30/30 PASS`。

`node scripts/ui_probe.mjs` 退出码 0，`20/20 PASS`：

```text
PASS ShelfHome 首屏播种 4 个档案袋 — cards=4
PASS 首卡片 getBoundingClientRect().top <= 220 — firstPouchTop=210.5
PASS ShelfHome 390 无横向溢出 — scrollWidth=390 innerWidth=390
PASS manifest.json 可访问且含 192/512/maskable 图标 — icons=192x192,512x512,512x512
PASS Service Worker 注册并激活 — scriptURL=http://localhost:4173/sw.js
PASS Workbox 离线预缓存含 index.html 与静态资源 — entries=10
PASS 断网刷新仍可从预缓存渲染档案架（附加） — cards=4
PASS PouchDetail 渲染成员头与 ICE 入口
PASS PouchDetail 390 无横向溢出
PASS CaptureFlow 渲染演示入口
PASS CaptureFlow 390 无横向溢出
PASS Demo1 触发重复用药拦截（氨氯地平 critical） — elapsed=36ms
PASS Demo1 展示「演示样例」徽章
PASS CaptureFlow Demo1 HITL 390 无横向溢出
PASS 复诊一页纸含成员、过敏/慢病与在服用药区块
PASS HospitalHub 390 无横向溢出
PASS ShelfHome 1280 无横向溢出 — scrollWidth=1280 innerWidth=1280
PASS HospitalHub 1280 无横向溢出
PASS consoleErrors === 0 — count=0
PASS pageErrors === 0 — count=0
----------------------------------------
firstPouchTop: 210.5
consoleErrors: 0  pageErrors: 0
precache entries: 10（scripts 1）
M8 UI probe: 20/20 PASS
```

截图：`artifacts/probe/`（01_shelf_390 / 02_pouch_detail_390 / 03_capture_390 / 04_demo1_duplicate_alert_390 / 05_hospital_summary_390 / 06_shelf_1280 / 07_hospital_1280）。
