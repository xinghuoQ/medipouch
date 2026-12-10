# 家医袋 MediPouch

> **一人一袋的本地优先家庭病历与用药安全 App** — 数据留在设备上，健康掌握在自己手里。

在线体验：<https://37owa3x8i73ezqh4frx.traesite.cn>

## 核心特性

- **一人一袋隐私锁**：每位家庭成员独立档案袋，支持 PIN 加密解锁；PHI 默认仅存于本地 IndexedDB，绝不上传。
- **一拍三识与 HITL**：拍摄药品 / 检验单 / 病历即可结构化提取，人工确认（Human-in-the-Loop）兜底修正，识错可改、改后可溯。
- **确定性三层规则引擎与重复用药拦截**：检验参考区间 → 红旗阈值 → DDI/过敏/重复成分三层硬规则，纯本地确定性计算，重复用药当场拦截；30 条临床边界断言全量对账通过。
- **端侧 RAG 溯源**：67 条指南片段本地检索，AI 解读逐条溯源，白名单原文可展开核对，不联网也能给出依据。
- **30 秒复诊一页纸与离线 ICE 急救卡**：一键生成患者摘要（一键导出 / 截图分享），并生成可离线打开的 ICE 紧急信息卡，无网络亦可使用。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端框架 | React 19 + TypeScript 7 + Vite 8 |
| 样式 / 图表 | Tailwind CSS v4 + Recharts 3 + lucide-react |
| 本地存储 | IndexedDB（Dexie 4） |
| PWA / 打包 | vite-plugin-pwa + Capacitor 9 |
| AI 代理 | 无状态 Edge 代理（Vercel Edge / Cloudflare Workers 兼容，BYOK 直通） |
| 验收工具 | Node ≥ 23.6（原生 TS 类型剥离）+ Playwright |

## 本地启动与验收

```bash
# 1. 安装依赖
npm install

# 2. 本地开发（默认 http://localhost:5173）
npm run dev

# 3. 类型检查 + 生产构建
npm run build

# 4. 临床规则对账（30/30 断言，期望退出码 0）
node scripts/verify_rules.mjs

# 5. UI 探针验收（自动启动 vite preview，期望 20/20 通过，截图输出至 artifacts/probe/）
node scripts/ui_probe.mjs
```

> UI 探针依赖本机已安装的 Edge / Chrome，且需先执行 `npm run build` 生成 `dist/`。

## 免责声明

本项目为个人健康信息管理与就医辅助工具，**不构成任何医疗诊断、处方或治疗建议**。所有检验参考区间、用药规则与 AI 生成内容仅供参考，不能替代执业医师的专业判断；任何临床决策请务必咨询医生。如遇紧急情况，请立即拨打急救电话。
