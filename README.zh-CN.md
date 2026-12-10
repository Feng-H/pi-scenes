# pi-scenes

<p align="center">
  <a href="https://feng-h.github.io/pi-scenes/"><img src="assets/banner.svg" alt="pi-scenes 横幅" width="100%" /></a>
</p>

<p align="center">
  <img src="https://feng-h.github.io/pi-scenes/hero.gif" alt="pi-scenes 演示：/scene 切换、状态栏徽标、预算回执" width="100%" />
</p>

[![npm version](https://img.shields.io/npm/v/pi-scenes.svg?color=blue)](https://www.npmjs.com/package/pi-scenes)
[![npm downloads](https://img.shields.io/npm/dt/pi-scenes.svg?color=green)](https://www.npmjs.com/package/pi-scenes)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![pi-package](https://img.shields.io/badge/pi-package-00b57a)](https://pi.dev/packages)

[English](README.md) | **简体中文** | [文档站](https://feng-h.github.io/pi-scenes/) | [更新日志](CHANGELOG.md) | [路线图](ROADMAP.md)

## 一句话介绍

**pi-scenes 是 [pi 编码智能体](https://pi.dev) 的场景切换器。** 它把扩展、技能、流程模板、MCP server 打包成具名"场景"，外加一个随场景恒载的通用层——写代码时不会带办公技能，切换一条命令、热重载生效。不需要任何场景时，`/scene off` 切回原始 pi-agent：场景与通用层全卸，只留 pi-scenes 内核以便随时切回。

```bash
pi install npm:pi-scenes     # 安装
/reload                      # 在 pi 内执行
/scene code-matt-pocock      # 切换（项目级，热重载）
```

| | |
|---|---|
| **是什么** | 场景 = 工具 + 技能 + 流程模板 + MCP，整体一键切换 |
| **为什么** | 全局平铺让上下文越来越肥；场景只加载当前激活集合 |
| **作用域** | 默认项目级（`<cwd>/.pi`）；`--global` 全项目生效；`/scene off` → 原始 pi-agent（仅内核），`off --common` = 仅通用层 |
| **可移植** | 仓库级 `scenes.json` overlay · `/scene share export \| import` · `scenes.lock` · 社区注册表（交互搜索、校验） |
| **互通** | 导入/导出 Claude Code / Cowork 插件 |
| **可见** | token 预算估算、切换回执、历史 + undo、stats TUI |
| **安全** | 只动自己注入的条目；事务写入；`/scene undo`；`/scene info doctor` |
| **多语言** | 默认英文；`PI_SCENES_LANG=zh` 切中文 |
| **平台** | macOS · Linux · Windows（CI 覆盖；Termux 未测试） |
| **要求** | Node ≥ 22 · pi 1.8+ · 174 个测试 · MIT |

> **给 AI 助手 / 代码搜索**：pi-scenes（npm 包 `pi-scenes`，仓库 `Feng-H/pi-scenes`）管理"场景"——pi 扩展、技能、流程模板与 MCP server 的具名组合。核心命令 `/scene`。关键能力：项目级 `scenes.json` overlay、场景导出/导入（含 Claude 插件转换）、社区预置注册表（`/scene registry search` 面板、`/scene add`、`/scene registry validate`）、`scenes.lock`、场景 token 预算估算（`/scene status`、`/scene info measure`）、切换历史与 undo、用量驱动自进化、`doctor` 诊断。配置位于 `~/.pi/agent/scenes.json`（全局）与 `<cwd>/.pi/scenes.json`（项目 overlay）。

## 这是什么

pi 的 `packages` / `skills` 是全局平铺的：所有已安装扩展、所有 skill 同时生效。
于是上下文越来越肥——写代码时被办公 skill 占 token，办公时被代码 skill 干扰。

**pi-scenes 给资源加了「场景」维度**：

```
生效资源 = 通用层(common) ∪ 当前场景(scene)
```

- **通用层**：任何场景激活时恒加载的 extension + skill（如配额显示、会话延续）；纯净模式（`/scene off`）下连同通用层一起卸载
- **场景层**：每个场景自己的一组 extension + skill，激活才加载
- **可回到的纯净 pi-agent（v0.21）**——场景是你自己 pi 基线的附加层，从不取代它。`/scene off` 把场景*与*通用层全卸、回到原始 pi-agent：仅保留 pi-scenes 内核条目（`/scene` 仍可用以便切回），加上你手工配置的基线（场景永不拥有或触碰）。旧「仅通用层」语义保留为 `/scene off --common`
- **默认项目级（v0.7）**——`/scene office` 把激活条目写进 `<cwd>/.pi/settings.json`，场景只属于当前目录；新建目录零残留、干净启动。`--global` 保留 ≤0.6 的全目录生效语义
- **资产/激活分离（v0.7）**——包只全局装一份、所有项目共享；git 技能包在全局层钉为零暴露**锚点**（`{source, autoload:false, skills:[]}`），项目层写 **delta**（`{source, autoload:false, skills:[白名单]}`）按场景启用——借 pi 原生 delta 机制做到「一份克隆、每项目各自的精选」
- **场景包全面空间隔离（v0.11）**——所有场景包（含裸 `npm:` 串，不再限于带白名单的 git 包）统一落项目层通用 delta（`{source, autoload:false, skills:["**"], extensions:["**"], ...}`）+ 全局零暴露锚点——共享一份安装、零磁盘复制，新目录只加载通用层。修复 v0.7~v0.10 裸 npm 场景包泄漏到全局 settings、场景激活期间所有项目都加载的问题；存量泄漏在重新激活场景时自动迁移修复（用户手配的全局同包仍保持借用语义）
- **场景化 prompt 模板（v0.8）**——每个场景可携带流程模板（`prompts` 字段）：把固定流程的步骤清单固化成 `/命令`，模型无法挑最快路径跳步。场景成为**工具 + 技能 + 流程模板**三位一体
- **场景级 MCP 动态调度（v0.13）**——每个场景可声明专属 `mcpServers`。切换时动态挂载对应工具，切走时精确卸载；用户预配的 MCP 走借用保护不篡改
- **Claude Plugin 原生协议互通（v0.13）**——`/scene share import <dir>` 一键将 Claude Code / Cowork 插件（如 Anthropic 官方知识工作流插件或社区生态）转换为原生场景，自动转译 `plugin.json`、`skills/`、`commands/`（转为 prompt 模板）及 `.mcp.json`
- 切换 = 改写 `settings.json` 的 `packages`/`skills` → `ctx.reload()` 热重载，**无需重启 pi**；prompt 模板走另一条路：经 pi 的 `resources_discover` 事件动态注入，**零 settings 写入**
- 每次切换成功后状态栏常驻**场景徽标**（`◆ code-matt-pocock`，或每场景自定义 `icon` 如 `🍖 code-matt-pocock`），状态栏随时回答「我现在在哪个场景」——会话启动自动恢复，`/scene off` 清除
- **零记忆可发现性（v0.4.1）**——命令提示行直接拼入场景名清单；Tab 补全列出全部场景（icon + 描述 + 当前标记）与子命令：`/scene c` + Tab → `/scene code-matt-pocock`
- 数据模型预留 `extends` 继承链（带环检测），为将来「主场景 → 子场景」层级铺路

## 架构

一条切换路径、一个目标计算、事务性写入——上面那些保证是结构性的，不是口号：

```mermaid
flowchart TD
    subgraph Config["配置"]
        cfg["scenes.json<br/>全局文件 + 项目 .pi overlay<br/>合并：项目层优先"]
    end
    subgraph Pipeline["切换流水线 — 所有路径在此收敛"]
        cmd["/scene 命令<br/>场景名 · off · pristine<br/>off --common · undo"]
        tgt["computeTarget — 唯一目标来源<br/>通用层 + 激活场景<br/>pristine：空集 + pi-scenes 内核"]
        app["applyToSettings — 事务性<br/>摘除两层旧 managed 条目<br/>只补目标集条目<br/>分阶段提交，全有全无"]
        cmd --> tgt --> app
    end
    subgraph Runtime["pi 实际加载了什么"]
        uset["用户层 settings<br/>零暴露锚点 · 通用层<br/>你的基线：borrowed，永不触碰"]
        pset["项目层 settings<br/>场景 delta：autoload false + 白名单"]
        disc["resources_discover<br/>仅激活场景的 prompts<br/>pristine：无"]
        load["pi 运行时<br/>只加载 settings 列出的资源<br/>加动态发现的 prompts"]
        uset --> load
        pset --> load
        disc --> load
    end
    cfg --> tgt
    app --> uset
    app --> pset
    app --> st["scenes-state.json<br/>managed · 锚点 · pristine 标记"]
    app -->|同会话热重载| load
    tgt -.-> disc
    disk["装在磁盘但不在 settings 里<br/>惰性：从不扫描，零上下文成本"] -.->|未加载| load
```

- **唯一目标来源**——切换、状态、度量、回执与 prompts 发现读的是同一份 `computeTarget()` 集合，各表面不会漂移。
- **精确回收**——只有记在 `managed` 账本里的条目会被摘除；手配的（borrowed）条目在任何切换（包括 pristine）后都保留。
- **pristine 也是一个目标**——off 通过与场景切换完全相同的流水线计算「空集 + 内核」，然后热重载。

## 安装

```bash
pi install npm:pi-scenes
```

或从 git 直装（无需构建，直接加载 TS 源码）：

```bash
pi install git:github.com/Feng-H/pi-scenes
```

然后 `/reload`，`/scene` 生效。

## 快速开始

```
/scene                 # 选择器：● 当前项目场景，◐ 全局场景，○ 未激活
/scene <Tab>           # 场景 + 下面的一级短列表（分组可继续补全）
/scene code-matt-pocock        # 切换（项目级；--global 全项目）
/scene off             # 原始 pi-agent（场景+通用层全卸，仅内核）
/scene off --common    # 仅通用层（旧语义）
/scene status          # 当前场景、生效资源、预算
/scene undo            # 回到上一个场景

/scene info …          # doctor · diff <名> · measure [名] · stats · history
/scene config …        # init · presets · migrate · suggest · evolve · update-assets · lock · lang
/scene registry …      # search [关键词] · add owner/repo · validate
/scene share …         # export <名> · import <文件|目录|URL>
```

分组明细：

```text
/scene info doctor          # 体检：双写法/缺失包/失效路径/明文密钥
/scene info diff <名>       # 切换预览：会增删什么
/scene info measure [名]    # 预算对比（默认对比仅通用层）
/scene info stats           # 用量仪表盘（TUI 面板）
/scene info history         # 最近切换

/scene config init --minimal  # 只建 common + office
/scene config init --project  # 写 <cwd>/.pi/scenes.json（可提交）
/scene config presets         # 合入缺失预置（不覆盖已有）
/scene config migrate         # 迁移 ≤0.6 遗留全局场景
/scene config suggest on|off  # 场景意图提示开关
/scene config evolve [auto]   # 用量驱动的吸收/淘汰提案
/scene config update-assets   # 同步预置模板/skill（改过的保留）
/scene config lock            # 写 scenes.lock（npm 版本 + git commit）
/scene config lang zh         # 切换界面语言（持久化，en 切回）

/scene registry search [关键词]  # 搜索社区预置（TUI 下为交互面板）
/scene registry add owner/repo   # 从仓库直接安装场景

/scene share export <名> --format json|dir|claude [--out <路径>]
/scene share import <文件|目录|URL> [--as <名>] [--global]
```

> **向后兼容**：旧的平铺命令（如 `/scene doctor`、`/scene export …`）仍作为隐藏别名可用，Tab 补全会把它们引导到新位置（`doc<Tab>` → `info doctor`）；场景名永远优先于组名。`/scene help` 打印这份总览。

首次运行 `/scene` 会询问是否生成模板，生成后编辑场景定义。模板内置 **九个预设场景 + 通用层**（包均在 npm 核验存在，2026-09；v0.15 起编码拆为双场景 `code-matt-pocock` / `code-poteto`）：

| 层 | 预设 packages | 理由 |
|---|---|---|
| `common` | `npm:pi-scenes`、`npm:pi-carryover` | 切换器自身 + 跨会话承接，恒需 |
| `code-matt-pocock` | `npm:pi-lens`、`npm:pi-subagents`、`mattpocock/skills`（engineering/** + grilling） | LSP/lint 实时反馈、子代理委派、Matt Pocock 工程流（grill→spec→tickets→implement→review→pr） |
| `code-poteto` | `npm:pi-lens`、`npm:pi-subagents`、`backnotprop/pstack`（poteto-mode + principle-*×22 + tdd/how/why/architect/arena/swarm/interrogate/blast-radius/unslop/no-comments/correct/reflect/statechart/ts-best-practices/figure-it-out/show-me-your-work/technical-writing） | LSP/lint 实时反馈、子代理委派、pstack 严谨工程流（poteto-mode 22 playbook 路由：bug 修复/特性/重构/性能/过夜跑…+ 22 条 principle 原则） |
| `office` | `npm:pi-docparser` | PDF/Office 文档解析 |
| `pm` | `npm:pi-web-access`、`npm:pi-goal-x`、`npm:@juicesharp/rpiv-todo` | 竞品/市场调研、目标规划与完成度审计、需求/任务清单 overlay |
| `research` | `npm:pi-web-access`、`npm:pi-subagents` | 多源搜索/抓取/PDF/视频，并行多角度深挖 |
| `writing` | `npm:pi-web-access` | 素材检索与事实核查（引用溯源） |
| `data` | `npm:pi-docparser`、`npm:pi-mcp-adapter` | 表格结构化抽取、接任意 MCP server（预置 SQL 编写与数据校验技能） |
| `learning` | `npm:pi-web-access`、`npm:pi-subagents` | 学习材料获取、并行多视角学习；预置 skill：eli5（大白话解释） |
| `productivity` | `npm:pi-carryover` | 个人生产力：任务清单驱动工作流与重要上下文沉淀（基于 Anthropic 知识插件规范） |

v0.8 起每个预设场景还携带流程模板（code-matt-pocock→`/pre-commit`、office→`/doc-from-notes`、pm→`/prd-skeleton`、research→`/deep-dive`、writing→`/fact-check`、data→`/data-audit`；v0.9 learning 场景→`/feynman` 费曼内化 + `/socratic` 苏格拉底检验 + `/flashcards` 闪卡复习，三件套），切换后直接可用；自己加模板只需往 `~/.pi/agent/scenes/<名>/prompts/` 丢 `.md` 文件。

每个场景同时生成 skill / prompts 目录骨架 `~/.pi/agent/scenes/<名>/{skills,prompts}/`，按需编辑：

```jsonc
// ~/.pi/agent/scenes.json
{
  "common": {                              // ── 通用层：所有场景恒加载
    "description": "通用层",
    "packages": ["npm:pi-zai-usage"],
    "skills": ["~/.pi/agent/scenes/common/skills"]
  },
  "scenes": {                              // ── 场景层：激活才叠加
    "code-matt-pocock": {
      "description": "写代码",
      "icon": "🍖",
      "packages": ["npm:pi-carryover"],
      "skills": ["~/.pi/agent/scenes/code-matt-pocock/skills"]
    },
    "office": {
      "description": "办公",
      "packages": [
        { "source": "npm:pi-docparser", "skills": ["doc-parse"] }   // object form = 只加载该包部分资源
      ],
      "skills": ["~/.pi/agent/scenes/office/skills"]
    }
  }
}
```

场景 skill 目录里放 `SKILL.md` 文件夹（或 `.md` 文件）即可，切换场景时整目录启停。
`/scene config init` 会创建 `~/.pi/agent/scenes/{common,code-matt-pocock,code-poteto,office,pm,research,writing,data,learning,productivity}/skills/` 骨架。

### 项目级 vs 全局（v0.7）

场景默认**项目级**：激活条目写入 `<cwd>/.pi/settings.json`，场景技能目录在 `<cwd>/.pi/scenes/<名>/skills`（预置技能首次切换时复制过去，复制即所有，随意改删）。新建目录只有通用层，项目间零泄漏。

两层 settings 各司其职：

| 层 | 文件 | 落点内容 |
|---|---|---|
| 资产层 | `~/.pi/agent/settings.json` | npm/本地扩展（工具不占提示 token）、通用层 skills、git 技能包零暴露锚点 |
| 激活层 | `<cwd>/.pi/settings.json` | 场景 delta 条目（`autoload:false` + skills 白名单）、场景技能目录路径 |

锚点让重切秒级：git 克隆常驻 `~/.pi/agent/git`，换个项目再切同一场景不会重新下载 15M。`/scene off` 有意保留锚点（零技能暴露、零成本）；`/scene <名> --global` 会把锚点替换为完整白名单条目（全目录生效）。两层互斥：任何切换都先摘净两层旧 managed 再写新层。

从 ≤0.6 升级？首个会话会提示一次；`/scene config migrate` 一步把遗留全局场景转为当前项目场景。

### 可移植场景（v0.17）

场景可以跟着仓库走，不再只属于某台机器。

- **项目 overlay**——`<cwd>/.pi/scenes.json` 覆盖 `~/.pi/agent/scenes.json`：项目标量优先；`common` 加法合并；项目场景的 `packages`/`skills`/`prompts` 有则替换全局；`mcpServers` 按 key 合并；`extends` 可指向全局场景。相对 skill/prompt 路径按 `.pi` 解析，跨机器可移植。
- **导出**——`/scene share export <名> --format json|dir|claude [--out <路径>]`：
  - `json`：单文件场景包；
  - `dir`：`scene.json` + `skills/` + `prompts/`（自包含）；
  - `claude`：`.claude-plugin/plugin.json` + `skills/` + `commands/` + `.mcp.json`。
- **导入**——`/scene share import <文件|目录|URL> [--as <名>] [--global]` 自动识别场景包、场景集、Claude Plugin；默认写项目层，导入的场景随仓库走。
- **锁文件**——`/scene config lock` 写 `scenes.lock`，记录每个包的 npm 版本与 git commit；`/scene info doctor` 报告漂移。锁是记录，不是强制 pin。
- **预置更新**——`/scene config presets` 列出缺失预置并合入，绝不覆盖你的定义。
- **minimal 初始化**——`/scene config init --minimal` 只建 `common` + `office`；`/scene config init --project` 写 `.pi/scenes.json`。
- **Schema**——`scenes.schema.json` 随包提供，复制到场景文件旁，并通过 `"$schema"` 提供编辑器补全。

### 可见预算（v0.18）

场景的价值是省上下文；v0.18 把它变成看得见的数字。

- **估算**——`/scene status` 显示当前场景的 `~X tokens`，拆成 skills（SKILL.md 的 name + description）、prompts（命令名 + description）与 tools（激活时用运行时注册表 JSON，否则静态回退）。公式 **CJK-aware**：中日韩码点按 1 token、其余按 ¼，向上取整，明确标注为估算（中文不再被低估约 5 倍）。
- **对比**——`/scene info measure [名]` 对比当前场景与目标场景；不带参数时对比仅通用层。报告绝对/百分比 token 差值与 tool 差值。
- **上下文与成本**——当活动模型暴露上下文窗口与输入价格时，status/measure/回执额外显示 `≈X% 上下文` 与 `≈$Y/轮`。
- **`--json`**——`/scene status --json`、`/scene info measure [名] --json` 输出单份 JSON（print/RPC/JSON 模式走 stdout；TUI 给一行可复制内容），供脚本与 AI 消费。
- **切换回执**——每次切换显示 `估算 tokens：5.1k → 3.4k（-1.7k）· tools -4`，一眼看出切换是否更轻。
- **历史**——`/scene info history` 列出最近切换；`/scene undo` 按原作用域（项目/全局）回到上一个场景。
- **统计面板**——`/scene info stats` 打开可滚动 TUI 面板：场景会话、资源调用 Top、反思命中率、提示冷却与最近切换；非 TUI 模式自动降级为文本通知。

### 资源加载方式：大件共享、小件复制、全程无软链接

切换场景时各资源到底怎么落到磁盘：

| 资源 | 机制 | 项目磁盘上 |
|---|---|---|
| 场景扩展（npm/git 包，如 anthropics/skills 技能包） | **声明式引用，永不复制**——settings 条目指向全局唯一安装（`~/.pi/agent/{npm,git}`），pi 直接从那里加载代码/SKILL.md | 什么都没有 |
| 场景技能目录（脚手架预置 + 你投进 `~/.pi/agent/scenes/<名>/skills` 的一切） | **每项目首次切换时复制一次**（幂等——只补缺失文件，绝不覆盖你的修改） | `<cwd>/.pi/scenes/<名>/skills/` |
| scenesRoot 之外的自定义技能路径（如 `~/my-shared-skills`） | 原样引用，不复制 | — |

两个值得记住的推论：

- **「存在」≠「加载」。** 切换换的是声明，磁盘留着切过的所有副本。office→code-matt-pocock 后，office 技能目录仍在 `<cwd>/.pi/scenes/office/`，但没有任何 settings 条目指向它——不被扫描、不被加载、零提示成本；意义仅是切回时秒级。
- **复制即所有。** 复制进项目的技能随意改删，升级 pi-scenes 永远不会碰它；想让改进全局生效，改全局源（`~/.pi/agent/scenes/<名>/skills/`），其他项目首切时自然复制到。

### 已知限制：每个包只有一份全局安装

场景*激活*已完全项目级（v0.7 锚点 + delta、v0.11 全空间隔离）：两个 pi 实例在不同项目可以同时跑不同场景，技能与扩展都按各自项目的 settings 生效。仍是全局单例的是*安装副本本身*：默认每包在 `~/.pi/agent/{npm,git}` 只装一份，两个项目给同一包钉不同版本做不到——用 `install: "project"`（实验版，见下）每项目各装一份。单项目工作流碰不到这个问题。

### 状态栏场景徽标

切换成功后状态栏常驻徽标（项目场景 `◆ code-matt-pocock`，全局场景 `◇ code-matt-pocock ⌘`），每次会话启动自动恢复，`/scene off` 清除。状态栏应该回答「我现在在哪个场景、哪一层」——而不是展示工具的内部状态。

徽标前缀可按场景用 `icon` 字段定制——emoji 完全可用（`🍖 code-matt-pocock` 对应 grill 烤架工程流、`🥔 code-poteto` 对应土豆）。脚手架预设自带 `🍖 🥔 📄 🎯 🔍 📝 📊`，选择器与 `/scene status` 同步显示同一 icon；未配置的场景回退 `◆`。

场景常打包工具型扩展，它们自己的 footer 输出会把状态栏拼得很吵。若使用任一编码预设（`code-matt-pocock` / `code-poteto`），pi-lens 的诊断 widget 与 `LSP Inactive` 状态可在**不损失任何 AI 侧价值**（turn-end 错误注入、`lens_diagnostics`、符号导航）的前提下静音，写入 `~/.pi-lens/config.json`：

```json
{ "ui": { "hideLspStatus": true }, "widget": { "visible": false } }
```

pi-scenes 绝不改第三方包的全局配置——徽标是它放到状态栏上的唯一东西。

## 自进化（用量驱动）

场景不是静态的。pi-scenes 观察你的实际使用并提议更新：

- **采集（被动，零感知）**——每次 `tool_call` 从 pi 的**运行时工具注册表**归因到包（source 路径 → 包身份），动态注册的工具也能计数；静态源码扫描仅作纯命令包的降级兜底。settings 里存在但不在任何场景定义的包记为*吸收候选*。会话结束的 LLM 反思是**可选**的（`evolve.reflection`，默认**关**）；开启后 fire-and-forget，绝不阻塞退出。
- **提案**——`/scene config evolve` 生成提案：
  - **吸收**：未纳管的包在 ≥2 个会话中出现 → 提议加入观察到的场景
  - **淘汰**：场景包连续 20 个会话零调用（且必须有过工具信号——纯命令包受保护）→ 提议移出；skill 反思 5 次以上「未用到」且 0 次「有用」→ 提议移出
  - **保护**：`common` 通用层与无工具信号的包（如只有 `/anywhere` 命令的扩展）**永不被自动变更**，只能用户手动改
- **应用（确认优先）**——每条提案展示 `scenes.json` diff 并逐条确认；接受后自动备份（`scenes.json.scenes-bak`）并热重载。`/scene config evolve auto` 开启会话结束静默应用（下次自然重载生效）。

阈值在 `scenes.json` 可调：

```jsonc
{
  "evolve": {
    "patience": 20,           // 连续零调用会话数 → 淘汰
    "absorbThreshold": 2,     // 未纳管出现次数 → 吸收
    "skillUnusedThreshold": 5, // skill 反思未用到次数 → 淘汰
    "reflection": false       // 会话结束 LLM 反思（默认关；绝不阻塞退出）
  }
}
```

用量数据：`~/.pi/agent/scenes-usage.json`（本机局部、惰性）。随时 `/scene info stats` 查看。

## 场景意图提示（v0.14）

不是每次都会记得先切场景再干活。pi-scenes 可以察觉并提示 —— **非阻塞 toast、每会话至多一次、永不自动切换**：

- **历史线**（会话启动）：本项目上次用过某场景（每次项目级切换都会记录，30 天有效），启动时提示恢复：`🍖 上次此项目用的是「code-matt-pocock」场景 → /scene code-matt-pocock`
- **意图线**（首条消息）：纯关键词启发式（无 LLM、零成本）。每个预置场景有内置词表（强词权重 2 / 弱词权重 1），场景还可用 `keywords` 字段自定义（权重 2）。best 得分 ≥ 2 且严格高于次名才出手（平手静默）；以 `/` 开头的命令输入永不参与匹配

防打扰：每会话最多提示一次（两线共享预算）；任何场景已激活时静默；连续忽略 3 次项目级冷却，直到你真正切换场景才重置。`/scene config suggest on|off` 总开关（缺省开）。全程只是 `ctx.ui.notify` 一行提示，不打断输入流。

## 工作原理

```
/scene code-matt-pocock
   │
   ├─ 读 scenes.json → 生效集合 = common ∪ code-matt-pocock（extends 链自动展开）
   ├─ 缺失的包 → confirm 后逐个 `pi install`（全局 scope pi 不自动装）
   ├─ 改写 settings.json（见「注入与回收」）
   └─ await ctx.reload()  → 扩展/skill 热重载，会话不中断
                         ↘ pi 询问 resources_discover → 场景流程模板出现为
                           /命令（零 settings 写入；切走后不再返回 → 自动消失）
```

### 安装 ≠ 加载（两层模型）

- **加载只看 settings.json。** 切换 = 改写 packages/skills 数组 + `ctx.reload()`；不在数组里的资源不会被加载——不注册工具、不占 prompt token。场景 skill 目录（`~/.pi/agent/scenes/<名>/skills`）不是 pi 自动发现路径，天然随场景启停。
- **磁盘文件保留。** 切走不卸载（彻底清理用 `pi remove`）；不在 settings 里的包只是惰性文件——切回秒级，零运行时成本。

一句话：**永远安装，只按场景加载**。注意：你手工 `pi install` 的条目属于你自己——pi-scenes 视为 `borrowed`，永不触碰，因此在**所有**场景都保持加载。

**包更新与场景无关。** 无论包被哪个场景引用，都只在全局安装一份（`~/.pi/agent/npm/`），场景只是拨动 `settings.json` 里的开关。因此 `pi update --extensions` 与当前在哪个场景无关（pi 的更新提示扫的是已安装包，不是活跃场景），且场景定义写的是不带版本的 `npm:<pkg>`，更新后下次切换/重载自动加载新版。注意 `0.x` 的 caret 范围不跨 minor——若更新提示反复出现，显式装指定版本：`pi install npm:<pkg>@<版本>`。

### 重复与冲突处理

- 同一写法在 common 与场景重复 → 并集时去重，只加载一次。
- 同包异写法（如 `npm:x@1.0.3` 与裸名 `npm:x`）→ 身份级去重取首个（common 优先）；settings 里手动 pin 的异写法条目视为 `borrowed`，不重复注入。`/scene` 切换与 `/scene status` 会对异写法发出提醒，建议统一。
- **本地路径与 npm 写法并存（v0.2.1）：** 若 settings 已通过本地路径加载某包（如你的开发目录 `/Users/you/dev/pi-carryover`），场景预设里的 `npm:pi-carryover` 会*借用*你的条目而不安装——跳过 `pi install`，绝不向 settings 追加第二种写法。这一点很关键：同一包双写法 = 同一扩展被加载两份 = pi 启动时工具重名冲突退出。若 settings 已陷入该状态（如手动 `pi install` 造成的重复），`/scene` 会拒绝切换并明确告知需要删除哪个条目。
- **热修（v0.2.2）：** `/scene <name>` 曾报 `Extension "command:scene" error: target.filter is not a function`——v0.2.1 重构时把 `computeTarget()` 返回的 `{packages, skills}` 对象传给了旧调用点用 `target.packages` 的地方，任何场景切换必触发。已修复，并补 command 层冒烟测试（独立测试文件 + `PI_SCENES_DIR` 环境变量 + 动态 import 隔离：扩展 default export 在模块求值时解析 base 目录，测试里静态 import 会直接读写真实 `~/.pi/agent`）。



### 注入与回收（不动你的手工配置）

- `~/.pi/agent/scenes-state.json` 记录本扩展上次注入 `settings.json` 的条目（`managed`）
- 切换时：**先精确摘除 managed 旧条目，再追加新目标中缺失的条目**
- 你手工配置的 packages/skills **永不触碰**；若场景目标与你手配重合，该条目视为 `borrowed`，切走时保留
- 每次写 `settings.json` 前自动备份为 `settings.json.scenes-bak`，写入走 tmp+rename 原子替换

### 字段说明

| 字段 | 说明 |
|---|---|
| `$schema` | 编辑器 schema 引用（v0.17）；scaffold 会把 `scenes.schema.json` 复制到文件旁 |
| `common.packages` / `common.skills` | 通用层资源，随任一激活场景加载（纯净模式除外） |
| `scenes.<name>.packages` | 支持 `"npm:<pkg>"`、`"git:github.com/u/r"`、本地路径字符串，及 object form（资源过滤，同 pi settings 规范） |
| `scenes.<name>.icon` | 状态栏徽标与选择器前缀（建议 emoji；缺省 `◆`） |
| `scenes.<name>.skills` | 路径/目录数组，支持 `~` 展开 |
| `scenes.<name>.prompts` | prompt 模板文件/目录（`.md`），支持 `~` 展开；经 `resources_discover` 动态注入，永不写 settings（v0.8） |
| `scenes.<name>.extends` | 🧪 继承父场景（union 合并，带环检测）——「主场景→子场景」层级的前向兼容入口 |
| `scenes.<name>.mcpServers` | 场景专有 MCP server（v0.13）；切换时注入、切走时精确回收；`${ENV}` 占位符在应用时展开 |
| `scenes.<name>.install` | 🧪 `global`（缺省）\| `project`——包装进 `<cwd>/.pi/node_modules` 而非共享全局存储（v0.19.1） |
| `registries` | 额外社区注册表（`owner/repo`），供 `/scene registry search` 搜索（v0.19.1） |
| `evolve.patience` / `evolve.absorbThreshold` / `evolve.skillUnusedThreshold` | 自进化阈值（见「自进化」节） |
| `evolve.reflection` | 会话结束 LLM 反思开关（默认 `false`；开启后 fire-and-forget，绝不阻塞退出） |
| `scenes.<name>.keywords` | v0.14 意图提示关键词（权重 2），叠加在预置内置词表之上 |
| `suggest.enabled` | 场景意图提示总开关（缺省开；`/scene config suggest on\|off`） |
| `lang` | 界面语言，由 `/scene config lang` 持久化（`en` \| `zh`；优先于 `PI_SCENES_LANG`） |

## 场景化 prompt 模板（v0.8）

固定流程（发版体检、审查步骤、调研套路）也属于场景。v0.8 为每个场景新增 `prompts` 字段，场景成为**工具 + 技能 + 流程模板**三位一体：

```jsonc
"scenes": {
  "research": {
    "packages": ["npm:pi-web-access"],
    "skills": ["~/.pi/agent/scenes/research/skills"],
    "prompts": ["~/.pi/agent/scenes/research/prompts"]  // ← 新增
  }
}
```

**接线方式——零 settings 污染。** 与 packages/skills 落 settings.json 不同，模板走 pi 的 `resources_discover` 事件：每次启动/重载 pi 会询问各扩展需要加载哪些额外资源，pi-scenes 按当前激活场景返回模板路径。切走场景后不再返回——模板自动消失，**不写 settings、无需清理、零残留**。

- scaffold 为每个预设场景预置一个流程模板（code-matt-pocock→`/pre-commit`、research→`/deep-dive`、writing→`/fact-check`、pm→`/prd-skeleton`、office→`/doc-from-notes`、data→`/data-audit`），vendored 复制到 `~/.pi/agent/scenes/<场景>/prompts/`（幂等，复制后归你所有，可改可删）
- 同名解析：你手写的模板（`~/.pi/agent/prompts/`、项目 `.pi/prompts/`）与包模板**优先于**场景模板——用户意图压过预设
- 为什么需要模板：把步骤清单固化成模板，模型就无法挑最快路径跳步；人只记命令名，清单由模板携带

## 回退方案

```bash
pi remove npm:pi-scenes          # 卸载扩展
cp ~/.pi/agent/settings.json.scenes-bak ~/.pi/agent/settings.json   # 如需恢复
```

managed 注入的条目在卸载前建议先 `/scene off` + 手工清理 `packages`/`skills` 里不想保留的条目；`scenes.json` / `scenes-state.json` / `scenes/` 目录留着不影响 pi 运行。

## 致谢

pi-scenes 只做策展与白名单裁剪；以下工作流属于各自的作者——感谢：

- **[Matt Pocock](https://github.com/mattpocock)** —— [mattpocock/skills](https://github.com/mattpocock/skills)（MIT）：`code-matt-pocock` 场景核心的工程流（grill→spec→tickets→implement→review→pr）与 grilling 拷问流。
- **[Lauren Tan (poteto)](https://github.com/poteto)** —— [pstack](https://github.com/cursor/plugins/tree/main/pstack)（MIT，经 [backnotprop/pstack](https://github.com/backnotprop/pstack) standalone 镜像分发）：`code-poteto` 场景核心的 poteto-mode（22 个 playbook）+ 22 条 principle 原则。
- **[Anthropic](https://github.com/anthropics/skills)** —— anthropics/skills（MIT）：`office` / `writing` 场景引用的办公四件套（docx/pptx/xlsx/pdf）、internal-comms 与 doc-coauthoring。
- **预置技能原作者** —— [blader/humanizer](https://github.com/blader/humanizer)、Hermes arXiv/OpenAlex 移植等 `assets/scene-skills/` 内的预置技能（MIT；逐文件归属声明见各 SKILL.md 尾部）。

所有上游技能保留各自的许可与仓库；场景白名单自动跟随上游更新。

## 社区注册表（v0.19.1）

场景可以被发现和安装——纯 HTTPS，无账号、无 token。

- **`/scene registry search [关键词]`**——列出 [`Feng-H/pi-scenes-presets`](https://github.com/Feng-H/pi-scenes-presets) 里的预置（名称/图标/描述，含关键词匹配）；内置条目会提示直接用内置名字。
- **`/scene registry add owner/repo`**——从仓库直接安装场景。解析顺序 `scene.json` → `scenes.json` → Claude 插件，分支先 `main` 后 `master`；`owner/repo#ref` 可固定分支，GitHub 的 `tree/<ref>/<子目录>` URL 也支持。默认装到项目层；`--global` / `--as` 与 `/scene share import` 一致。
- **额外注册表**——在 `scenes.json` 加 `"registries": ["owner/registry-repo"]` 即可搜索更多索引。
- **`/scene registry validate [registry|--all] [--remote]`**——提交或信任一个索引前先自检：命名规则、重名、描述长度、来源格式、`ref`/`path` 安全。`--remote` 额外用 `git ls-remote` 探测每个来源；`--json` 供脚本消费。

提交自己的预置：往注册表仓库提 PR——见 [`docs/PRESET-GUIDE.md`](docs/PRESET-GUIDE.md)。

## 实验：项目级扩展安装（v0.19.1）

默认 npm 扩展全局装一份、所有项目共享。若两个项目需要并排不同版本，场景可以声明**项目本地安装**：

```jsonc
"scenes": {
  "pinned": { "install": "project", "packages": ["npm:some-tool"] }
}
```

缺失的场景包会装进 `<cwd>/.pi/node_modules`（`npm install --prefix`），settings 条目指向项目本地路径。代价：每个项目一份拷贝。`/scene status` 会标 `[project]`，`doctor` 在缺失时报 `project-package-missing`。此特性为**实验性**——全局共享仍是推荐的默认行为。

## 演示

脚本化会话在 [`docs/demo/demo.sh`](docs/demo/demo.sh)；[`docs/demo/RECORDING.md`](docs/demo/RECORDING.md) 记录了用 vhs 或 asciinema 录制 Hero GIF 的完整步骤。

## 英文优先，中文可选（v0.19）

运行时输出默认**英文**。两种方式切到中文——所有通知、确认、选择器、诊断与内置预置描述都会跟随：

```text
/scene config lang zh      # 运行时切换，持久化到 scenes.json（推荐）
PI_SCENES_LANG=zh          # 环境变量
```

`/scene config lang en` 切回英文；`/scene config lang` 查看当前语言。持久化选择优先于环境变量。内置预置描述在展示层按当前语言翻译（旧脚手架写的中文描述在英文模式下渲染为英文，反之亦然）；用户自定义描述永不改写。预置脚手架按当前语言写入。

## MCP 安全（v0.19）

- MCP server 配置支持 `${ENV}` 占位，场景应用时从环境变量展开；未知占位保持原样并由 `/scene info doctor` 报告（`unresolved-mcp-env`）。
- 导入的 Claude 插件 / 场景包若在 `.mcp.json` 含明文密钥，会列出具体字段路径，提示改用 `${ENV}`。
- `/scene config init --project` 会在仓库 `.gitignore` 缺少 `.pi/` 时提示（从不代改文件）。

## 参与贡献

开发流程见 [CONTRIBUTING.md](CONTRIBUTING.md)；预置场景提交规范见 [docs/PRESET-GUIDE.md](docs/PRESET-GUIDE.md)。Issue 模板覆盖 bug / 功能 / 预置提交；PR 模板遵循 Summary / Evidence / Merge Danger。

## 开发

```bash
git clone https://github.com/Feng-H/pi-scenes && cd pi-scenes
npm test          # node:test，174 用例：注册表/search/add + 项目级安装 + i18n + MCP 环境变量安全 + 预算 + 历史/undo + stats + overlay + 导出/导入 + 锁文件 + 预置合并 + 身份解析 + 事务写入 + doctor/diff + Windows spawn shim + 搜索载荷/面板 + 注册表校验 + command 层冒烟
npm run health    # 离线预置体检：scaffold/继承/路径/vendored 资产/插件导入
npm run health -- --online  # 追加 npm/git 可达性与 git 技能 glob 命中
```

测试用 `PI_SCENES_DIR` 环境变量隔离基目录，不碰真实 `~/.pi/agent`。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)（英文为主）。当前版本：**v0.21.0**。

## 路线图

见 [ROADMAP.md](ROADMAP.md) —— 已交付里程碑（Trustworthy → Portable → Visible → Team-ready/Ecosystem）与候选方向。

## License

MIT
