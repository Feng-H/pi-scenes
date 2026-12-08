# pi-scenes 产品化路线图

> 目标：把 pi-scenes 从「作者自用的场景切换器」升级为「可推广、可协作、可长期信赖的 pi 资源管理层」。
> 本文是产品决策文档，不是 changelog；每个版本给出可验收的交付物。

---

## 1. 一句话定位

**pi-scenes = pi 的「场景即配置」层：把工具、技能、流程模板、MCP 打包成可移植、可版本化、可一键切换的场景。**

对外一句话（英文优先）：

> **Scenes for pi — switch your entire AI workspace in one command.**
> Bundle extensions, skills, prompt templates and MCP servers into portable scenes. Project-scoped, zero residue, hot-reloaded.

### 为什么是现在

- pi 的 `packages`/`skills` 是全局平铺，资源越多上下文越脏——这是所有重度用户都会撞到的墙。
- Claude Code / Cowork 插件生态正在爆发，pi-scenes 已经能**导入**它们；这是天然的增长入口。
- 目前没有同类产品把「场景」做成**项目级 + 可移植 + 零残留**。

### 不做什么（保持产品锋利）

- 不做通用包管理器（pi 已有）。
- 不做模型路由 / provider 管理。
- 不做云端账号体系（v0.19 前）。
- 不追求「自动帮你决定一切」；自动化的默认姿态是**建议**，不是**代劳**。

---

## 2. 目标用户

| 用户 | 痛点 | 我们的价值 |
|---|---|---|
| 重度 pi 用户 | 扩展/skill 越装越多，上下文变肥、互相干扰 | 一键换装，按项目隔离 |
| 多角色工作者（写代码 / 办公 / 调研 / 写作） | 不同活儿需要不同工具集 | 预置场景开箱即用 |
| 团队 / 开源项目维护者 | 成员环境不一致，AI 工作流无法复现 | 场景随仓库走（scenes as code） |
| Claude 插件用户 | 插件只能在 Claude 生态用 | 一键导入为 pi 场景 |

---

## 3. 北极星指标

**北极星：每周成功切换场景的次数（Weekly Successful Switches, WSS）。**

支撑指标：

| 指标 | 目标（v0.19） | 现状 |
|---|---|---|
| 首次到第一个场景耗时 | < 60s | 未知（可能 3–10 分钟，含下载） |
| 切换耗时（已安装） | < 2s | 约 1–2s（reload 主导） |
| 切换失败率 | < 1% | 错误已可见/可回滚（v0.16）；真实失败率待埋点 |
| 项目残留 | 0（新目录只加载 common） | 已达成 |
| 可移植性 | 场景可 commit / 分享 / 复现 | ✅ v0.17（overlay + export/import + lock） |
| 上下文节省可见性 | 切换前后 token 估算可见 | ✅ v0.18（budget + receipt + measure） |
| 上游可复现 | lock + CI 健康检查 | ✅ v0.17（scenes.lock + CI） |

---

## 4. 现状差距（产品视角）

按「阻碍推广」排序：

1. **场景不可移植**：`scenes.json` 在 `~/.pi/agent/`，是机器全局的。无法随仓库走、无法分享、无法复现。→ **v0.17 已解决** 项目 overlay + export/import + lock。
2. **隔离承诺不完整**：skill 项目级隔离成立，但 npm 扩展是全局单例；多项目并行会互相摘除。用户容易误解为「全隔离」。
3. **不可观测**：没有上下文成本、没有切换 diff、没有诊断、错误静默。→ **v0.16/v0.18 已补** doctor/diff/错误日志 + 预算估算/切换回执。
4. **不可复现**：git 包跟上游 HEAD，白名单 glob 随上游漂移；没有 lock、没有 CI。→ **v0.16/v0.17 已补** CI + 在线 preset 健康检查 + `scenes.lock`。
5. **不可逆**：只有单份 `.scenes-bak`，没有切换历史 / 一键回滚。→ **v0.16/v0.18 已补** 事务回滚 + `/scene history` / `/scene undo`。
6. **首次体验重**：9 个预置场景、多个大 git 克隆，无体积/耗时预估。→ **v0.17 已补** `init --minimal`；体积预估留到 v0.18。
7. **国际化与包装不足**：运行时全中文、npm keywords 只有 `pi-package`、无 GIF、无 docs site。→ **v0.16 已补** keywords；i18n/GIF 留到 v0.19。
8. **新预置触达不到老用户**：只有 `coding` 做了迁移；`productivity`/`learning` 等新预设不会出现在老配置里。→ **v0.17 已补** `/scene presets` 安全合并。

---

## 5. 路线图

### v0.16 — Trustworthy（正确性与可信度）✅ 已完成

