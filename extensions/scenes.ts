/**
 * scenes.ts — pi 场景切换器：通用层 + 分场景层的 extension / skill 打包切换。
 *
 * 核心思想：
 *   生效资源 = 通用层(common) ∪ 当前场景(scene)
 *   切换场景 = 改写 settings 的 packages/skills 数组 → ctx.reload() 热重载
 *   v0.8：场景化 prompt 模板 —— 不写 settings，监听 resources_discover 事件
 *   按当前激活场景动态返回 promptPaths（零持久化，切走即无）
 *
 * 双层模型（v0.7）：资产层（user 全局）与激活层（project 项目）分离
 *   旧版（≤0.6）把场景条目全部写进 ~/.pi/agent/settings.json —— 换目录启动 pi
 *   场景也跟着带过去。v0.7 起 /scene <name> 默认作用于当前项目（<cwd>/.pi），
 *   --global 才写全局。分层规则：
 *   · npm/local 条目（工具型扩展，不占系统提示）→ 全局层：装一次全局可用
 *   · git 多技能包（object form，全量暴露会污染系统提示）→ 双写：
 *     全局锚点 {source, autoload:false, skills:[]}（零暴露 + 共享全局克隆）
 *     项目 delta {source, autoload:false, skills:[场景子集]}（pi 原生 delta 机制：
 *     project 条目 autoload:false 时基于 user 级安装做增量启用，见 pi packages.md
 *     "project entry acts as a filtering delta over the personal package"）
 *   · 场景 scaffold 技能目录 → 项目层：<cwd>/.pi/scenes/<名>/skills
 *   · common 通用层 skills → 全局层（任何项目恒加载）
 *   两层互斥单激活：切换时先摘净两层旧 managed 再写新层；资产锚点不摘
 *   （零暴露无害，保留可让下次切换零下载秒切）。
 *
 * 分层模型（前向兼容「主场景→子场景」层级）：
 *   common  —— 通用层：任何场景下都恒加载的 packages + skills
 *   scenes  —— 平铺的场景表；每个场景可选 `extends: "<父场景名>"` 继承链
 *              （v0.1 未在文档主推，但解析器已实现 union 合并 + 环检测，
 *                未来「主场景/子场景」直接落地为 extends 链，无需改数据结构）
 *
 * 注入与回收（关键安全设计）：
 *   本扩展绝不整包覆盖 settings.json，只做「摘旧 + 补新」：
 *   - scenes-state.json 记录上次注入的条目（managed）
 *   - 切换时先从 packages/skills 里精确摘掉 managed 条目
 *   - 再追加新目标集合中「原本不存在」的条目
 *   - 用户手工配置的条目永不触碰；若目标条目用户已手配，视为 borrowed，切走时保留
 *
 * 命令：
 *   /scene              弹出选择器（当前场景高亮 ●）
 *   /scene <name>       切换到指定场景（默认项目级；参数 Tab 补全：/scene c<Tab> → /scene code-matt-pocock）
 *   /scene <name> --global  切换为全局场景（所有项目生效，≤0.6 语义）
 *   /scene off|none     关闭场景（摘两层，仅保留通用层；资产锚点保留）
 *   /scene status       显示当前激活与生效资源（项目/全局两级）
 *   /scene migrate      把 ≤0.6 遗留的全局场景转为当前项目场景
 *   /scene init         生成模板 scenes.json 与场景 skill 目录骨架
 *   /scene stats        用量仪表盘（会话数/工具调用/反思评分/未纳管观察）
 *   /scene doctor       体检配置与状态（双写法/缺失包/失效路径/明文密钥）
 *   /scene diff <名>    切换预览（增删 packages/skills/prompts/MCP）
 *   /scene evolve       生成进化提案并逐条确认应用（备份 + 热重载）
 *   /scene evolve auto  开关：会话结束自动应用进化（opt-in，不动 common/无工具包）
 *
 * 可发现性（v0.4.1）：命令 description 在注册时动态拼入场景名清单；
 * 参数 Tab 补全列出全部场景（icon+描述+当前标记）与子命令 ——
 * 不需要记忆任何场景名，空格后 Tab 即见全表。
 *
 * 自进化（v0.2，v0.16 增强）：
 *   采集：tool_call 归因（运行时工具注册表 source 路径 → 包身份；静态扫描仅兜底）+
 *         settings 未纳管条目观察 + 可选会话结束 LLM 反思（evolve.reflection，默认关）
 *   提案：吸收（未纳管 ≥2 次）→ 淘汰（连续 20 会话零调用且有过工具信号）
 *   保护：common 层与无工具信号的包（command-only）永不自动变更
 *
 * 文件：
 *   ~/.pi/agent/scenes.json        场景定义（用户编辑；含 evolve 阈值配置）
 *   ~/.pi/agent/scenes-state.json  全局层激活状态 + managed 追踪（本扩展维护）
 *   ~/.pi/agent/scenes-usage.json  用量记账与自进化数据（本扩展维护）
 *   ~/.pi/agent/settings.json      pi 全局设置（资产层：npm 扩展 + 锚点 + common skills）
 *   ~/.pi/agent/scenes/<名>/skills 全局场景 skill 目录（--global 模式与 vendor 源）
 *   <cwd>/.pi/settings.json        项目设置（激活层：delta 条目 + 场景 skills 相对路径）
 *   <cwd>/.pi/scenes-state.json    项目层激活状态 + managed 追踪（本扩展维护）
 *   <cwd>/.pi/scenes/<名>/skills   项目场景 skill 目录（vendor 复制目标）
 *
 * 环境变量：
 *   PI_SCENES_DIR          覆盖全局基目录（默认 ~/.pi/agent，测试用）
 *   PI_SCENES_PROJECT_DIR  覆盖项目基目录（默认 <cwd>/.pi，测试用）
 */

// v0.20.0 架构拆分：实现移入 src/，本文件保持为 pi 的唯一入口与公共 API 门面。
export * from "../src/types.ts";
export * from "../src/i18n.ts";
export * from "../src/util.ts";
export * from "../src/presets.ts";
export * from "../src/scenes-config.ts";
export * from "../src/evolve.ts";
export * from "../src/core.ts";
export * from "../src/search-tui.ts";
export { default } from "../src/extension.ts";
