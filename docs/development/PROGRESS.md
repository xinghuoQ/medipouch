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

---

## V3-M0 — 移除大字（elderMode）功能 ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过

### 已完成

- `App.tsx`：删除 `elderMode` state、`toggleElder`、`appSettings.elderMode` 读写与向下传参（存量 IndexedDB 中的 `elderMode` 设置键不再读取，非破坏保留）。
- `ShelfHome.tsx`：删除「大字」开关按钮与 `Accessibility` 图标引用，全部 `elderMode` 条件字号还原为标准字号；顶栏保留 ⚙️ 设置 + `+ 新建档案袋`（📖 查药/指南按钮将于 V3-M3 加入并复核 390px 布局）。
- `PouchDetail.tsx`：删除 `elderMode` prop 与 19 处条件字号；`🔊 念给我听`（体检摘要 / 今日用药）改为**常驻显示**，`speechService.ts` 未改动（zh-CN / rate 0.85）。
- `AiAssistantDrawer.tsx`：删除 `elderMode` prop 与条件字号。
- `demoSeed.ts`：仅更新一处注释文案；`dexieDb.ts` / `index.css` 无改动（本就无 elder CSS / schema 关联）。
- 全库 `elderMode` / `大字` 出现次数：**0**。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2847 modules transformed.
dist/assets/index-Cb4IlB2r.css   45.52 kB │ gzip:   8.51 kB
dist/assets/index-DRaSqI-c.js   991.23 kB │ gzip: 293.49 kB
✓ built in 2.57s
PWA precache 15 entries (1023.33 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`30/30 PASS`。

`node scripts/ui_probe.mjs` 退出码 0：`32/32 PASS`（脚本本就无大字断言）：

```text
firstPouchTop: 122 (<= 220)
ShelfHome / PouchDetail / CaptureFlow / HospitalHub 390 与 1280 均 0 横向溢出
consoleErrors: 0  pageErrors: 0
screenshots: artifacts/probe/
```

---

## V3-M1 — Dexie 迁移 + 医疗数据资产增强 ✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过（含 V2→V3 旧库升级浏览器实测）

### 已完成

- `types.ts`：`MemberPouch` 新增可选 `surgeries?` / `transfusions?`；新增 `SymptomRecord`、`VaccineRecord`、`FeverMedClass`、`FeverMedLog`、`AntipyreticGuardStatus`、`DietaryWarningItem`（字段与 spec §3 一致）。
- `dexieDb.ts`：`version(2).stores` 新增 `symptoms: 'id, memberId, recordedAt'`、`vaccines: 'id, memberId, dueDate, status'`、`feverMedLogs: 'id, memberId, medClass, takenAt'`；`.upgrade` 对既有成员无损补 `surgeries: []` / `transfusions: []`，V1 数据零破坏。
- `drugRulesDb.json`：`version 3.0`，**91 药**（新增四环素类 `doxycycline` 盐酸多西环素片/强力霉素）全部补齐 `usageSummary`（通俗 1-2 句）+ `dietaryWarnings[]`：他汀/西柚+限酒、头孢&甲硝唑/服药及停药 7 天禁酒（双硫仑）、阿司匹林&NSAIDs/餐后防伤胃+忌酒+勿叠加复方感冒药、降压药&坦索罗辛/缓慢起身防体位性低血压、喹诺酮&四环素/避牛奶钙片铁剂间隔 2h、华法林/绿叶菜稳定、左甲状腺素/空腹与奶钙铁隔 4h、催眠药/严禁酒；外用药 `dietaryWarnings: []`。`ibuprofen_sr`/`ibuprofen_susp` 标记 `feverMedClass: 'ibuprofen'`，`paracetamol`/`acetaminophen_complex` 标记 `'acetaminophen'`。
- `cdssChecker.ts`：`DrugEntry` 扩展 `usageSummary` / `dietaryWarnings` / `feverMedClass?` 字段（检查逻辑未动）。
- `demoSeed.ts`：`SEED_VERSION` 保持 `m1-v1`（不整库重播，防覆盖用户编辑）；新增每次启动运行的幂等 `enrichV3Data()`：全员补默认数组；爸爸（isDemo 且为空时）补 `2019年 腹腔镜胆囊切除术`/`无输血史` + 新增在用 `立普妥（阿托伐他汀钙片）20mg 每晚`（固定 id `med_dad_atorvastatin`，含西柚禁忌）；宝宝补 `无手术史`/`无输血史` + 3 条疫苗（麻腮风第2剂 done、百白破第4剂 done、白破第1剂 upcoming 今天+7）+ 发热症状 38.6°C（now-3h）+ 布洛芬退烧日志（now-2h，冷却倒计时可见）+ 3 组身高体重生长点（112/115/118cm，19.5/20.4/21.2kg）。过期重锚仅限 `note='演示样例'` 记录（退烧日志>4h、症状>5d、upcoming 疫苗过期）。`DATA_TABLES`/清空/重置事务同步扩至 8 张数据表，重置会重建 V3 资产。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
dist/assets/index-DgQwh6nm.js   1,011.47 kB │ gzip: 299.36 kB
✓ built in 1.94s
PWA precache 15 entries (1043.09 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`30/30 PASS`。

`node scripts/ui_probe.mjs` 退出码 0：`32/32 PASS`：

```text
firstPouchTop: 122 (<= 220)
consoleErrors: 0  pageErrors: 0
screenshots: artifacts/probe/
```

**V2→V3 升级实测**（临时 Playwright 脚本，Edge headless + vite preview 4175）：手工构造 V1 旧库（2 成员无 surgeries、1 条旧药、seedVersion=m1-v1）后加载应用，15/15 PASS：

```text
PASS Dexie 升级到 version 2（IDB 内部 ×10） — version=20
PASS 成员数保持 2（不重播 V2 种子）
PASS 爸爸补演示手术/输血史 / 宝宝补默认手术/输血史
PASS 爸爸新增立普妥且不重复旧药 — meds=med_dad_amlodipine,med_dad_atorvastatin
PASS 疫苗 3 条（2 done + 1 upcoming） / upcoming dueDate = 今天+7
PASS 发热症状 1 条 38.6°C / 退烧日志 1 条（布洛芬 2 小时前）
PASS 生长曲线 6 点（3 身高 + 3 体重）
PASS 二次加载无重复记录
PASS consoleErrors === 0 / pageErrors === 0
V2->V3 upgrade probe: ALL PASS
```

---

## V3-M2 — 儿童守护套件（age<14 自动激活）✅

**完成日期**: 2026-12-10
**状态**: DoD 全部通过（含功能探针实测 20/20）

### 已完成

- `engine/pediatricGuard.ts`（新增，纯函数）：`evaluateAntipyreticGuard(logs, medClass, nowIso)` —— 布洛芬 6h / 对乙酰氨基酚 4h 最小间隔，24h 均 4 次锁；精确 `remainingCooldownMinutes`（向上取整防提前放行）、`dosesLast24h`、`canTakeNow`、`blockReason`（max_24h_reached 优先于 cooldown）；`maxLockReleaseAt` 计算次数锁最早解除时间；`PEDIATRIC_RED_FLAGS` 6 项权威红旗清单。**零剂量计算**。
- `components/PediatricPanel.tsx`（新增）：`PediatricPanel`（双退烧冷却卡：倒计时 + x/4 次 + 30s 心跳刷新 +「记录服药」；冷却/满次时红色 alertdialog 拦截弹窗，明示剩余等待时间与复方感冒药叠加警告；可折叠高热红旗清单；疫苗本：upcoming 倒计时/逾期提示 + 一键标记已种 + 自定义添加）与 `PediatricGrowthCard`（Recharts 身高/体重切换折线 + 快捷录入）。
- `PouchDetail.tsx`：`isPediatric = age < 14`；冷却套件置顶「在吃什么药」tab，生长曲线卡入「体检与指标」tab；其余 tab/视图结构未动。
- `ShelfHome.tsx`：儿童档案袋封面新增 `💉 N天后打疫苗` 天蓝徽章（取最早 upcoming dueDate，今天/逾期分支文案）；返回档案架时组件重挂载即刷新。

### 验证记录

`npm run build` 退出码 0：`✓ built in 1.88s`，PWA precache 15 entries (1060.43 KiB)。

`node scripts/verify_rules.mjs` 退出码 0：`30/30 PASS`。

`node scripts/ui_probe.mjs` 退出码 0：`32/32 PASS`，firstPouchTop=122，consoleErrors=0。

**M2 功能探针**（临时 Playwright 脚本，Edge headless 390×844 + vite preview 4176）20/20 PASS：

```text
PASS 首页宝宝袋显示疫苗倒计时徽章（7天后打疫苗）
PASS 宝宝袋自动显示退烧安全锁 / 布洛芬冷却倒计时可见 / 24h 已服 1/4 次
PASS 冷却期记录触发红色拦截弹窗（含剩余等待时间 + 复方感冒药叠加警告）
PASS 拦截后未写入新退烧日志 — count=1
PASS 对乙酰氨基酚允许记录（无拦截弹窗）/ 写入日志 +1 / 进入 4h 冷却
PASS 红旗清单展开 / 生长曲线折线渲染 / 体重切换 21.2 kg
PASS 390px 零横向溢出 — overflow=0
PASS 标记已种后返回首页疫苗徽章即时消失
PASS consoleErrors === 0 / pageErrors === 0
M2 pediatric probe: ALL PASS
```

## V3-M3 查药/指南抽屉 + 一键核对 ✅
- 已完成：新建 KnowledgeLookupModal.tsx 双 tab 抽屉（药说明书：91 药即时搜索商品名/通用名/成分 + 分类 chips + 琥珀色饮食禁忌卡 + 参考用法/过敏大类；指南库：67 条搜索 + 全部/长辈/成人/儿童筛选 + 展开全文 + sourceName 出处）；成员选择器 +「一键核对：能不能给X吃？」实时调用 checkMedicationSafety 出绿卡/红卡；指南「结合家人档案问 AI」经 AiAssistantDrawer 新增 initialQuestion prop 预填问答；ShelfHome 顶栏与 PouchDetail 头部新增紧凑 📖 按钮（data-knowledge-open）。
- 验证记录：npm run build 退出码 0（✓ built in 1.83s，PWA precache 15 entries）；node scripts/verify_rules.mjs → 30/30 PASS；node scripts/ui_probe.mjs → 32/32 PASS（firstPouchTop=122，console/pageErrors=0）；M3 临时功能探针 25/25 PASS：压氏达×爸爸→红卡「重复成分：氨氯地平（络活喜）」、阿莫西林×宝宝→红卡「过敏冲突：青霉素类」、蒙脱石散×爸爸→绿卡、搜索过滤 28ms、390px 顶栏/头部零横向溢出、AI 抽屉问答模式预填生效。

## V3-M4 手术输血/症状日记/长辈饮食禁忌 ✅
- 已完成：成员编辑弹窗新增手术史/输血史字段（splitHistoryTags 仅按顿号/逗号/分号分隔，保留条目内空格）；HospitalHub 复诊一页纸与 ICE 急救卡新增「手术史/输血史（术前重要）」节；PouchDetail 时间轴 tab 新增「就诊记录 | 症状日记」切换 + 快速记录弹窗（症状名/严重度 1–10 滑块/体温 30–45 校验/诱因/备注）+ 删除；cdssChecker 新增 collectDietaryWarnings，DeterministicSnapshot 附 dietaryWarnings 与近 7 天 recentSymptoms（PouchDetail/HospitalHub/查药问AI 均传入 symptoms）；≥60 岁「在吃什么药」顶部钉琥珀色「⚠️ 长辈服药饮食与行为禁忌」卡；medsSpeechText 追加禁忌朗读（speechService 默认 rate 0.85 zh-CN）。
- 验证记录：npm run build 退出码 0；node scripts/verify_rules.mjs → 30/30 PASS；node scripts/ui_probe.mjs → 32/32 PASS（firstPouchTop=122，console/pageErrors=0）；M4 临时功能探针 20/20 PASS：手术史编辑持久化（2019年 腹腔镜胆囊切除术、2021年 疝修补术）、爸爸禁忌卡含立普妥忌西柚/络活喜防头晕、TTS 捕获文本含禁忌且 rate≈0.85/lang=zh-CN、症状表单空名/非法体温拦截、新增头晕 7/10 37.8℃、ICE 卡与一页纸含手术输血史、一页纸含近 7 天症状、症状删除生效、390px 零横向溢出。

## V3-M5 体检 PDF 解析 + PII 脱敏 + 批量 HITL ✅
- 已完成：安装 pdfjs-dist 6.5.438；新建 src/engine/pdfReportParser.ts（浏览器本地提取 PDF 文本层；文本<40字符判扫描件→离屏 canvas 渲染前2页→压缩 JPEG Base64；redactPii 纯函数正则脱敏 18位身份证/11位手机号/姓名：xxx/住院号/体检号/门诊号/就诊号/病案号）；CaptureFlow 文件选择 accept="image/*,application/pdf"、标签「拍照 / 上传化验单或体检 PDF」，新增 pdf_preview 脱敏预览确认区（文本 PDF 显示脱敏后全文 pre、扫描件显示渲染页缩略图+隐私确认提示，原件不上传）；api/ai-proxy.ts 新增 action:"pdf_lab_extract"（批量提取全部化验行、null 不编造、lowConfidenceIndices、文本走 chatModel/页图走 vlmModel、max_tokens 4096）；aiClient 新增 pdfLabExtract；提取结果进入多行 HITL 核对屏（可编辑行、null 黄色高亮、复用 labEvaluator/trendAnalyzer 趋势预警、一键保存 labRecords）；无 key/离线显式中文报错+重试/转为手动录入兜底；ui_probe 按钮文案断言同步更新。
- 验证记录：npm run build 退出码 0（tsc 通过，✓ built in 3.72s，PWA precache 17 entries 1526.81 KiB，pdfjs worker 独立资产）；node scripts/verify_rules.mjs → 30/30 PASS；node scripts/ui_probe.mjs → 32/32 PASS（firstPouchTop=122，console/pageErrors=0）；M5 临时功能探针 27/27 PASS：redactPii 四类 PII 脱敏、headless Edge 现场生成文本/扫描 PDF、文本 PDF 本地提取+脱敏预览不含原始身份证/手机号/姓名、扫描件渲染前2页 JPEG、无 key 503 显式中文报错+手动录入兜底保存成功、mock 批量提取 3 行 HITL（null 黄色高亮可编辑补录 55）、一键保存 labRecords 日期/医院正确、390px 各屏零横向溢出、console/pageErrors=0。

## V3-M6 38/38 断言 + UI 探针扩展 + 重部署 ✅
- 已完成：verify_rules.mjs 扩至 38 条断言（31 布洛芬 2h 冷却拦截剩余 240min；32 布洛芬 6.5h 可服；33 对乙酰氨基酚 24h 4 次锁优先于冷却；34 对乙酰氨基酚 4.5h/2 次可服；35 collectDietaryWarnings 他汀忌西柚+头孢严禁饮酒；36 快照含 surgeries/transfusions/dietaryWarnings；37 近 7 天症状含入/8 天前排除；38 redactPii 身份证/手机号/姓名全脱敏）；types.ts DeterministicSnapshot.member 与 snapshotBuilder 补 surgeries/transfusions；ui_probe.mjs 新增 13 项 V3 探针（零大字、疫苗徽章、爸爸禁忌卡+症状日记 tab、宝宝冷却卡、查药抽屉+压氏达×爸爸红卡/阿莫仙×宝宝过敏红卡、PDF accept、各屏零溢出），截图新增 09_dad_dietary/10_baby_pediatric/11_knowledge_check。
- 验证记录：npm run build 退出码 0（✓ built，PWA precache 17 entries 1526.87 KiB）；node scripts/verify_rules.mjs → 38/38 PASS；node scripts/ui_probe.mjs → 45/45 PASS（firstPouchTop=122，consoleErrors=0，pageErrors=0，PNG 导出 716x1574）。
- 重部署：TRAE FunctionWeb 站点「家医袋」（37owa3x8i73ezqh4frx）部署 dep_6b1ac6f078abc91c644b2bf6 终态 succeeded（43s，progress 100%，截图已刷新），线上地址 https://37owa3x8i73ezqh4frx.traesite.cn（所有人可见）。自包含包：dist 前端 + server.mjs（Node 20 内置模块，0.0.0.0:8000）+ 编译后 ai-proxy.js（含 pdf_lab_extract）。V3 全模块（M0–M6）至此完成。

---

## V4-M1 — 5 口三代富家庭数据集（新增奶奶 78F + 全员富化）✅

**完成日期**: 2026-12-11
**状态**: DoD 全部通过（含 V3→V4 旧库升级浏览器实测 14/14）

### 已完成

- `types.ts`：`MedicationRecord` 新增可选 `course` / `efficacyNote` / `sourceType`（`startDate` 已有）；新增 V4 契约 `FollowUpPhotoStage` / `FollowUpPhoto` / `FollowUpScene` / `FollowUpAppealState` / `MedicareImportedDrug` / `MedicareImportedVisit`。
- `dexieDb.ts`：`version(3).stores({ followUpPhotos: 'id, memberId, stage, takenDate' })`，用药新字段向后兼容无需迁移。
- `drugRulesDb.json`：version 4.0，**94 药**（新增瑞舒伐他汀钙片「可定/瑞旨」含西柚+限酒禁忌、他克莫司软膏「普特彼」外用、生理性海盐水鼻喷雾剂「诺斯清」）；维生素D滴剂 brandNames 补「维生素D3软胶囊」；新增 **DDI032 阿司匹林+氯吡格雷**（warning，双联抗栓出血风险）→ 32 对 DDI。
- `demoSeed.ts`：`SEED_VERSION='v4.0'`；新增 `enrichV4Data()` 每次启动幂等运行——全部 V4 记录用 `seed-v4-*` 固定主键 `putIfAbsent`（缺失才写入，绝不覆盖用户记录）：
  - **奶奶（m_grandma，1948 年生 78 岁女，奶黄主题）**：B 型 / 头孢类抗生素过敏 / 冠心病支架术后+2型糖尿病+骨质疏松+阵发性房颤 / 2 条手术史+备血史；5 种在用药（拜阿司匹灵/波立维/可定/二甲双胍缓释片/钙尔奇D，均含 startDate+course+efficacyNote）；4 次纵贯就诊（心内/内分泌/骨科/眼科）；LDL-C 3 点 3.40→2.15→1.72 + HbA1c 3 点 7.8→7.1→6.8 + 空腹血糖 6.6 + 血红蛋白 112（偏低）；2 条 7 天内症状（头晕 4/10 起身过快、心悸 3/10 睡眠欠佳）；4 条家庭体征（2 血压+2 血糖）。
  - **爸爸**：既有 3 药无损补 course/efficacyNote + 新增第 4 药阿司匹林；补 2 次就诊（体检中心年检、社区医院续方，合计 4 次）；尿酸 452 偏高 + 甘油三酯 2.15 偏高；补 2 条家庭血压（合计 4 条）；2 条 7 天内症状（后颈发紧头胀 4/10、晚餐后泛酸 2/10）。
  - **妈妈**：补磺胺类药物过敏 / 2017 腹腔镜子宫肌瘤剔除术 / 无输血史 / 甲减慢病标签；3 药（优甲乐 50μg qd 含 TSH 回落 efficacyNote、立普妥 10mg qn、维生素D3软胶囊）；3 次就诊（内分泌甲功/体检随访/皮肤科面部湿疹）；TSH 3 点 6.8→5.1→4.6 + LDL-C 3.85 偏高；2 条 7 天内症状（面部泛红脱屑瘙痒 4/10、乏力畏寒 3/10）。
  - **宝宝**：双退烧日志对照——布洛芬 2h 前（红色冷却锁）+ 对乙酰氨基酚 8h 前（绿色可服，>16h 自动重锚）；6 剂 EPI（4 done + 白破+7 天 / 四价流感+21 天 upcoming）；6 点生长曲线（补 99/103/107cm 三个早期点与 V3 112/115/118 衔接）；3 次就诊（本次发热+过敏性鼻炎复查+支原体肺炎康复随访）；3 条发热症状 38.9→37.4→38.6℃；新增海盐水鼻喷雾剂护理药。
  - **我（PIN 1234）**：2 次就诊（皮肤科脂溢性皮炎初诊、校医院过敏性鼻炎复查）；氯雷他定 10mg qn + 他克莫司软膏外用（均含 efficacyNote）；2 条 7 天内症状；1 套全正常年度体检化验。
  - 演示症状/退烧日志 note='演示样例' 过期重锚（症状>5 天、APAP>16h），保证 7 天窗口与冷却演示长期可见。
- `SettingsDrawer.tsx`：重置按钮改「恢复默认示例家庭数据」（五口三代同堂），确认弹窗/成功提示同步更新；`DATA_TABLES` 扩至 9 张（含 followUpPhotos）。
- `ShelfHome.tsx` 无结构改动：5 袋自动渲染（奶奶占用奶黄主题，宝宝保持天空蓝）。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ built in 2.42s
dist/assets/index-CPzGzJfS.js   1,082.95 kB │ gzip: 317.93 kB
PWA precache 17 entries (1548.64 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`38/38 PASS`。

`node scripts/ui_probe.mjs`：`42/45 PASS`，firstPouchTop=122，consoleErrors=0，pageErrors=0，各屏 0 横向溢出。3 项 FAIL 均为 V3 旧期望（`cards===4` ×2、设置抽屉断言旧文案「恢复默认档案」），实测 cards=5 正确，探针断言按 spec 于 V4-M5 统一更新。

**V3→V4 升级实测**（临时 Playwright 探针，Edge headless 390×844 + vite preview 4179）14/14 PASS：

```text
PASS 全新播种 5 袋
PASS V3→V4 升级后 5 袋（新增奶奶） — cards=5
PASS 奶奶 78 岁卡片渲染 / 宝宝疫苗徽章仍在
PASS seedVersion 升级到 v4.0
PASS 奶奶成员 + 5 药写入 — meds=5
PASS 爸爸旧药无损补 efficacyNote
PASS 妈妈补磺胺类药物过敏
PASS 宝宝 6 疫苗 / 生长曲线 6 点（12 条）/ 双退烧日志 2 条
PASS 二次加载 seed-v4 记录数不变（无重复） — 61 -> 61
PASS consoleErrors === 0 / pageErrors === 0
V4-M1 upgrade probe: 14/14 PASS
```

## V4-M2 — 8 模块《复诊病情摘要》+ 皮肤科身体图 + 三阶段照片对比 ✅

### 改动

- `src/engine/snapshotBuilder.ts`：新增 `buildFollowUpSummary()`（8 模块确定性 payload 单一事实来源）与 `resolveDefaultScene()`（<14 → pediatric，否则 general）、`FOLLOW_UP_APPEAL_OPTIONS` 常量。全部临床条目由 IndexedDB 记录确定性计算：
  - 02 主诉自动聚合近 7 天症状（核心症状+程度 x/10+持续天数+峰值体温），支持患者快捷编辑覆盖；
  - 03 五节点时间轴（初诊/发病→确诊→治疗→随访/调药→本次复诊）由 visits + 用药 startDate 填充；
  - 04 场景化：通用=异常指标+趋势 Sparkline；儿科=体温曲线（38.5℃ 参考线）+ 双退烧 24h 安全锁 + 下一针疫苗倒计时 + 红旗提醒；皮肤科=身体图选区；
  - 05 治疗记录含 course/startDate/efficacyNote + CDSS 安全警报横幅；06 `hasPhotos` 标记；07 诱因+饮食禁忌+近期医嘱；08 五项诉求 chips。
- `src/components/DermBodyMapSvg.tsx`（新建）：纯内联 hex SVG 面部/身体选区（额头/双颊/鼻翼/下颌/躯干/四肢），键盘可达（role=button + Enter/Space），导出模式静态呈现；`DERM_SYMPTOMS`（泛红/脱屑/丘疹/瘙痒）。
- `src/components/FollowUpSummaryCard.tsx`（新建）：8 模块卡片，全内联样式保证长图导出；04+05 `auto-fit minmax(280px,1fr)` 宽画布并排/窄屏堆叠；主诉快捷编辑、诉求多选+自定义一行；三阶段照片（治疗前/治疗期间/目前状态）客户端压缩 JPEG ≤300KB（质量 0.8→0.4 递降+尺寸递缩）存 `followUpPhotos`（固定 id `fup_{memberId}_{stage}` 可更换/删除）；**0 照片时导出/打印完全隐藏 06 模块**，编辑态仅显示「+ 添加三阶段对比照」紧凑开关；页脚免责声明「患者自述整理摘要，非正式医疗病历，不包含实际诊断结论」。
- `src/pages/HospitalHub.tsx`：替换 V3 一页纸为 FollowUpSummaryCard；顶部三场景切换（通用/慢病复诊|儿科复诊|皮肤科复诊，成员切换自动回默认场景）；数据加载扩至 visits/followUpPhotos/feverMedLogs/vaccines；PNG 导出沿用 html-to-image `pixelRatio:2`（等效 spec scale:2，零新增依赖），导出前进入 exporting 模式（交互控件转纯文本、空 06 隐藏）；保留成员选择/PIN 锁/ICE 急救卡。
- `src/pages/PouchDetail.tsx`：新增 `MedEfficacyModal`（疗效反馈/疗程/开始日期，写回 db.medications），定时与 PRN 药行均加「疗效反馈」编辑按钮（min-h-11）+ 已有疗效反馈内联展示；症状 tab 副标题文案同步「复诊病情摘要」。
- `scripts/ui_probe.mjs`：仅导航等待文案 `复诊一页纸`→`复诊病情摘要`（最小适配，其余断言按 spec 留待 M5）。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ built in 2.05s
dist/assets/index-xGjPnKgP.js   1,104.28 kB │ gzip: 324.42 kB
PWA precache 17 entries (1569.67 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`38/38 PASS`（44 断言按 spec 于 M5 扩展）。

`node scripts/ui_probe.mjs`：`42/45 PASS`，firstPouchTop=122，consoleErrors=0，pageErrors=0，各屏 0 横向溢出；PNG 长图 716×3820（8 模块完整、Sparkline 3 点+参考虚线在位）。3 项 FAIL 仍为 V3 旧期望（`cards===4` ×2、设置抽屉旧文案），M5 统一更新。

**M2 专项临时探针**（Edge headless 390×844 + vite preview 4174）26/26 PASS：

```text
PASS 爸爸默认场景=通用/慢病
PASS 0照片编辑态显示 7 模块（06 隐藏） — 01,02,03,04,05,07,08
PASS 紧凑添加照片开关可见
PASS 爸爸治疗记录含络活喜+疗效反馈
PASS 爸爸时间轴5节点
PASS 主诉快捷编辑生效
PASS 诉求chip选中
PASS 展开后 06 模块出现
PASS 照片客户端压缩 ≤300KB 存入本机 — 原图=708597B 压缩后≈231573B
PASS 有照片 PNG 导出成功 — bytes=847868
PASS 删除照片后 06 隐藏
PASS 0照片导出期间 06 模块完全隐藏 — {"saw06":false,"toggleRemoved":true}（MutationObserver 实证）
PASS 0照片 PNG 导出成功 — bytes=675406
PASS 宝宝默认场景=儿科
PASS 儿科04含退烧安全锁+疫苗倒计时
PASS 皮肤科身体图渲染 / 额头区域可选中 / 表现chip泛红可选中
PASS 奶奶摘要含可定+LDL疗效+头孢过敏 / 默认场景=通用
PASS 妈妈摘要含优甲乐+磺胺过敏
PASS HospitalHub 390 无横向溢出 — scrollWidth=390
PASS 疗效编辑保存后列表可见 / 疗效备注已还原种子值
PASS consoleErrors === 0 / pageErrors === 0
M2 probe: ALL PASS
```

## V4-M3 — 国家医保局「连续用药管理」截图批量导入 + HITL + 批量 CDSS ✅

### 改动

- `api/ai-proxy.ts`：新增 `action: "medicare_history_extract"`（`MEDICARE_SYSTEM_PROMPT` 严格 JSON、temperature 0、max_tokens 4096）。契约 `{ sourceLabel: "国家医保局·连续用药管理", year: string|null, visits: MedicareImportedVisit[], lowConfidenceFields: string[] }`；`parseMedicareJson` 复用 fence 剥离 + `asNullableString/asNullableNumber`，缺失日期/机构/药名自动加入 lowConfidenceFields；未配置 Key 503 / 上游失败 502 均为显式中文错误（沿用既有模式），零 PHI 落盘不变。
- `src/engine/cdssChecker.ts`：
  - 过敏别名归一 `ALLERGY_CLASS_ALIASES`（头孢类抗生素/头孢类/头孢菌素→头孢菌素类；青霉素→青霉素类；磺胺类→磺胺类药物），`checkMedicationSafety` 过敏匹配改为归一后比较；**不做青霉素↔头孢交叉映射**（断言 25 仍 PASS）。
  - 新增 `checkMedicareImport(visits, activeMeds, memberAllergies)`：逐药 vs 既有在服 + 批内前序药做重复成分/DDI/过敏检查，并汇集规则库饮食禁忌（`MedicareDrugCheck[]`，纯确定性）。
- `src/services/aiClient.ts`：新增 `medicareHistoryExtract(imageBase64)` + `MedicareExtractResult`。
- `src/pages/CaptureFlow.tsx`：
  - start 屏新增模式 chip「药盒 / 化验单 / 体检 PDF」|「医保用药截图」，医保模式 helper 文案按 spec 原文；上传入口仅接受 image/*，文案「上传医保「连续用药管理」截图」。
  - 上传→涂抹脱敏→`medicare_history_extract`→新增 `medicare_hitl` 批量核对屏：来源标签+年份 chip；每条就诊/每种药可勾选、可编辑（日期/机构/科室/就诊类型/药名/规格/数量/单价）、可增删行；每药 toggle「导入为当前在服 | 仅记为历史购药」（默认历史）。
  - 勾选且「当前在服」的药实时 `checkMedicareImport`：红卡（重复成分/过敏/DDI critical）+ 黄卡（饮食禁忌）先于保存呈现；存在 critical 时保存按钮禁用「已拦截 · 请先咨询医生或药师」。
  - 一键确认：勾选就诊写 `db.visits`（chiefComplaint=医保购药清单，linkedMedIds 关联），勾选药写 `db.medications`（`sourceType: 'medicare_import'`，isActive=toggle，startDate=就诊日期，course=购药数量）。
  - API 未配置/失败：显式中文错误 + 「手动快速录入」兜底直达空行 medicare_hitl；start 屏亦有「跳过截图，手动快速录入」。
- 未动 ShelfHome / HospitalHub / 摘要组件 / 种子数据。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ built in 2.13s
dist/assets/index-bSSs6jhB.js   1,116.37 kB │ gzip: 327.07 kB
PWA precache 17 entries (1581.82 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`38/38 PASS`（44 断言按 spec 于 M5 扩展；断言 25 青霉素↔头孢不交叉仍 PASS）。

`node scripts/ui_probe.mjs`：`42/45 PASS`，firstPouchTop=122，consoleErrors=0，pageErrors=0，各屏 0 横向溢出；PNG 长图 716×3820。3 项 FAIL 仍为 V3 旧期望（`cards===4` ×2、设置抽屉旧文案），M5 统一更新。

**M3 专项临时探针**（Edge headless 390×844 + vite preview 4181，mock medicare 响应）23/23 PASS：

```text
PASS M3 医保用药截图 chip 渲染
PASS M3 helper 文案渲染
PASS M3 医保模式仅接受图片 — image/*
PASS M3 批量 HITL 来源标签+年份
PASS M3 两条就诊记录渲染
PASS M3 药名可编辑且已填充
PASS M3 默认仅记为历史购药
PASS M3 过敏别名归一拦截（头孢类抗生素→头孢菌素类）
PASS M3 critical 时批量保存禁用
PASS M3 饮食禁忌黄卡（饮酒）
PASS M3 与既有在服重复成分拦截（阿司匹林）
PASS M3 转历史后警报清除且可保存
PASS M3 medicare HITL 390 无横向溢出 — {"sw":390,"iw":390}
PASS M3 落库 3 种药 sourceType=medicare_import — count=3
PASS M3 历史购药 isActive=false
PASS M3 落库 2 条就诊记录 — count=2
PASS M3 就诊记录关联药品 ids
PASS M3 爸爸络活喜重复成分拦截（氨氯地平）
PASS M3 API 失败显式中文错误
PASS M3 手动快速录入兜底进入批量 HITL
PASS M3 手动兜底 390 无横向溢出 — {"sw":390,"iw":390}
PASS consoleErrors === 0（探针注入 503 的资源日志为预期，已排除）
PASS pageErrors === 0
V4-M3 probe: ALL PASS
```

## V4-M4 — 4 项 UI 微修复 + 长辈守护/儿童专属封面徽章 ✅

### 改动

- `src/pages/ShelfHome.tsx`：
  - Fix #1：顶栏书本图标按钮加紧凑文字「查药」（px-2.5 + text-xs，390px 单行不溢出，按钮 65×44）。
  - 封面徽章（确定性快照驱动）：`PouchSummary` 增 `dietaryCount`（=snapshot.dietaryWarnings.length）；`age >= 60`（奶奶78/爸爸62）显示琥珀色「长辈守护 ⚠️ N项禁忌」（奶奶实测 13 项）；`age < 14`（宝宝）显示「儿童专属」+ 既有 💉 疫苗倒计时 + 新增冷却 pill：加载 `db.feverMedLogs`，`evaluateAntipyreticGuard` 判定布洛芬/对乙酰氨基酚任一 `canTakeNow=false` 时显示「🌡️ 退烧药冷却中」。
- `src/components/KnowledgeLookupModal.tsx`：Fix #2 抽屉标题去重 📖 →「常用药说明书与医学指南速查」（仅保留 Lucide BookOpen 图标）；Fix #3 医学指南库 tab 家人选择行加 `px-4`。
- `src/data/demoSeed.ts`（M4 徽章 DoD 所需最小种子修复）：首载时 `enrichV3Data` 因 baby 成员尚未写入而早退，布洛芬 2h 日志（`fml_baby_ibu`）首屏缺失 → 在 `enrichV4Data` 同 id 幂等补种（>4h 自动刷新），保证「退烧药冷却中」徽章首屏可见；与 enrichV3 既有块同 id 不重复。
- Fix #4（爸爸 2 条近期症状）M1 已交付；PouchDetail 长辈禁忌卡（`data-senior-dietary`）+ 🔊 念给我听慢速 TTS 已在位——本模块仅探针验证，未改码。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ built in 709ms
dist/assets/index-BQ9dzeWW.js   1,117.70 kB │ gzip: 327.32 kB
PWA precache 17 entries (1583.22 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：`38/38 PASS`。

`node scripts/ui_probe.mjs`：`42/45 PASS`，firstPouchTop=122，consoleErrors=0，pageErrors=0，各屏 0 横向溢出。3 项 FAIL 仍为 V3 旧期望（`cards===4` ×2、设置抽屉旧文案），M5 统一更新。

**M4 专项临时探针**（Edge headless 390×844 + vite preview 4182）19/19 PASS：

```text
PASS Fix1 顶栏书本图标旁「查药」标签 — {"h":44,"w":65}
PASS Fix1 顶栏 390 不换行不溢出
PASS 5 个档案袋渲染
PASS 奶奶封面 长辈守护 + ⚠️ N项禁忌 — ⚠️ 13项禁忌
PASS 爸爸封面 长辈守护徽章
PASS 宝宝封面 儿童专属徽章
PASS 宝宝封面 💉 疫苗倒计时徽章
PASS 宝宝封面 🌡️ 退烧药冷却中
PASS 「我」无长辈/儿童徽章
PASS 390 无横向溢出 — {"sw":390,"iw":390,"top":122}
PASS firstPouchTop <= 220 — top=122
PASS Fix2 标题=常用药说明书与医学指南速查 且无📖
PASS Fix2 抽屉内无重复📖
PASS Fix3 指南库家人选择行 px-4 — px-4
PASS 奶奶详情 长辈禁忌卡置顶可见
PASS 奶奶详情 🔊 念给我听 TTS 按钮
PASS Fix4 爸爸症状日记非空（2条种子症状）
PASS consoleErrors === 0
PASS pageErrors === 0
V4-M4 probe: ALL PASS
```

---

## V4-M5 — 44/44 断言 + UI 探针扩展 + 重部署 ✅

**完成日期**: 2026-12-11
**状态**: DoD 全部通过（V4 全模块 M1–M5 至此完成）

### 已完成

- `scripts/verify_rules.mjs`：38 → **44 条断言**（新增 39–44，全部确定性引擎计算）：
  - 39 奶奶 78F 五药（拜阿司匹灵/波立维/可定/二甲双胍缓释片/钙尔奇D）：`collectDietaryWarnings` 含西柚/饮酒禁忌 + `checkActiveMedications` 命中 DDI032 阿司匹林+氯吡格雷双抗出血 warning；
  - 40 奶奶过敏史「头孢类抗生素」经 `ALLERGY_CLASS_ALIASES` 归一为头孢菌素类 → 世福素（头孢克肟）allergy critical 红卡；
  - 41 宝宝双退烧药同查：布洛芬 2h 前 `canTakeNow=false`（cooldown）而对乙酰氨基酚 8h 前 `canTakeNow=true`（24h 内 1 次）；
  - 42 `buildFollowUpSummary` 8 模块确定性聚合：scene=general、主诉自动文案、5 节点时间轴、非稳定趋势入选、2 条治疗记录、5 项复诊诉求、服药率 76%，无照片 `hasPhotos=false`；
  - 43 `resolveDefaultScene`：6/13 岁 → pediatric，14/78 岁 → general；
  - 44 `checkMedicareImport` 批量保存前检测：压氏达 × 在用络活喜 → duplicate_ingredient critical（氨氯地平）+ 阿莫仙 × 青霉素类过敏 → allergy critical，且附饮食禁忌。
- `scripts/ui_probe.mjs`：45 → **58 项断言**。更新 3 处 V3 旧期望（首屏/断网 `cards===5`、设置抽屉文案「恢复默认示例家庭数据」）；新增 13 项 V4 断言：奶奶 78 岁长辈守护徽章+⚠️13项禁忌、宝宝儿童专属+疫苗+退烧冷却徽章、顶栏「查药」标签、查药抽屉无📖、爸爸症状日记非空（种子症状）、医保用药截图模式 chip+仅图片 accept、摘要 01-05/07/08 七模块（0 照片 06 收起）→ 展开照片面板 8 模块齐全、儿科场景（退烧安全锁+疫苗计划+红旗提醒）、皮肤科场景（身体图 6 区域）、切回通用场景；新增截图 12_medicare_mode / 13_summary_pediatric / 14_summary_derm。
- 本模块未改动 `src/` 业务代码与 `api/`。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ built in 1.93s
dist/assets/index-BQ9dzeWW.js   1,117.70 kB │ gzip: 327.32 kB
PWA precache 17 entries (1583.22 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：**44/44 PASS**（39–44 全过， stdout 见上一条命令记录）。

`node scripts/ui_probe.mjs` 退出码 0：**58/58 PASS**，firstPouchTop=122，consoleErrors=0，pageErrors=0，390/1280 各屏 0 横向溢出，PNG 导出 716×3820（675,343 bytes），断网刷新 5 袋。截图 15 张存 `artifacts/probe/`。

### 重部署

- TRAE FunctionWeb 站点「家医袋」（37owa3x8i73ezqh4frx）新部署 `dep_6b1b9ee816b7f4638d2cf549` 终态 **succeeded**（24s，progress 100%，站点截图已刷新），线上地址 https://37owa3x8i73ezqh4frx.traesite.cn（所有人可见）。
- 自包含包：dist 前端 + server.mjs（Node 20 内置模块，0.0.0.0:8000，SPA 回退 + 静态缓存策略）+ tsc 编译版 ai-proxy.js（含 medicare_history_extract / pdf_lab_extract）。
- 线上验证：`GET /` 200（含 root 挂载点）；`HEAD /assets/index-BQ9dzeWW.js` 200（V4 新 bundle 已生效）；`POST /api/ai-proxy` 无 key → 503 结构化中文错误 `MISSING_API_KEY`（BYOK 兜底文案正确，代理进程存活）。

## V4.5-M1–M4 — 全量打磨（零 PIN 墙 / 非阻塞 HITL / SBAR 重设计 / 禁忌去重分级）✅

**完成日期**: 2026-12-11
**状态**: DoD 全部通过（V4.5 全模块 M1–M4 至此完成）

### 已完成

- **M1 零 PIN 墙 + 两处布局修复**：删除 `PinModal` 与全部视图 PIN 门槛/徽章/设置项，`demoSeed` 幂等清除旧 `pinHash`；HospitalHub 成员条（h-11 pill、gap-2、单行对齐）与查药分类 chips 布局修复。
- **M2 非阻塞 HITL**：CaptureFlow 主诉/诊断改选填（留空保存落占位文案「未填写（仅记录购药/医嘱）」）+ 5 个快捷 reason chips + 医保购药提示横幅 + 规则匹配徽章。
- **M3 复诊摘要 SBAR/SOAP 重设计**：时间轴严格 ISO 升序（无日期节点靠后、本次复诊恒末位）；模块 02 置顶三场景首屏速览（`sceneHeadline`，SCENE_COLORS：general #0F766E / pediatric #0284C7 / dermatology #4338CA）；Read/Edit 分离（默认阅读态 0 输入框，导出强制 Read）；模块 DOM 顺序 02,01,03,04,05,06,07,08；儿科场景成人成员一键「切到宝宝」。
- **M4 长辈饮食禁忌语义去重分级**：`collectDietaryWarnings` 重写为语义类别表（饮酒/西柚/叠加解热镇痛/高钾/低血糖纠正/维生素K/体位性低血压/驾车/服用方法/监测随访 + 原文兜底），跨药合并为一条并 `drugNames` 列出涉及药物；`severity: 'critical' | 'caution'` 高→低排序（饮酒类命中 严禁/出血/乳酸酸中毒/双硫仑 等关键词升级红线）。奶奶五药 13 条原始禁忌 → **5 条核心禁忌**（🔴 饮酒红线×4 药 + 🔴 勿叠加解热镇痛；🟡 西柚×2 药 + 服用方法×3 药 + 监测随访×2 药）。PouchDetail 两档分组渲染（`data-dietary-tier`），ShelfHome 徽章改「⚠️ N项核心禁忌」，FollowUpSummaryCard 07 模块同步 🔴/🟡 前缀，TTS 朗读合并药物清单。
- **README 同步 V4.5**：去除 PIN 与 30/30 旧描述；5 口三代家庭、长辈守护/儿科退烧锁、94 药（32 DDI 对）/67 指南 RAG、PDF PII 脱敏、医保批量导入、8 模块 SBAR/SOAP 摘要、46/46 断言、零 PIN 墙；命令块可直接复制。
- **断言 44 → 46**：35/36 适配合并后 `drugNames` 契约；新增 45（奶奶禁忌去重 ≤6 条且 critical 排前、饮酒合并项列 ≥4 药）、46（时间轴严格升序 + 无日期节点靠后 + 本次复诊恒末位，含乱序就诊输入回归）。
- **UI 探针 59 → 64**：徽章正则同步「核心禁忌」；新增 零 PIN 残留、🔴/🟡 两档分组、主诉/诊断留空仅医嘱保存（IndexedDB 占位文案落库校验）、成员条 5 pill ≥44px 单行对齐、三场景首屏速览互不相同。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2855 modules transformed.
✓ built in 2.71s
dist/assets/index-Djpad3qP.js   1,118.70 kB │ gzip: 327.95 kB
PWA precache 17 entries (1584.74 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：**46/46 PASS**（45 奶奶五药禁忌语义去重 ≤6 条且 critical 红线排前；46 时间轴严格升序）。

`node scripts/ui_probe.mjs` 退出码 0：**64/64 PASS**，firstPouchTop=122，consoleErrors=0，pageErrors=0，390/1280 各屏 0 横向溢出，PNG 导出 716×4546（764,244 bytes），断网刷新 5 袋，奶奶徽章「⚠️ 5项核心禁忌」。截图 15 张存 `artifacts/probe/`。

### 重部署

- TRAE FunctionWeb 站点「家医袋」（37owa3x8i73ezqh4frx）新部署 `dep_6b1bbc12ac4276e20b1649b5` 终态 **succeeded**（46s，progress 100%，站点截图已刷新），线上地址 https://37owa3x8i73ezqh4frx.traesite.cn（所有人可见）。
- 自包含包：dist 前端 + server.mjs（Node 20 内置模块，0.0.0.0:8000，SPA 回退 + 静态缓存策略）+ tsc 编译版 ai-proxy.js（ESM，package.json type=module）。

## V5-M1–M4 — V5 Final（统一自适应复诊摘要 / 透明端侧 RAG 管线 / 跨屏引用联动 / 50 断言）✅

**完成日期**: 2026-12-12
**状态**: DoD 全部通过（V5 Final 全模块 M1–M4 至此完成）

### 已完成

- **M1 统一自适应《复诊病情摘要》+ 聚焦编辑抽屉 + 4 项 QA 修复**：移除 3 个手动场景按钮，单一摘要按成员自动适配（age<14 儿科天蓝 #0284C7：7 天体温曲线 + 双退烧锁 + EPI 疫苗倒计时；age≥14 医疗青绿 #0F766E：慢病异常/趋势 Sparkline）；模块 02 绿色速览横幅去重（每条趋势仅出现一次）；新增 `FollowUpEditDrawer`（主诉 + 08 诉求 chips + 三阶段照片 + 可选皮肤身体图，保存即刷新阅读视图）；宝宝身高曲线 6 点端到端连续、PouchDetail 进入/切换成员 scrollTo(0,0)、趋势图 YAxis width=44 防裁剪。
- **M2 透明端侧 RAG 管线 + 安全拒答与离线解耦**：`ragEngine.runTransparentRagPipeline` 四步确定性管线——①画像增强改写（injectedProfileTags/rewrittenQuery）②94 药说明书 + 67 指南双路召回评分（accepted≥0.60≤5 条 / filtered≤8 条）③处方红线与 topScore<0.60 低置信显式拒答（不触发 LLM）④仅 DeterministicSnapshot+acceptedHits 原文构建 promptContextPreview；耗时 performance.now() 实测。ai-proxy 限流放宽至 30 req/min（600/日）+ 系统提示强制 `[指南#id]`/`[说明书:药名]` 引用；抽屉新增 4 个快捷 chips（含「帮我开个降压药处方」边界测试）；429/无 Key/网络错误立即终止 loading，渲染诚实「离线端侧循证速览（基于命中白名单原文，未调用云端大模型）」卡 + 可点击引用徽章。
- **M3 跨屏 RAG 联动 + 查药/指南检索升级**：桌面右栏 EnginePerspective 升级 3 步管线追踪器（订阅共享 trace 实时同步）+ 红色拦截徽章 + 证据卡滚动高亮 + 可折叠 Prompt Context 预览；引用徽章桌面→右栏聚焦、移动→证据弹层；查药弹窗成员画像 RAG 重排横幅（「⚡ 端侧 RAG 已按…本地召回 N 条高相关指南 X.Xms·0 数据出域」）+ 成员相关徽章 + 真实计时索引视图 + 📷 拍照识药直达；94 药全量补充 appearanceTag/searchKeywords；检验异常卡「📚 端侧 RAG 指南依据 →」联动查药。
- **M4 断言 46 → 50 + UI 探针 71 → 80 + README 同步 V5 Final**：新增 47（爸爸「发烧能吃布洛芬吗」画像注入 [高血压]/[在服氨氯地平] 且 grounded_pass）、48（开降压药处方 refused_prescription 且不构建 LLM 上下文）、49（庞贝病 refused_low_confidence 且 topScore<0.60）、50（宝宝种子 6 个有效身高点时序升序）；UI 探针新增 指南库成员 pill RAG 重排横幅/成员徽章、处方 chip 本地拒答（0 云端调用）+ 右栏红色拦截同步、云端错误帧诚实离线兜底（不挂起）、离线卡引用徽章→右栏证据卡高亮，及 M1 的统一摘要/编辑抽屉/身高曲线/成员自动适配断言。

### 验证记录

`npm run build`（`tsc --noEmit && vite build`）退出码 0：

```text
✓ 2857 modules transformed.
✓ built in 2.45s
dist/assets/index-DwshnGTp.js   1,155.62 kB │ gzip: 337.73 kB
PWA precache 17 entries (1623.58 KiB)
```

`node scripts/verify_rules.mjs` 退出码 0：**50/50 PASS**（47 画像注入 grounded_pass；48 refused_prescription；49 refused_low_confidence topScore<0.60；50 身高种子 6 点时序升序）。

`node scripts/ui_probe.mjs` 退出码 0：**80/80 PASS**，firstPouchTop=122，consoleErrors=0，pageErrors=0，390/1280 各屏 0 横向溢出，PNG 导出 716×5258（770,935 bytes），断网刷新 5 袋；处方 chip 拒答 0 云端调用、右栏红色拦截实时同步、云端错误帧立即离线兜底、引用点击右栏证据卡高亮。截图 19 张存 `artifacts/probe/`。

### 重部署（V5 Final）

- TRAE FunctionWeb 站点「家医袋」（37owa3x8i73ezqh4frx）部署 `dep_6b1cfe248f36fb187705ca71` 终态 succeeded（15s，progress 100%，截图已刷新），线上地址 https://37owa3x8i73ezqh4frx.traesite.cn（所有人可见）。自包含包：dist 前端 + server.mjs（Node 20 内置模块，0.0.0.0:8000，SPA 回退 + 静态缓存）+ tsc 编译版 ai-proxy.js（ESM）。
- 线上实测：首页已服务 V5 新构建（index-DwshnGTp.js）；`POST /api/ai-proxy`（chat_stream/rag_qa）返回预期 `503 MISSING_API_KEY`——代理路由与限流正常，运行时环境变量 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` 本次留空，待用户提供按量付费 Key 后通过新一轮部署的 runtime.environment 补配（密钥绝不入代码库）。补配前评委可在设置中 BYOK 或使用离线端侧循证兜底。
- **Key 补配部署（同日）**：`dep_6b1d00cd530935dbb1560b0e` 终态 succeeded（progress 100%，截图已刷新），同一 V5 前端构建，唯一变更为 runtime.environment 配置 `OPENAI_API_KEY` / `OPENAI_BASE_URL`（阿里云 MaaS OpenAI 兼容模式）/ `OPENAI_MODEL=qwen3.8-flash`——密钥仅存在于部署运行配置与临时文件（已清理），不入代码库、不推 GitHub。线上实测（无 BYOK 头）：① chat_stream/rag_qa「发烧能吃布洛芬吗」→ **200 text/event-stream** 真实流式 delta 至 `[DONE]`；② vision_extract 药盒测试图 → **200** 正确结构化提取（布洛芬片 0.2g 每次1片 每日3次，confidence 0.95，不可读字段诚实置 null）。评委免 BYOK 拍照识别与 AI 循证问答全链路可用。

## V5.0.0 — 发布前最后 4 项精准修复 ✅

**完成日期**: 2026-12-12
**状态**: 三重验证全绿 + 重部署终态 succeeded + 线上双路径实测 200

### 已完成

1. **根治线上 AI 助手卡 ▍ 光标**（`api/ai-proxy.ts` / `src/services/aiClient.ts` / `src/components/AiAssistantDrawer.tsx`）：
   - 代理向上游（非 OpenAI 官方端点）显式传 `enable_thinking: false`，关闭 qwen 默认长思考（此前首字 >15s）；
   - 上游 fetch 加超时（流式 15s 响应头 / JSON 30s 全程，AbortController），流读取加 20s 空闲看门狗；任何错误立即返回带具体原因的 JSON（502/504）或 SSE 错误帧，绝不挂起连接；
   - 新增 `stream: false` 快速 JSON 兼容路径（`{answer}` 一次返回）；前端 chatStream 识别 JSON 响应分块平滑渲染，SSE 空流（无 delta 且无显式错误帧）自动以 `stream:false` 重试一次；
   - 抽屉加 12s 首字看门狗（收到首个 delta 即清除）：超时/429/异常立即终止 loading，无缝展示带可点击 `[指南#id]`/`[说明书:名]` 角标的「离线端侧循证速览」卡；「停止生成」保留已生成内容与已召回依据（空内容也保留证据卡，不再清空气泡）。
2. **桌面 AI 抽屉不遮挡右侧透视台**：抽屉根容器 `fixed inset-0 z-50` → 追加 `lg:absolute`，≥1024px 时遮罩与抽屉限定在左侧手机预览容器内（容器已有 relative + overflow-hidden），对话时可直接点击右栏 EnginePerspective 的 Context 预览、过滤片段与引用高亮。
3. **严格人群门控**：G044–G051 共 8 条儿童专属指南标记 `population: "pediatric"`；`ragRetriever.retrieveGuidelines`、`ragEngine.recallGuidelines`、`KnowledgeLookupModal` 指南列表/成员重排三处对 `age >= 14` 严格排除，78 岁奶奶不再召回「儿童发热为何禁用阿司匹林」等儿童专属内容（G042 缺铁性贫血非儿童专属，不标记）。
4. **体温曲线参考线文字避让**：Sparkline 参考线标签移至参考线右侧（`textAnchor="end"`、`x=width-4`），y 自适应（末点在线上方时放线下 +12，否则线上 -3），文案「发热参考」→「发热线」，不再与左侧首个数据点 38.9 重叠。

### 验证记录

- `npm run build` 退出码 0（tsc --noEmit + vite build，2857 modules，2.33s，PWA precache 17 entries）。
- `node scripts/verify_rules.mjs`：**50/50 PASS**（#47 爸爸布洛芬 grounded_pass 不受门控影响，说明书路径保留）。
- `node scripts/ui_probe.mjs`：**80/80 PASS**，consoleErrors=0，pageErrors=0，PNG 导出 716×5258（770,645 bytes），离线兜底/拒答/引用联动断言全过。

### 重部署（V5.0.0）

- 部署 `dep_6b1d0e731af64039b65380a8` 终态 **succeeded**（49s，progress 100%，截图已刷新），runtime.environment 保留 Key 三件套（不入代码库）。
- 线上实测 `POST https://37owa3x8i73ezqh4frx.traesite.cn/api/ai-proxy`（chat_stream/rag_qa「发烧能吃布洛芬吗？」，无 BYOK 头）：
  - SSE 流式：**200**，首字节 **0.68s**、全程 **2.69s**，真实中文流式回答带 `[说明书:布洛芬]` 引用至 `[DONE]`（此前卡 ▍ >15s 无首字，已根治）；
  - `stream:false` JSON 兼容：**200**，**3.15s** 返回完整 `{answer}` 中文回答（含剂量/间隔/相互作用与就医提醒）。

## V6-M1 — P0 审计修复 / 空表迁移 / 范围化加密备份 ✅

**完成日期**: 2026-12-15
**状态**: 验收全绿（用户已确认 M1，未部署未推送）

- Dexie v4 非破坏迁移：新建空表 `medReconciliations`（M1 仅建表，备份即支持）。
- 加密备份复用既有 PBKDF2+AES-GCM 模块，仅导出 10 张健康业务表，绝不导出 BYOK Key/应用设置；旧 V5 五表备份兼容导入、空库还原、同设备去重导入均实测通过。
- RAG trace 严格成员隔离 + 晚到丢弃；AI 抽屉首开 0 云端请求、诚实云端披露（档案摘要含姓名+证据摘录）、移除「0 大模型幻觉」；「白名单原文」全站改「证据摘录」；指南浏览列表与召回同规则门控 + 诚实计数标签；退烧文案三处统一「未触发间隔/次数锁（不代表适合服用…请遵医嘱）」。
- 验证：`npm run build` 退出码 0；`verify_rules` **59/59 PASS**（53 原有 + 6 新增）；`ui_probe` **96/96 PASS**。

## V6-M2 — 复诊前最后一问 · 用药差异对账 + 端侧 RAG 离线基准 ✅

**完成日期**: 2026-12-15
**状态**: 四重验证全绿（未部署、未推送 GitHub，等待用户单独发布指令）

### 已完成

- **对账引擎**（新增 `src/engine/reconcileEngine.ts`，纯函数无 DB 依赖）：从既有记录确定性推导「同成员 + 品牌不同 + 成分精确相交」差异对（active 侧=在服 regular，购药侧=medicare_import，成分缺失经 drugRulesDb 回填）；复合键 `recon:${memberId}:${activeRecordId}:${purchaseRecordId}:${activeIngredient}` + 源指纹（两侧 id+日期+品牌+通用名）；仅持久化用户确认，源变化/新购药到达绝不继承旧确认；四态精确医生交接文案（unconfirmed slate / switched_brand amber / taking_both red / unsure amber），严格区分「尚未确认」与「明确不清楚」；仅购药无同成分在服药零误报。
- **种子**（`demoSeed.ts` 幂等补种）：爸爸历史医保购药「压氏达（苯磺酸氨氯地平片）」2026-11-20 社区卫生服务中心（非在服），配对既有在服「络活喜」；初始 unconfirmed。已核实 CDSS/服药率/ICE 均过滤 isActive，不影响既有断言。
- **交互卡片**（新增 `MedReconciliationCard.tsx`）：HospitalHub 成员 pill 后渲染，双源并排（日期+来源+同含成分：氨氯地平）+「这两盒药，是换了牌子，还是都在吃？」+ 三按钮，点击落 Dexie 并触发重载。
- **三处同步**：FollowUpSummaryCard 模块 04 内对账子块（不新增模块编号，预览与 PNG 同一 summaryRef 天然同步）；EnginePerspective「用药差异核对证据」块（2 条不可变源记录+成分规则+确认态，liveQuery 按成员订阅实时联动，切袋即清空）。
- **离线基准**（新增 `scripts/eval_rag.mjs`）：40 条真实标注查询（15 域内 / 10 处方拒答 / 10 超纲拒答 / 5 人群门控陷阱），复用 verify_rules 加载器直载 TS 引擎，0 UI 影响。
- **回归**：verify_rules 59→69（新增四态文案精确匹配、unsure≠unconfirmed、指纹失配/新购药重置、指纹一致沿用、源数组不可变、购药-only 零误报、同牌不报+成员隔离、成分回填、种子字段）；ui_probe 96→106（新增初始态/确认同步/刷新持久化/换牌/不清楚/成员隔离×3/PNG 同源 DOM/右栏证据块）；修正 1 条 M1 旧断言（旧五表导入「新表按空处理」→「新表不被旧导入触碰」，适配 M2 确认态落库后的真实行为）。

### 验证记录（真实 stdout 口径）

- `npm run build`（tsc --noEmit + vite build）退出码 0：2859 modules，2.76s，PWA precache 17 entries。
- `node scripts/verify_rules.mjs` 退出码 0：**69/69 PASS**。
- `node scripts/eval_rag.mjs` 退出码 0：**Top-3 Recall 100.0%（15/15）；Prescription Refusal Accuracy 100.0%（10/10）；Out-of-Scope Refusal Accuracy 100.0%（10/10）；Gating Violation Rate 0.0%（0/5）；Median On-Device Latency 0.6ms**。口径：工程离线基准（固定演示画像 + performance.now 实测），非临床验证。已知局限：超纲问法若共享白名单关键词（如「酶替代治疗」×「替代治疗」）会词法过匹配，基准查询已避开并记录于 README。
- `node scripts/ui_probe.mjs` 退出码 0：**106/106 PASS**，firstPouchTop=122，consoleErrors=0，pageErrors=0，PNG 导出 716×5346（810,642 bytes，同源 DOM 含不清楚态对账子块），备份往返 added=97/97、去重 0、旧 V5 兼容 members=6 且新表不被触碰。截图 19 张存 `artifacts/probe/`。
- 未验证项：无（本轮所有验收项均实测）；线上部署与 GitHub 推送按规格**未执行**，等待用户单独指令。

## 赛前收口 — 成人指南人群标签 / 高风险联用本地安全模板 / 隐私边界文案 ✅

**完成日期**: 2026-12-15
**状态**: 四重验证全绿（未部署、未推送，等待用户确认发布）

### 已完成

- **成人指南人群标签**（`guidelineRagDb.json`）：52 条成人慢病指南补 `population:'adult'`（G001–G043 除儿科、G053/G056/G060–G067），4 条老年专属标 `'senior'`（G004/G052/G054/G055）；儿科 8 条与通用抗菌 G057–G059 不动。`ragEngine.isGuidelineEligibleForMember` 与 `ragRetriever.retrieveGuidelines` 同增「age<14 排除 adult/senior」硬过滤——宝宝（6岁）浏览列表与 RAG 召回（accepted+filtered）零出现成人高血压等成人慢病指南（即使 targetGroups 含 all）。
- **高风险联用本地安全模板**（`ragEngine.ts` + `AiAssistantDrawer.tsx` + `EnginePerspective.tsx`）：新增 decision `local_safety_template`——提问药名实体经 `checkMedicationSafety` 对在服药/过敏史命中过敏/重复成分（critical）或 DDI 联用警示（warning|critical）时，本地输出结构化三段：①风险与依据（保留 `[说明书:…]` 可点击角标联动右栏透视台）②「档案中未记录的检查项不代表结果正常」③3 个复诊核对问题；候选标签用活性成分名而非含剂型通用名（杜绝「缓释胶囊」泄漏），询问本人已在服药物不触发（无自我重复误报）；0 云端请求。右栏拦截徽章同步「命中高风险联用警示 → 本地确定性安全模板」。
- **系统提示词铁律**（`api/ai-proxy.ts` CHAT_SYSTEM_PROMPT 第 7/8 条）：严禁为用户选定具体药品剂型/剂量；档案缺失检验项只能写「暂无记录」，严禁推断为「未见异常/正常」。
- **隐私边界文案统一**：README（标语+两处核心特性）与 SettingsDrawer 数据管理统一为「健康档案默认本地存储，规则校验与检索在本机运行；主动发起云端解读、问答或拍照识别时，按入口提示发送相应数据（含当前档案摘要与命中证据摘录）。」；KnowledgeLookupModal 索引统计行改「本次检索未调用云端」；仅本地拒答拦截卡（含安全模板卡）保留「未调用云端大模型 · 0 数据出域」；Key 仅存本机/附件压缩存本机属实描述保留。
- **回归**：verify_rules 69→76（新增 70/71 宝宝浏览+召回硬过滤、72/73/74/75 安全模板四态、76 隐私文案收口）；ui_probe 106→111（新增安全模板 0 云端+三段文案+角标联动+右栏拦截、设置抽屉统一文案；原「布洛芬→离线兜底」回归改用无冲突问句「在家怎么正确量血压」保留云端错误诚实降级断言）。

### 验证记录（真实 stdout 口径）

- `npm run build` 退出码 0（tsc --noEmit + vite build，PWA precache 17 entries）。
- `node scripts/verify_rules.mjs` 退出码 0：**76/76 PASS**。
- `node scripts/eval_rag.mjs` 退出码 0：Top-3 Recall 100.0%（15/15）、处方拒答 100.0%（10/10）、超纲拒答 100.0%（10/10）、门控违规 0.0%（0/5）、Median On-Device Latency **0.5ms**（本轮实测）。
- `node scripts/ui_probe.mjs` 退出码 0：**111/111 PASS**，firstPouchTop=122，consoleErrors=0，pageErrors=0；安全模板用例 proxyCalls 保持 baseline（0 云端）、徽章 2 枚点击联动右栏高亮；备份往返 added=97/97、去重 0、旧 V5 兼容 members=6。
- 未验证项：无（本轮所有验收项均实测）；部署与推送**未执行**，等待用户单独确认。
