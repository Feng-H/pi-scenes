---
name: course-book
description: "课程书稿工厂：把一步步的学习过程增量沉淀成 O'Reilly 级 HTML 书稿（浏览器可直读、可打印成 PDF）。Use when a lesson/module finishes and should be recorded into the course book, when the user asks 写入书稿/记录这一课/更新章节/构建书稿/出书/导出 PDF, or when bootstrapping a new course book."
version: 0.3
license: MIT
---

# course-book — 课程书稿工厂

核心思想：**书不是结课时才写的，是随课生长的**。每课结束追加一章（或修补既有章节），HTML 碎片增量拼装，随时构建、随时打印成 PDF。修补友好优先于华丽。

## 何时触发

- 一课/一模块讲完，需要沉淀为章节（用户交作业并复盘之后）
- 用户要求「写入书稿 / 更新某章 / 看看书 / 构建 / 出 PDF」
- 新学习项目启动，需要 bootstrap 书架

## 书架布局（bootstrap 时从本技能复制，复制后归该书所有、可改）

```
<book-dir>/
  build.py              # python3 零依赖组装器：chapters/*.html → dist/book.html
  assets/book.css       # 排版 + 打印样式
  chapters/NN-slug.html # 章节碎片：<section class="chapter" id="chN" data-status="draft">
  dist/book.html        # 构建产物（单文件、内联 CSS、提交 git、浏览器直开）
```

## 增量纪律（红线）

1. **只追加与修补，绝不整书重生成**。章节内小节用稳定 id（如 `#ch1-forward`），跨章引用锚 id 不锚位置。
2. **内容只来自真实教学会话**：课上讲了什么写什么——包括学生真实的练习答案、报错输出与修复过程，这些是本书最值钱的部分。不虚构、不美化。
3. **每章必须经学生（用户）审阅**：`data-status="draft"` 起步，审阅后改 `final`。构建报告会列出未定稿章节。
4. **练习答案随学习进度补入**：先留 `<details class="answer"><summary>答案（待补）</summary></details>`，用户完成后填入其真实答案与批注。

## 章节模板（O'Reilly 风格映射）

```html
<section class="chapter" id="ch1" data-status="draft">
  <header class="chapter-opener">
    <p class="kicker">第 1 章</p>
    <h1>训练的本质</h1>
    <p class="abstract">一句话说清本章……</p>
  </header>
  <aside class="lo"><p class="lo-title">本章你将学会</p><ul><li>…</li></ul></aside>
  <h2 id="ch1-forward">1.1 前向：……</h2>
  <p>……</p>
  <div class="example"><p class="ex-head">例 1-1 · 标题</p><pre>…代码…</pre></div>
  <aside class="callout note"><p class="co-label">注</p><p>……</p></aside>
  <aside class="callout tip"><p class="co-label">提示</p><p>……</p></aside>
  <aside class="callout warning"><p class="co-label">警告</p><p>……</p></aside>
  <div class="exercise"><p class="ex-head">练习 1-A · 标题</p><ol><li>…</li></ol>
    <details class="answer"><summary>答案（待补）</summary></details></div>
  <figure class="figure"><pre>…图示/表格…</pre><figcaption>图 1-1 · ……</figcaption></figure>
  <section class="summary"><h2>本章小结</h2><ul><li>…</li></ul></section>
  <dl class="vocab"><dt>术语</dt><dd>定义</dd></dl>
</section>
```

## 编号约定

章号 = 模块号；图/例/练习编号 `章-序`（图 1-2、例 3-1、练习 2-A 大写字母序）。序号只增不改，删内容不回收序号（防锚点漂移）。

## 排版类目（book.css 契约，勿自造类名）

`.cover .toc .chapter .chapter-opener .kicker .abstract .lo .example .ex-head .callout(.note/.tip/.warning) .co-label .exercise .answer .figure .tablewrap .vocab .summary`——语义见模板。书封面用 `.cover`，构建器自动在封面与首章之间插入目录。

## 构建与阅读