**主题：先让现有承诺 100% 成立。**

- [x] **身份解析修复**
  - git 包身份从 `basename` 改为 `host/owner/repo`（修 `anthropics/skills` vs `mattpocock/skills` 碰撞）。
  - scoped npm 正确解析 `@scope/name@version`（版本不参与「是否同包」探测）。
  - 补回归测试：跨仓库同名、scoped + pin、本地路径 + npm 混写。
- [x] **事务性写入**：两层 settings + 两层 state 先写临时文件，任一失败整体回滚；失败 `notify` + 写 `~/.pi/agent/scenes-errors.log`。
- [x] **跨层重复检测**：`doctor` 覆盖 user × project 两层，防止双加载启动冲突。
- [x] **`/scene off` 保留 `lastScene`**（与文档一致，历史线提示仍可用）。
- [x] **`/scene doctor`**：重复条目、失效路径、缺失包、无效继承、孤儿 state、MCP 明文密钥。
- [x] **`/scene diff <name>`**：切换前展示 `+/-` 包、skill、prompt、MCP（token 估算留到 v0.18）。
- [x] **反思不阻塞退出**：`evolve.reflection` 默认关；开启后 fire-and-forget。
- [x] **运行时归因**：用 pi 工具注册表 source 路径归因，修复 pi-lens 归因为 0 的问题；静态扫描仅兜底。
- [x] **CI**：GitHub Actions 跑 `node --test` + preset 健康检查（离线结构校验 + `--online` 包存在/glob 命中/导入解析）。

**验收**：新增 18 个测试（总计 71）；`/scene doctor` 在真实环境零告警；切换失败可回滚且可见。

---

### v0.17 — Portable（场景即代码）★ 产品分水岭 ✅ 已完成

**主题：让场景能随项目走、能分享、能复现。**

- [x] **项目级 overlay**：`<cwd>/.pi/scenes.json` 与全局合并（项目优先，相对路径按 `.pi` 解析）。
- [x] **`/scene export <name> [--format json|dir|claude]`**：单文件 / 自包含目录 / Claude Plugin。
- [x] **`/scene import <file|dir|url>`**：自动识别场景包、场景集、Claude Plugin；默认项目层。
- [x] **`scenes.lock`**：记录解析后的 git commit + npm 版本；`/scene lock` + doctor 漂移检测。
- [x] **预置更新通道**：`/scene presets` 列出缺失预置并安全合入。
- [x] **`/scene init --minimal`**：只生成 common + office；`--project` 写项目层。
- [x] **场景 schema**：`scenes.schema.json` 随包提供、复制到场景文件旁、`$schema` 引用。

**验收**：两个不同仓库各自带 `.pi/scenes.json`，互不干扰；`export → import` 往返等价；lock 后上游漂移可检测。

---

### v0.18 — Visible（让价值可感知）✅ 已完成

**主题：把「省上下文」变成用户看得见的数字。**

- [x] **上下文预算**：`/scene status` 显示 skills / prompts / tools 的估算 token、包版本与磁盘体积、是否共享/需下载。
- [x] **切换回执**：`估算 tokens：5.1k → 3.4k（-1.7k）· tools -4`。
- [x] **`/scene stats` 升级为 TUI 面板**：场景会话、资源调用 Top、反思命中率、冷却状态、最近切换；非 TUI 降级文本。
- [x] **切换历史 + 一键回滚**：`/scene history`、`/scene undo`（每层保留最近 20 条）。
- [x] **`/scene measure`**：当前场景 vs 目标场景/仅通用层的 token 估算对比。

**验收**：用户能在 5 秒内回答「这个场景值不值得开」。

---

### v0.19 — Team-ready（可推广）— 拆两档

#### v0.19.0 ✅ 已完成

- [x] **英文优先运行时**：所有 notify/confirm 英文；`PI_SCENES_LANG=zh` 切中文（含预置描述）。
- [x] **安全**：MCP `${ENV}` 占位 + doctor 未解析告警；导入明文密钥警告；`init --project` 提示 `.gitignore`。
- [x] **贡献体系**：CONTRIBUTING、bug/功能/预置 issue 模板、PR 模板、preset 提交规范（docs/PRESET-GUIDE.md）。
- [x] **文档站**：静态 `site/` 部署到 GitHub Pages（Quickstart、命令、可移植场景、预算）。
- [x] **npm 元数据**：keywords（v0.16 已补）+ `engines`、`funding`、`homepage`。

#### v0.19.1 — 生态 / 实验 ✅ 已完成