```bash
python3 build.py            # 组装 dist/book.html（单文件，可双击阅读/打印）
python3 build.py --serve    # 书桌模式：http://127.0.0.1:8765（端口可用 --port N 改）
```
书桌模式下自动激活标注层：划选文字→浮动按钮→备注框；双击段落直接批注；练习块「在此作答」；右侧面板管理全部备注。chapters/ 变动自动重建、浏览器热刷新。⚠️ 更新 build.py 本身后必须重启书桌（Ctrl+C 重跑 --serve）——服务器逻辑在启动时载入内存，换文件不热生效，旧 watcher 会用旧逻辑覆盖 dist。file:// 双击打开时标注层休眠，纯阅读体验。

## 标注闭环（学生↔AI 的协作协议）

标注存于 `annotations.json`（W3C TextQuoteSelector 锚定：anchor.exact/prefix/suffix/start/end + chapter）。

| 字段 | 取值 | 语义 |
|---|---|---|
| type | question / suggest / bug / discuss / answer | 疑问/修改建议/错误报告/讨论/练习作答 |
| disposition | sidebar（默认）/ rewrite / chat | 学生选的处理方式：读者问答进书 / 改写正文 / 只在会话里聊 |
| status | open / resolved / archived | AI 处理后置 resolved；内容吸收进正文（改写/重写）后置 archived（退役不渲染，json 留档） |

### 「处理书稿备注」流程（AI 执行，优先级 bug > question > answer > suggest > discuss）

1. 读 `annotations.json`，逐条处理 open 标注：
2. **先在会话里解释**（教学时刻：讲清概念，确认学生懂了）——无论 disposition 如何，这一步不能跳
3. 再按指令执行：
   - **备注文本含明确指令**（如「重写：…」「改为：…」「直接删掉」）→ 照备注执行，优先级高于 disposition
   - disposition=sidebar → 在锚点附近的合适位置烧录 `<aside class="callout qa"><p class="co-label">读者问答</p><p>问：… 答：…</p></aside>`（永久进书、可打印）
   - disposition=rewrite → 改写对应段落（保持小节稳定 id 不变）
   - disposition=chat → 不改书
   - type=answer（练习作答）→ 批改；把学生真实答案+批注烧进该练习的 `<details class="answer">`
4. 更新标注：status=resolved、resolution={at, summary:一句话处理摘要}
5. **烧录后自检**：在 dist/book.html 去标签纯文本中，验证每个锚点文本与其对应问答的距离（应在同位置后方 600 字符内，脚本比对而非目测）——防止烧录位置张冠李戴
6. 重建书稿（serve 模式下浏览器自动刷新），报告处理统计

已解决标注在浏览器中淡色保留（点开可回看 resolution），不进打印版。

## bootstrap 新书

1. 建目录，从本技能复制 `build.py`、`annotate.js`、`assets/book.css`
2. 写 `chapters/00-cover.html`（`<section class="cover">`：书名/副题/作者行/版本注记）
3. 每课结束：新建 `chapters/NN-slug.html` 按章节模板写入（或修补既有章），跑 `python3 build.py`
4. 学生在书桌模式下阅读+标注，AI 走「处理书稿备注」流程
5. 里程碑时提交 git（含 dist/ 产物与 annotations.json——标注是学习记录，值得版本化）

## 质量底线

- **比喻一致性（用户定的铁律）**：全书一个主类比系统（乐队宇宙——2026-09-26 用户三选后定稿，弃包子铺），映射表集中在首章「本书比喻约定」框维护；新概念必须先在主类比里找位置，找不到才允许局部新比喻并显式声明；行业通用比喻（下山/账本/教授小学生）作翻译层保留，首次出现与主类比对齐一次。禁止逐章换比喻。比喻密度三分法（2026-09-27 用户终版纠偏）：抽象概念首现→比喻+术语并提建立映射；正式讨论→术语为主、比喻仅点缀；操作/代码注释/数值→平实直说不打哑谜。严禁一个比喻词映射两个不同对象（教训：「曲库」一度同时指数据集和模型来源——HF 的正确映射是「音乐大市场」双职能：请乐队=模型、买曲目集=数据集）。切换/退役比喻时按整套词汇表清扫（不能只搜主词——如弃包子铺需同时扫 食材/刀工/蒸/尝/咸/火候 等全套炊事词）。映射质量双标准：表面像 + 因果角色一一对应（例：换乐器出别的声≠改习惯出别的味——前者是不动参数的行为，映射错即事故）。
- **结果产物直接渲染进书（用户铁律 2026-09-27）**：训练曲线/示意图等输出以 SVG 内嵌（贴合 book.css 配色），代码教做法、图给结论——读者不应被要求运行代码才能看到结果。
- **代码块必须一键复制（用户铁律 2026-09-26）**：annotate.js 自动给所有 pre 注入复制按钮（含 file:// 回退），新增代码块无需手动处理；selftest 有对应断言。
- **改 annotate.js / build.py / book.css 后必跑 `selftest.mjs`（13 项回归，全过才允许同步部署）**：
  `node selftest.mjs <书目录>/dist/book.html`（需先在任意可解析位置 `npm i jsdom`；测试含桩化 fetch/选区/布局 API，离线可跑）
- 服务器进程内存里是启动时的代码：更新 build.py 后必须重启书桌，否则旧 watcher 会用旧逻辑覆盖 dist（已实测咬人两次）
- 术语首次出现给中文+英文原文；每章末 `.vocab` 收录本章术语
- 代码块必有 `例 N-M` 标题；输出/报错用 `<samp>` 或独立 `pre` 并说明
- 教学契约的痕迹保留：练习、学生答案、踩坑实录是正文一等公民，不是附录



### 5. 实体书级出版装帧与翻页引擎 (v2.0 工业标准)

本书稿工厂支持直接输出具备经典出版物水准的精装印刷品：
1. **三级大纲架构**：
   - 必须以 `<p class="kicker">模块 X · 模块名</p>` 作为主大纲（Part 级容器）；
   - 以 `<h1>第 N 章 · 章节名</h1>` 作为二级大纲（Chapter 级）；
   - 以 `<h2>` 作为三级小节（Section 级），组装器将自动按模块聚合目录并生成经典虚线点导线（Dots Leader）。
2. **单页实体书翻阅引擎 (`paging.js`)**：
   - 自动生成底部磨砂悬浮胶囊控制台，支持键盘 `←` / `→` 键秒级翻书；
   - 支持单页沉浸翻阅与连续长卷轴模式自由切换；
   - 点击侧边栏或目录链接，自动光速翻到目标页并平滑对齐对应小节。
3. **印刷级双面排印系统 (`@page`)**：
   - 预设 `@page :left` 与 `@page :right`，偶数页自动打书名，奇数页自动打系列名，外侧页脚利用 CSS `counter(page)` 渲染真页码；
   - 目录点导线利用 `target-counter(attr(href), page)` 自动计算物理纸质页码；
   - 公式卡片与代码块配置 `page-break-inside: avoid`，彻底杜绝跨页撕裂。
4. **版权与独立确权规范**：
   - 封面遵循经典动物版画设计，严禁提及任何未经授权的商业出版品牌；
   - 扉页包含正规 CIP 数据、软硬件基准卡与作者独立版权信息。


### 6. 真·A4 物理排版与代码防跨页规范 (v2.5 终极出版标准)

本书稿工厂采用类似 PDF / 专业印刷软件的**动态物理拆页引擎**：
1. **严格 A4 物理比例（794px × 1123px，比例 1 : 1.414）**：
   - 屏幕上呈现为标准物理白纸纸张，深色工作台底衬；
   - 偶数页（左页）与奇数页（右页）自动微调装订线内外边距。
2. **原子块防跨页撕裂保护（Anti-Split Engine）**：
   - 代码块（`<pre>`）、数学卡片（`.formula-block`）、架构图（`.figure`）、练习盒（`.example`）均被声明为不可被物理拆分的原子块；
   - 引擎流式装入内容时，若当前 A4 纸下半截剩余高度不足以容纳该原子块，**严禁生硬跨页切断，必须自动开启下一张 A4 纸并将整块完整搬至新页顶部**，上一页底部保持优雅留白。
3. **双侧出版级页眉页脚（Running Headers & Footers）**：
   - **页眉**：自动提取 `<p class="kicker">` 作为模块名，结合 `<h1>` 章节名，渲染为 `模块 X · 模块名 • 第 N 章 章节名`，外侧标注文集系列；
   - **页脚**：左侧标注全书名，中间生成**全书真正连续的物理纸质页码**（如 `— 第 42 页 —`），右侧标注作者落款（如 `Feng-H 著`）。
4. **纸质书键盘翻阅与长卷切换**：
   - 支持键盘 `←` / `→`、`Space`、`PageUp/Down` 键秒级翻书；
   - 支持悬浮胶囊一键切回“连续长卷轴模式”垂直铺开。