- [x] **场景市场（轻量）**：`/scene search` / `/scene add <github-repo>`（纯 HTTPS，无中心化服务）。
- [x] **团队预设仓库**：[`Feng-H/pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets)（`index.json` + 双语 README）；两仓库均设 GitHub topics。
- [x] **可选 per-project 扩展隔离**（experimental）：场景 `install: "project"` → 装进 `<cwd>/.pi/node_modules`；status 标 `[project]`、doctor 报缺失；默认仍全局共享。
- [x] **Hero 演示套件**：`docs/demo/demo.sh` + `RECORDING.md`（vhs/asciinema 步骤）+ SVG 横幅；最终 GIF 需真机录制（记录在 RECORDING.md）。

**验收**：新用户从 `npm i` 到切换第一个场景 < 60s；团队可复现同一套场景；英文用户零障碍。

---

## 6. 关键架构决策

### 6.1 场景定义分层

```
全局层  ~/.pi/agent/scenes.json      个人默认
项目层  <cwd>/.pi/scenes.json        团队/项目覆盖（v0.17）
合并    项目 > 全局；数组按身份去重，对象深合并
```

### 6.2 场景包格式（v0.17）

```jsonc
{
  "schemaVersion": 1,
  "name": "code-matt-pocock",
  "description": "…",
  "icon": "🍖",
  "requires": { "pi": ">=1.8" },
  "packages": [
    "npm:pi-lens",
    { "source": "git:github.com/mattpocock/skills", "skills": ["skills/engineering/**"] }
  ],
  "skills": ["./skills"],
  "prompts": ["./prompts"],
  "mcpServers": {},
  "keywords": []
}
```

### 6.3 锁文件（v0.17）

```jsonc
{
  "lockVersion": 1,
  "packages": {
    "git:github.com/mattpocock/skills": { "commit": "bbadaa6…" },
    "npm:pi-lens": { "version": "0.9.2" }
  }
}
```

### 6.4 隔离语义（诚实化）

- **skill / prompt / MCP**：项目级隔离。
- **npm 扩展**：全局单例（v0.19 可选项目级）。
- `/scene status` 必须显式标注「共享扩展」与「项目扩展」。

---

## 7. GTM（Go-to-Market）

### 7.1 包装

- README 重构为：Hero GIF → 一句话 → 30 秒 Quickstart → 为什么需要场景 → 预置场景表 → 可移植性 → 进阶 → 对比。
- 英文主文档 + 中文镜像；运行时英文优先。
- 发布 demo 视频（60–90 秒）。

### 7.2 分发

- npm 关键词与描述优化（当前只有 `pi-package`）。
- GitHub topic：`pi-scenes`、`pi-extension`、`claude-plugins`。
- 在 pi 官方 packages 页 / Discord / 相关 issue 中露出。
- 与 Claude 插件作者互动：`/scene import` 是最强钩子。

### 7.3 内容

- 文章 1：《Why your AI coding setup needs scenes》
- 文章 2：《Import any Claude Code plugin into pi in one command》
- 文章 3：《Scenes as code: reproducible AI workspaces for teams》

### 7.4 社区

- 预置场景贡献模板（PR 只需加一个 JSON + 说明）。
- 每月「scene of the month」。
- 建立 `pi-scenes-presets` 社区仓库。

---

## 8. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| pi 上游 API 变更 | 场景机制失效 | CI 固定 pi 版本矩阵 + 冒烟测试 |
| 上游技能漂移 | 场景静默少技能 | lock + 健康检查 + 显式告警 |
| 扩展全局单例 | 多项目冲突 | 诚实标注 + v0.19 可选隔离 |
| 自动化误改配置 | 信任崩塌 | 默认建议、可撤销、事务写入 |
| 首次下载过重 | 流失 | 体积预估 + minimal 模式 + 可选跳过 |
| 范围膨胀 | 交付变慢 | 严守「场景层」定位，不做包管理器 |

---

## 9. 立即执行的 P0（本周）

1. 修 git 身份碰撞 + scoped npm 版本解析（含回归测试）。
2. 修 `/scene off` 丢 `lastScene`。
3. `applyToSettings` 事务化 + 错误可见。
4. 加 `/scene doctor` 与 `/scene diff`（最小可用）。
5. 加 GitHub Actions：test + preset health。
6. README 修正过时数字（32 → 53 测试）、补 `productivity` 行、补 GIF。

---

## 10. 版本节奏建议

| 版本 | 周期 | 核心 |
|---|---|---|
| v0.16 | 1–2 周 | 正确性 / 可信度 |
| v0.17 | 3–4 周 | 可移植（分水岭） |
| v0.18 | 2–3 周 | 可观测 |
| v0.19 | 4–6 周 | 团队 / 国际化 / 社区 |

每个版本发布前：`node --test` 全过 → `npm pack --dry-run` → 真机验证 → 用户终端 publish（AI 无 TTY 不代发）。
