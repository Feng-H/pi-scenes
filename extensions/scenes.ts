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
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ── i18n（v0.19）：英文优先，PI_SCENES_LANG=zh 切中文；v0.19.3 起为运行时状态，
// v0.19.4 起 /scene config lang 可切换并持久化到全局 scenes.json 的 "lang" 字段
// （优先级：scenes.json lang > PI_SCENES_LANG > en）
const ENV_LANG = (process.env.PI_SCENES_LANG ?? "").trim().toLowerCase();
let LANG_STATE: "en" | "zh" = ENV_LANG.startsWith("zh") ? "zh" : "en";
export function setLanguage(lang: "en" | "zh"): void {
	LANG_STATE = lang;
}
export function getLanguage(): "en" | "zh" {
	return LANG_STATE;
}
function t(en: string, zh: string): string {
	return LANG_STATE === "zh" ? zh : en;
}

/** 内置预置场景描述双语对照：用户文件里的描述若与任一变体一致，
 *  展示时按当前语言渲染（用户自定义文本永不改写） */
const PRESET_DESCRIPTION_I18N: Record<string, { en: string; zh: string }> = {
	common: {
		en: "Common layer: infrastructure that is always loaded",
		zh: "通用层：任何场景都恒加载的基础设施",
	},
	"code-matt-pocock": {
		en: "Coding: live code feedback (pi-lens), subagent delegation + Matt Pocock's workflow (grill→spec→tickets→implement→review→pr)",
		zh: "写代码：实时代码反馈（pi-lens）、子代理委派 + Matt Pocock 工程流（grill→spec→tickets→implement→review→pr）",
	},
	"code-poteto": {
		en: "Coding: pstack rigor engineering (poteto-mode's 22 playbooks + 22 principles, by Lauren Tan)",
		zh: "写代码：pstack 严谨工程流（poteto-mode 22 playbook 路由 + 22 条 principle 原则，Lauren Tan 出品）",
	},
	office: {
		en: "Office: document parsing & generation, internal comms",
		zh: "办公：文档解析与生成、内部沟通",
	},
	pm: {
		en: "Product: competitive research, goal planning, requirement tracking",
		zh: "产品经理：竞品调研、目标规划与需求跟踪",
	},
	research: {
		en: "Research: multi-source search, parallel deep dives, academic literature",
		zh: "咨询调研：多源检索、并行多角度深挖、学术文献",
	},
	writing: {
		en: "Writing: research, fact-checking, style polish",
		zh: "写作：素材检索、事实核查、文体打磨",
	},
	data: {
		en: "Data: table extraction, MCP to databases/BI",
		zh: "数据分析：表格抽取、MCP 接数据库/BI",
	},
	learning: {
		en: "Learning: internalization, Feynman checks, flashcard review",
		zh: "学习：知识内化、费曼检验、闪卡复习",
	},
	productivity: {
		en: "Productivity: task management and important context capture (based on the Anthropic spec)",
		zh: "个人生产力：任务管理、日历与重要上下文沉淀（基于 Anthropic 规范）",
	},
};

/** 展示层：内置预置场景的描述按当前语言渲染；自定义描述原样返回 */
export function displaySceneDescription(name: string, raw: string): string {
	const variant = PRESET_DESCRIPTION_I18N[name];
	if (!variant) return raw;
	return raw === variant.en || raw === variant.zh ? t(variant.en, variant.zh) : raw;
}

// ── 类型 ────────────────────────────────────────────────────

/** packages 数组条目：字符串 spec，或 object form（带资源过滤） */
export type PackageEntry = string | { source: string; [k: string]: unknown };

export interface SceneDef {
	description?: string;
	/** 状态栏徽标与选择器里的场景前缀（建议 emoji，如 🍖）；缺省 ◆ */
	icon?: string;
	/** 前向兼容：继承父场景（主场景→子场景层级），资源按链 union 合并 */
	extends?: string;
	packages?: PackageEntry[];
	/** skill 文件/目录路径，支持 ~ 前缀 */
	skills?: string[];
	/** prompt 模板文件/目录路径（.md），支持 ~ 前缀；经 resources_discover 动态注入，不落 settings。
	 *  同名时优先级低于用户手写模板（~/.pi/agent/prompts、项目 .pi/prompts）与包模板 */
	prompts?: string[];
	/** 场景专有 MCP servers 配置；激活时动态注入 settings.json，切走时精确回收 */
	mcpServers?: Record<string, unknown>;
	/** v0.14 意图提示自定义关键词（用户声明 → 权重 2，叠加在预置词表之上） */
	keywords?: string[];
	/** 🧪 v0.19.1 实验特性：场景包安装到项目本地 node_modules（磁盘换隔离） */
	install?: "global" | "project";
}

/** v0.19.4 把 scenes.json 的 "lang" 持久化选择应用到运行时状态（scenes.json > env） */
export { applyLangFromConfig };
function applyLangFromConfig(cfg: ScenesFile): void {
	if (cfg?.lang === "zh" || cfg?.lang === "en") setLanguage(cfg.lang);
}

export interface EvolveConfig {
	/** 连续多少个会话零调用后提议淘汰（默认 20） */
	patience?: number;
	/** 未纳管条目出现多少次后提议吸收（默认 2） */
	absorbThreshold?: number;
	/** skill 反思多少次「未用到」后提议淘汰（默认 5） */
	skillUnusedThreshold?: number;
	/** v0.16 会话结束 LLM 反思开关（默认关：不阻塞退出、不产生隐式 token 成本） */
	reflection?: boolean;
}

export interface ScenesFile {
	/** 编辑器 schema 引用（v0.17） */
	$schema?: string;
	common?: SceneDef;
	scenes?: Record<string, SceneDef>;
	/** 自进化配置（v0.2） */
	evolve?: EvolveConfig;
	/** v0.14 场景意图提示配置（缺省启用） */
	suggest?: { enabled?: boolean };
	/** v0.19.1 额外的社区注册表（owner/repo），缺省只用官方 pi-scenes-presets */
	registries?: string[];
	/** v0.19.4 界面语言（en|zh）；持久化 /scene config lang 的选择，优先于环境变量 */
	lang?: "en" | "zh";
}

export interface ResourceUsage {
	toolCalls?: number;
	lastUsed?: string;
	sessionsSeen?: number;
	absentStreak?: number;
	reflections?: { useful: number; unused: number };
}

export interface UsageFile {
	autoEvolve?: boolean;
	perScene: Record<string, { sessions: number; lastActive: string }>;
	perResource: Record<string, ResourceUsage>;
	/** 在 settings 中出现但不在任何场景定义的条目（吸收候选） */
	unmanagedSeen: Record<string, { count: number; lastSeen: string; scenes: string[] }>;
	/** 当前会话记账（跨 reload 存续）：seen = 本会话用过的资源 key */
	_current?: { file: string; scene: string | null; seen: string[] };
}

export type Proposal =
	| { kind: "absorb"; scene: string; entry: PackageEntry; reason: string }
	| { kind: "retire"; scene: string; key: string; label: string; skillPath?: string; reason: string };

export interface SceneState {
	/** 当前激活场景名；null = 仅通用层 */
	active: string | null;
	/** 本扩展注入 settings 的条目（切走时精确摘除） */
	managed: { packages: PackageEntry[]; skills: string[]; mcpServers?: string[] };
	/** v0.7 资产锚点（git 包 {source, autoload:false, skills:[]}）：零暴露 + 共享全局
	 *  克隆；off/切换不摘，让下次切换零下载秒切。仅全局层 state 使用。 */
	anchors?: PackageEntry[];
	/** state 结构版本：2 = v0.7+ 双层模型；缺省 = ≤0.6 遗留（全局场景模式） */
	version?: number;
	/** ≤0.6 遗留全局场景的迁移提示是否已弹过（仅全局层 state 使用） */
	migrateNotified?: boolean;
	/** v0.14 项目最近使用场景（历史线提示数据源；off 不清除，30 天过期） */
	lastScene?: string | null;
	lastSceneAt?: string;
	/** v0.14 意图提示记账：连续忽略计数（≥3 冷却静默，切换场景重置） */
	suggest?: { ignoreStreak: number; lastSuggestedAt?: string };
	/** v0.18 切换历史（最近 20 条，按写入层存放） */
	history?: SwitchRecord[];
}

export interface ApplyResult {
	addedPackages: PackageEntry[];
	addedSkills: string[];
	removedPackages: PackageEntry[];
	removedSkills: string[];
	borrowedPackages: PackageEntry[];
	borrowedSkills: string[];
	addedMcpServers?: string[];
	removedMcpServers?: string[];
	borrowedMcpServers?: string[];
}

/** v0.16 doctor 诊断项：稳定 code + 严重级别 + 人话 + 修复建议 */
export interface DiagnosisFinding {
	code: string;
	severity: "error" | "warning" | "info";
	message: string;
	fix?: string;
}

export interface ResourceDelta {
	packages: PackageEntry[];
	skills: string[];
	prompts: string[];
	mcpServers: string[];
}

/** v0.16 场景切换预览：增删资源 + 共享全局扩展标记 */
export interface SceneDiff {
	added: ResourceDelta;
	removed: ResourceDelta;
	sharedPackages: PackageEntry[];
}

export interface ImportReport {
	sceneName: string;
	sourcePath: string;
	scope: "project" | "global";
	secretPaths: string[];
	skillsCount: number;
	skills: string[];
	promptsCount: number;
	prompts: string[];
	mcpServersCount: number;
	mcpServers: string[];
	description: string;
}

/** v0.17 可移植场景包（export/import 的交换格式） */
export interface ScenePackage {
	schemaVersion: 1;
	name: string;
	description?: string;
	icon?: string;
	packages?: PackageEntry[];
	skills?: string[];
	prompts?: string[];
	mcpServers?: Record<string, unknown>;
	keywords?: string[];
}

export interface SceneExportReport {
	name: string;
	format: "json" | "dir" | "claude";
	outPath: string;
	files: number;
	warnings: string[];
}

export interface LockEntry {
	kind: "npm" | "git" | "local";
	name: string;
	version?: string;
	commit?: string;
}

export interface LockFile {
	lockVersion: 1;
	generatedAt: string;
	packages: Record<string, LockEntry>;
}

export interface LockDrift {
	spec: string;
	expected: string;
	actual: string;
}

/** v0.19.1 注册表条目 */
export interface RegistryEntry {
	name: string;
	description?: string;
	icon?: string;
	source: string;
	path?: string;
	ref?: string;
	keywords?: string[];
	builtin?: boolean;
}

export interface SearchResult {
	entry: RegistryEntry;
	registry: string;
}

/** v0.18 运行时工具元数据（用于 token 估算） */
export interface ToolMeta {
	name: string;
	description?: string;
	parameters?: unknown;
	sourcePath?: string;
}

export interface BudgetItem {
	id: string;
	label: string;
	tokens: number;
}

export interface PackageWeight {
	spec: string;
	installed: boolean;
	version?: string;
	sizeBytes?: number;
	shared: boolean;
	/** 🧪 项目本地安装（<cwd>/.pi/node_modules） */
	project?: boolean;
}

export interface SceneBudget {
	scene: string | null;
	skills: BudgetItem[];
	prompts: BudgetItem[];
	tools: BudgetItem[];
	mcpServers: string[];
	packages: PackageWeight[];
	skillTokens: number;
	promptTokens: number;
	toolTokens: number;
	totalTokens: number;
	approximate: boolean;
}

export interface BudgetDelta {
	from: SceneBudget;
	to: SceneBudget;
	tokenDelta: number;
	tokenPercent: number | null;
	toolDelta: number;
}

/** v0.19.7 模型预算上下文（由命令层从 ctx.model 注入） */
export interface ModelBudgetContext {
	contextWindow?: number;
	/** 每百万输入 token 的价格（美元） */
	inputCostPerMillion?: number;
}

export interface BudgetContextInfo {
	contextPercent: number | null;
	costPerTurn: number | null;
}

/** v0.19.7 可序列化预算（human 与 --json 共用同一份数据） */
export interface BudgetPayload {
	scene: string | null;
	skillTokens: number;
	promptTokens: number;
	toolTokens: number;
	totalTokens: number;
	approximate: boolean;
	contextPercent: number | null;
	costPerTurn: number | null;
	counts: { skills: number; prompts: number; tools: number };
	packages: PackageWeight[];
	mcpServers: string[];
}

export interface SceneStatusPayload {
	projectSceneFile: string | null;
	projectScene: string | null;
	globalScene: string | null;
	effectiveScene: string | null;
	/** 激活场景已从 scenes.json 删除（stale state） */
	activeMissing: boolean;
	scope: "project" | "user";
	packages: string[];
	skills: string[];
	prompts: string[];
	mcpServers: string[];
	budget: BudgetPayload;
	availableScenes: string[];
	anchors: string[];
	collisions: Array<{ id: string; entries: Array<{ where: string; spec: string }> }>;
}

export interface MeasurePayload {
	current: BudgetPayload;
	target: BudgetPayload;
	delta: { tokens: number; percent: number | null; tools: number };
	currentMissing: boolean;
	targetMissing: boolean;
}

export interface SwitchRecord {
	at: string;
	from: string | null;
	to: string | null;
	scope: "project" | "user";
	/** 撤销时应回到的层（from 所在层）；旧记录缺省回退 scope */
	fromScope?: "project" | "user";
}

export interface SceneSession {
	sessions: number;
	lastActive: string;
}

export interface SceneImportReport {
	sceneName: string;
	sourcePath: string;
	kind: "scene-package" | "scene-set" | "claude-plugin";
	scope: "project" | "global";
	scenes: string[];
	skillsCount: number;
	promptsCount: number;
	mcpServersCount: number;
	secretPaths: string[];
	warnings: string[];
}

// ── 工具函数 ────────────────────────────────────────────────

/** v0.15.1 预置场景常量：scaffold 模板与升级自动迁移共用（单一事实源）。
 *  code-poteto：Lauren Tan (poteto) pstack 严谨工程流，白名单按依赖成组裁剪。 */
const PRESET_CODE_POTETO: SceneDef = {
	description: t(
		"Coding: pstack rigor engineering (poteto-mode's 22 playbooks + 22 principles, by Lauren Tan)",
		"写代码：pstack 严谨工程流（poteto-mode 22 playbook 路由 + 22 条 principle 原则，Lauren Tan 出品）",
	),
	icon: "🥔", // poteto = 土豆的梗（上游官方 icon 是 crown，取谐音更亲民）
	packages: [
		"npm:pi-lens", // LSP/linter/格式化实时代码反馈
		"npm:pi-subagents", // 子代理委派（swarm/arena/interrogate 的并行多代理落地）
		{
			source: "git:github.com/backnotprop/pstack", // Poteto (Lauren Tan) pstack（MIT；standalone 镜像与上游 cursor/plugins/pstack 同步，README 明确支持 pi）
			skills: [
				// 主入口 + 硬依赖：poteto-mode 的 22 playbook 引用全部 principle-*
				"skills/poteto-mode/**",
				"skills/principle-*/**",
				// 严谨编码核心（白名单按依赖成组；组合技能的依赖已齐：
				// architect→arena；blast-radius→arena/how/why/unslop；technical-writing→unslop）
				"skills/tdd/**",
				"skills/how/**",
				"skills/why/**",
				"skills/architect/**",
				"skills/arena/**",
				"skills/swarm/**",
				"skills/interrogate/**",
				"skills/blast-radius/**",
				"skills/unslop/**",
				"skills/no-comments/**",
				"skills/correct/**",
				"skills/reflect/**",
				"skills/statechart/**",
				"skills/typescript-best-practices/**",
				"skills/figure-it-out/**",
				"skills/show-me-your-work/**",
				"skills/technical-writing/**",
			],
			// 排除（按需自加）：ketchup-video、make-bot-ui、bro（非编码）、
			// setup-pstack（Cursor 模型选择器，pi 不适用）、automate-me、
			// create-verification-skill 系列（meta 类，用时再加）
		},
	],
	skills: ["~/.pi/agent/scenes/code-poteto/skills"],
	prompts: ["~/.pi/agent/scenes/code-poteto/prompts"],
};

function expandHome(p: string): string {
	if (p === "~") return os.homedir();
	if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
	return p;
}

/** 稳定字符串化（key 排序），用于 object 条目的相等性判断 */
function canonical(v: unknown): string {
	if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
	if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
	const obj = v as Record<string, unknown>;
	const keys = Object.keys(obj).sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
}

function sameEntry(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	return canonical(a) === canonical(b);
}

function removeFrom<T>(arr: T[] | undefined, targets: T[]): T[] {
	if (!arr) return [];
	return arr.filter((item) => !targets.some((t) => sameEntry(item, t)));
}

function specOf(e: PackageEntry): string {
	return typeof e === "string" ? e : e.source;
}

function signOf(n: number): string {
	return n >= 0 ? "+" : "-";
}

const ENV_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** v0.19 递归展开 MCP 配置里的 ${ENV} 占位；未设置的变量保留原样 */
export function expandEnvPlaceholders<T>(value: T): T {
	if (typeof value === "string") {
		return value.replace(ENV_PATTERN, (m, name: string) => (process.env[name] === undefined ? m : process.env[name]!)) as T;
	}
	if (Array.isArray(value)) return value.map((v) => expandEnvPlaceholders(v)) as T;
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, expandEnvPlaceholders(v)]),
		) as T;
	}
	return value;
}

/** 资源 key → 短标签（canonical JSON 或路径末两段） */
function shortLabel(k: string): string {
	try {
		const v = JSON.parse(k);
		if (typeof v === "string") return v;
		if (v && typeof v === "object" && v.source) return v.source;
	} catch { /* 条目不可读：退回路径展示 */ }
	return k.split(path.sep).slice(-2).join("/");
}

/** v0.19.5 简易 glob 匹配（skills 白名单用）：** 跨段、* 单段；无通配符的字面量额外允许目录前缀 */
export function globMatchPath(pattern: string, relPath: string): boolean {
	const segs = pattern
		.split("/")
		.map((seg) => {
			if (seg === "**") return "(?:[^/]+/)*[^/]+";
			return seg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
		})
		.join("/");
	if (new RegExp(`^${segs}$`).test(relPath)) return true;
	if (!pattern.includes("*")) return new RegExp(`^${segs}(?:/|$)`).test(relPath);
	return false;
}

/** npm spec → {name, version}；scoped 包（@scope/name@ver）也正确解析。
 *  版本是 pin，不参与包身份。 */
function parseNpmSpec(spec: string): { name: string; version?: string } | null {
	const rest = spec.startsWith("npm:") ? spec.slice(4) : spec;
	if (!rest) return null;
	const m = rest.match(/^(@[^/]+\/[^@]+|[^@]+)(?:@(.+))?$/);
	if (!m) return null;
	return { name: m[1], version: m[2] };
}

/** git 目录 → 稳定身份 host/owner/repo（统一分隔符，去掉 .git 后缀） */
function gitIdentity(gitDir: string): string {
	return gitDir.replace(/\\/g, "/").replace(/\.git$/, "");
}

/** 包描述：类别 + 跨来源包名 + 来源身份（不含版本/ref） */
interface PackageDescription {
	kind: "npm" | "git" | "local";
	name: string;
	identity: string;
}

function describePackage(entry: PackageEntry): PackageDescription | null {
	const spec = typeof entry === "string" ? entry : entry?.source ?? "";
	if (!spec) return null;
	const loc = specLocation(spec);
	if (loc.kind === "npm" && loc.npmName) return { kind: "npm", name: loc.npmName, identity: loc.npmName };
	if (loc.kind === "git" && loc.gitDir) {
		return { kind: "git", name: path.basename(loc.gitDir), identity: gitIdentity(loc.gitDir) };
	}
	if (loc.kind === "local" && loc.localPath) {
		const abs = path.resolve(expandHome(loc.localPath));
		return { kind: "local", name: path.basename(abs), identity: abs };
	}
	return null;
}

/** 包条目的来源身份（工具归因匹配用）：npm 名、git host/owner/repo、本地绝对路径 */
function packageIdentity(entry: PackageEntry): string[] {
	const d = describePackage(entry);
	return d ? [d.identity] : [];
}

/** 包名（跨来源可比）：npm scope/name、git 仓库名、本地目录名 */
function packageNameOf(entry: PackageEntry): string | null {
	return describePackage(entry)?.name ?? null;
}

/**
 * 🧪 v0.19.1 实验特性：把场景包（非 common）的 npm 条目重映射到项目本地
 * node_modules 绝对路径（install: "project" 场景专用）。common 与非 npm 条目原样保留。
 * 返回 specs：本地路径 → 原始 npm spec（安装命令仍用 npm spec + --prefix）。
 */
function remapProjectPackages(
	packages: PackageEntry[],
	commonPackages: PackageEntry[],
	projectDir: string,
): { packages: PackageEntry[]; specs: Map<string, string> } {
	const specs = new Map<string, string>();
	const out = packages.map((e) => {
		if (commonPackages.some((c) => sameResource(c, e))) return e;
		const d = describePackage(e);
		if (!d || d.kind !== "npm") return e;
		const local = path.join(projectDir, "node_modules", ...d.name.split("/"));
		specs.set(local, `npm:${d.name}`);
		return local;
	});
	return { packages: out, specs };
}

/**
 * 身份级判等：同一包的不同写法（裸名 vs @版本 pin、本地路径 vs npm 名）视为同一资源。
 * 规则：
 * - 来源身份相同（同 npm 名 / 同 git host/owner/repo / 同本地绝对路径）→ 同一包
 * - 两个 local 路径不同 → 不同包（绝对路径是身份）
 * - 两个 git 仓库 owner/repo 不同 → 不同包（anthropics/skills ≠ mattpocock/skills）
 * - 其余同名（local↔npm、git↔npm）→ 同一包，防同包双写法导致工具冲突
 */
function sameResource(a: PackageEntry, b: PackageEntry): boolean {
	if (sameEntry(a, b)) return true;
	const da = describePackage(a);
	const db = describePackage(b);
	if (!da || !db) return false;
	if (da.identity === db.identity) return true;
	if (da.kind === "local" && db.kind === "local") return false;
	if (da.kind === "git" && db.kind === "git") return false;
	return da.name === db.name;
}

/** 身份级去重（keep-first：common 优先于场景、子场景优先于父场景） */
function dedupeByIdentity(entries: PackageEntry[]): PackageEntry[] {
	const out: PackageEntry[] = [];
	for (const e of entries) if (!out.some((x) => sameResource(x, e))) out.push(e);
	return out;
}

/** 项目场景里的相对路径（skill/prompt/local package）解析到 <cwd>/.pi；npm/git/~ 原样 */
export function normalizeScenePaths(def: SceneDef, projectDir: string): SceneDef {
	const resolve = (p: string): string => {
		if (p.startsWith("npm:") || p.startsWith("git:")) return p;
		if (p === "~" || p.startsWith("~/") || path.isAbsolute(p)) return p;
		return path.join(projectDir, p);
	};
	return {
		...def,
		packages: def.packages ? mapPackagePaths(def.packages, resolve) : undefined,
		skills: def.skills ? def.skills.map(resolve) : undefined,
		prompts: def.prompts ? def.prompts.map(resolve) : undefined,
	};
}

/** 写回项目层时，项目 scenes 根下的绝对路径还原为 ./scenes/<name>/... */
export function denormalizeScenePaths(def: SceneDef, projectDir: string, projectScenesRoot: string): SceneDef {
	const rel = (p: string): string => {
		if (p.startsWith("npm:") || p.startsWith("git:")) return p;
		const abs = path.resolve(expandHome(p));
		if (abs === projectScenesRoot || abs.startsWith(projectScenesRoot + path.sep)) {
			return "./" + path.relative(projectDir, abs).split(path.sep).join("/");
		}
		return p;
	};
	return {
		...def,
		packages: def.packages ? mapPackagePaths(def.packages, rel) : undefined,
		skills: def.skills ? def.skills.map(rel) : undefined,
		prompts: def.prompts ? def.prompts.map(rel) : undefined,
	};
}

function mapPackagePaths(entries: PackageEntry[], fn: (p: string) => string): PackageEntry[] {
	return entries.map((e) => {
		if (typeof e === "string") return fn(e);
		if (e && typeof e === "object" && typeof (e as Record<string, unknown>).source === "string") {
			return { ...e, source: fn((e as Record<string, unknown>).source as string) };
		}
		return e;
	});
}

/**
 * v0.17 项目 overlay：global 为底，project 覆盖。
 * - common 加法合并（数组 union，按身份去重）
 * - 同名场景浅合并：project 标量覆盖；packages/skills/prompts 有则替换；
 *   mcpServers 按 key 合并；extends 以 project 为准
 * - evolve / suggest 按字段覆盖
 */
export function mergeScenes(global: ScenesFile, project: ScenesFile, projectDir: string): ScenesFile {
	const hasProject = Boolean(project) && Object.keys(project).some((k) => k !== "$schema");
	if (!hasProject) return global;

	const out: ScenesFile = { ...global };
	if (project.$schema) out.$schema = project.$schema;

	if (project.common) {
		const g = global.common ?? {};
		const p = normalizeScenePaths(project.common, projectDir);
		out.common = {
			...g,
			...p,
			packages: dedupeByIdentity([...(g.packages ?? []), ...(p.packages ?? [])]),
			skills: [...new Set([...(g.skills ?? []), ...(p.skills ?? [])])],
			prompts: [...new Set([...(g.prompts ?? []), ...(p.prompts ?? [])])],
			mcpServers: { ...(g.mcpServers ?? {}), ...(p.mcpServers ?? {}) },
		};
	}

	if (project.scenes) {
		const scenes: Record<string, SceneDef> = { ...(global.scenes ?? {}) };
		for (const [name, raw] of Object.entries(project.scenes)) {
			const pDef = normalizeScenePaths(raw, projectDir);
			const gDef = global.scenes?.[name];
			if (!gDef) {
				scenes[name] = pDef;
				continue;
			}
			scenes[name] = {
				...gDef,
				...pDef,
				packages: pDef.packages ?? gDef.packages,
				skills: pDef.skills ?? gDef.skills,
				prompts: pDef.prompts ?? gDef.prompts,
				mcpServers: { ...(gDef.mcpServers ?? {}), ...(pDef.mcpServers ?? {}) },
				extends: pDef.extends ?? gDef.extends,
			};
		}
		out.scenes = scenes;
	}

	if (project.evolve) out.evolve = { ...(global.evolve ?? {}), ...project.evolve };
	if (project.suggest) out.suggest = { ...(global.suggest ?? {}), ...project.suggest };
	return out;
}

/** 生效配置里的全部包（common ∪ 所有场景，按身份去重） */
function allPackages(cfg: ScenesFile): PackageEntry[] {
	return dedupeByIdentity([
		...(cfg.common?.packages ?? []),
		...Object.values(cfg.scenes ?? {}).flatMap((d) => d.packages ?? []),
	]);
}

function skillNameOf(file: string): string {
	try {
		const head = fs.readFileSync(file, "utf8").slice(0, 4000);
		const m = head.match(/^name:\s*["']?([^"'\n#]+?)["']?\s*$/m);
		if (m) return m[1].trim();
		const t = head.match(/^#\s+(.+)$/m);
		if (t) return t[1].trim();
	} catch { /* 头部读取失败：退回文件名 */ }
	return path.basename(file).replace(/\.md$/i, "");
}

/** 展开场景 skill 条目为单个 skill 清单（目录→子 SKILL.md / .md 文件） */
function listSkillChildren(skillPaths: string[]): { id: string; label: string }[] {
	const out: { id: string; label: string }[] = [];
	for (const p of skillPaths) {
		let stt: fs.Stats;
		try {
			stt = fs.statSync(p);
		} catch {
			continue;
		}
		if (stt.isFile()) {
			if (/\.md$/i.test(p)) out.push({ id: p, label: skillNameOf(p) });
			continue;
		}
		let ents: fs.Dirent[];
		try {
			ents = fs.readdirSync(p, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of ents) {
			if (e.isDirectory()) {
				const sk = path.join(p, e.name, "SKILL.md");
				if (fs.existsSync(sk)) out.push({ id: sk, label: skillNameOf(sk) });
			} else if (/\.md$/i.test(e.name) && !/^SKILL\.md$/i.test(e.name)) {
				out.push({ id: path.join(p, e.name), label: skillNameOf(path.join(p, e.name)) });
			}
		}
	}
	return out;
}

function extractText(resp: unknown): string {
	const r = resp as any;
	const c = r?.choices?.[0]?.message?.content ?? r?.content ?? r?.text ?? "";
	if (typeof c === "string") return c;
	if (Array.isArray(c)) return c.filter((x: any) => x?.type === "text").map((x: any) => x.text).join("");
	return "";
}

function parseJsonLoose(text: string): any | null {
	const stripped = text.replace(/```(?:json)?/g, "");
	const start = stripped.indexOf("{");
	const end = stripped.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	try {
		return JSON.parse(stripped.slice(start, end + 1));
	} catch {
		return null;
	}
}

/** 递归收集 JS/TS 源文件（限量，避免大包扫描过久） */
function collectJsFiles(root: string, out: string[], budget: { n: number }): void {
	if (budget.n <= 0) return;
	let ents: fs.Dirent[];
	try {
		ents = fs.readdirSync(root, { withFileTypes: true });
	} catch {
		return;
	}
	const subdirs: string[] = [];
	for (const e of ents) {
		if (budget.n <= 0) return;
		if (e.isFile() && /\.(ts|js|mjs|cjs)$/.test(e.name)) {
			out.push(path.join(root, e.name));
			budget.n -= 1;
		} else if (e.isDirectory() && !["node_modules", ".git"].includes(e.name)) {
			subdirs.push(path.join(root, e.name));
		}
	}
	for (const d of subdirs) {
		collectJsFiles(d, out, budget);
		if (budget.n <= 0) return;
	}
}

/**
 * 进化提案（纯函数）：
 * - 吸收：unmanaged 条目出现 ≥ absorbThreshold 次 → 提议加入观察到的场景
 * - 淘汰：场景层包 absentStreak ≥ patience 且有工具信号（toolCalls>0 或归因表有工具）→ 提议移出
 * - 保护：common 层永不淘汰；无任何工具信号的包（command-only，如 pi-anywhere）永不淘汰
 * - skill：反思 useful==0 且 unused ≥ skillUnusedThreshold → 提议移出
 */
export function computeProposals(
	cfg: ScenesFile,
	usage: UsageFile,
	opts: { patience?: number; absorbThreshold?: number; skillUnusedThreshold?: number; hasTools?: Set<string> } = {},
): Proposal[] {
	const patience = opts.patience ?? cfg.evolve?.patience ?? 20;
	const absorbThreshold = opts.absorbThreshold ?? cfg.evolve?.absorbThreshold ?? 2;
	const skillUnused = opts.skillUnusedThreshold ?? cfg.evolve?.skillUnusedThreshold ?? 5;
	const proposals: Proposal[] = [];

	for (const [key, u] of Object.entries(usage.unmanagedSeen ?? {})) {
		if (u.count < absorbThreshold) continue;
		const scene = u.scenes[u.scenes.length - 1];
		if (!scene || !cfg.scenes?.[scene]) continue;
		let entry: PackageEntry;
		try {
			entry = JSON.parse(key) as PackageEntry;
		} catch {
			continue;
		}
		proposals.push({ kind: "absorb", scene, entry, reason: `${u.count} 个会话在场但不在任何场景定义` });
	}

	for (const [scene, def] of Object.entries(cfg.scenes ?? {})) {
		for (const e of def.packages ?? []) {
			const key = canonical(e);
			const r = usage.perResource?.[key];
			const signalCapable = (r?.toolCalls ?? 0) > 0 || opts.hasTools?.has(key);
			if (!r || !signalCapable) continue;
			if ((r.absentStreak ?? 0) >= patience) {
				proposals.push({ kind: "retire", scene, key, label: specOf(e), reason: `连续 ${r.absentStreak} 个会话零调用（累计 ${r.toolCalls ?? 0} 次）` });
			}
		}
		for (const p of def.skills ?? []) {
			const rl = usage.perResource?.[expandHome(p)]?.reflections;
			if (!rl || rl.useful > 0 || rl.unused < skillUnused) continue;
			proposals.push({ kind: "retire", scene, key: expandHome(p), label: p, skillPath: p, reason: `反思 ${rl.unused} 次均未用到` });
		}
	}
	return proposals;
}

/** 应用提案（纯函数）：返回新 cfg，不改原对象 */
export function applyProposals(cfg: ScenesFile, proposals: Proposal[]): ScenesFile {
	const next: ScenesFile = structuredClone(cfg);
	next.scenes ??= {};
	for (const p of proposals) {
		const def = (next.scenes[p.scene] ??= {});
		if (p.kind === "absorb") {
			def.packages ??= [];
			if (!def.packages.some((x) => sameEntry(x, p.entry))) def.packages.push(p.entry);
		} else if (p.skillPath) {
			def.skills = (def.skills ?? []).filter((s) => s !== p.skillPath);
		} else {
			def.packages = (def.packages ?? []).filter((e) => canonical(e) !== p.key);
		}
	}
	return next;
}

function readJson<T>(file: string, fallback: T): T {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as T;
	} catch {
		return fallback;
	}
}

/** 原子写 JSON（tmp + rename），避免写一半被读到 */
function writeJson(file: string, data: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	fs.renameSync(tmp, file);
}

type StagedWrite = { file: string; tmp: string; original?: Buffer; existedBefore: boolean };

function fileBytesIfRegular(file: string): Buffer | undefined {
	try {
		return fs.statSync(file).isFile() ? fs.readFileSync(file) : undefined;
	} catch {
		return undefined;
	}
}

/** 把 JSON 写到同目录临时文件，等待统一提交 */
function stageJson(file: string, data: unknown): StagedWrite {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
	fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	return { file, tmp, original: fileBytesIfRegular(file), existedBefore: fs.existsSync(file) };
}

/** 多文件提交：全部 rename 成功才算成功；任一失败回滚已提交文件并清理临时文件 */
function commitStaged(staged: StagedWrite[]): void {
	const committed: StagedWrite[] = [];
	try {
		for (const s of staged) {
			fs.renameSync(s.tmp, s.file);
			committed.push(s);
		}
	} catch (err) {
		for (const s of committed.reverse()) {
			try {
				if (s.original !== undefined) fs.writeFileSync(s.file, s.original);
				else if (!s.existedBefore) fs.rmSync(s.file, { force: true });
			} catch { /* 回滚尽力而为 */ }
		}
		for (const s of staged) {
			try {
				fs.rmSync(s.tmp, { force: true });
			} catch { /* 临时文件清理尽力而为 */ }
		}
		throw err;
	}
}

/** spec → 包名 / 本地路径，用于「是否已安装」探测 */
function specLocation(spec: string): { kind: "npm" | "git" | "local"; npmName?: string; gitDir?: string; localPath?: string } {
	if (spec.startsWith("npm:")) {
		const parsed = parseNpmSpec(spec);
		return { kind: "npm", npmName: parsed?.name ?? spec.slice(4) };
	}
	// git:github.com/user/repo[@ref] / git:https://... / git:git@host:path[.git]
	if (spec.startsWith("git:")) {
		let rest = spec.slice(4);
		if (rest.startsWith("https://")) rest = rest.slice("https://".length);
		if (rest.startsWith("git@")) {
			const m = rest.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
			if (m) return { kind: "git", gitDir: path.join(m[1], m[2]) };
		}
		// github.com/user/repo@ref 或 host/path 形式
		const noRef = rest.split("@")[0].replace(/\.git$/, "");
		const parts = noRef.split("/");
		if (parts.length >= 3) return { kind: "git", gitDir: path.join(parts[0], ...parts.slice(1)) };
		return { kind: "npm", npmName: noRef };
	}
	if (spec.startsWith("/") || spec.startsWith("./") || spec.startsWith("../")) {
		return { kind: "local", localPath: spec };
	}
	// 裸名视为 npm 包（settings 示例支持 "pi-skills" 这种写法）
	const parsed = parseNpmSpec(spec);
	return { kind: "npm", npmName: parsed?.name ?? spec };
}

// ── 核心（纯逻辑，可单测；所有路径由 baseDir 注入） ──────────

export interface CorePaths {
	baseDir: string;
	scenesFile: string;
	stateFile: string;
	usageFile: string;
	settingsFile: string;
	scenesRoot: string; // ~/.pi/agent/scenes（全局场景 skill 目录约定根）
	npmDir: string; // ~/.pi/agent/npm
	gitRoot: string; // ~/.pi/agent/git
	// v0.7 项目层（激活层）
	projectDir: string; // <cwd>/.pi
	projectSettingsFile: string; // <cwd>/.pi/settings.json
	projectStateFile: string; // <cwd>/.pi/scenes-state.json
	projectScenesRoot: string; // <cwd>/.pi/scenes
	// v0.10：vendored 资产指纹（包内预设 vs 用户落盘的安全更新基线）
	assetsManifest: string; // <scenesRoot>/.assets-manifest.json
	// v0.16：切换失败的错误日志（机器本地，便于事后排查）
	errorLog: string; // <baseDir>/scenes-errors.log
	// v0.17：项目级场景 overlay / 锁文件 / schema
	projectScenesFile: string; // <cwd>/.pi/scenes.json
	schemaFile: string; // <baseDir>/scenes.schema.json
	projectSchemaFile: string; // <cwd>/.pi/scenes.schema.json
	lockFile: string; // <baseDir>/scenes.lock
	projectLockFile: string; // <cwd>/.pi/scenes.lock
}

export function makeCore(baseDir: string, projectDir?: string) {
	const projDir = projectDir || process.env.PI_SCENES_PROJECT_DIR || path.join(process.cwd(), ".pi");
	const paths: CorePaths = {
		baseDir,
		scenesFile: path.join(baseDir, "scenes.json"),
		stateFile: path.join(baseDir, "scenes-state.json"),
		usageFile: path.join(baseDir, "scenes-usage.json"),
		settingsFile: path.join(baseDir, "settings.json"),
		scenesRoot: path.join(baseDir, "scenes"),
		npmDir: path.join(baseDir, "npm"),
		gitRoot: path.join(baseDir, "git"),
		projectDir: projDir,
		projectSettingsFile: path.join(projDir, "settings.json"),
		projectStateFile: path.join(projDir, "scenes-state.json"),
		projectScenesRoot: path.join(projDir, "scenes"),
		assetsManifest: path.join(baseDir, "scenes", ".assets-manifest.json"),
		errorLog: path.join(baseDir, "scenes-errors.log"),
		projectScenesFile: path.join(projDir, "scenes.json"),
		schemaFile: path.join(baseDir, "scenes.schema.json"),
		projectSchemaFile: path.join(projDir, "scenes.schema.json"),
		lockFile: path.join(baseDir, "scenes.lock"),
		projectLockFile: path.join(projDir, "scenes.lock"),
	};

	/** 原始全局层（不含项目 overlay） */
	function loadRawGlobal(): ScenesFile {
		return readJson<ScenesFile>(paths.scenesFile, {});
	}

	/** 原始项目层 */
	function loadRawProject(): ScenesFile {
		return readJson<ScenesFile>(paths.projectScenesFile, {});
	}

	/** 生效配置 = 全局 ← 项目 overlay（v0.17） */
	function loadScenes(): ScenesFile {
		return mergeScenes(loadRawGlobal(), loadRawProject(), paths.projectDir);
	}

	function saveScenes(cfg: ScenesFile): void {
		writeJson(paths.scenesFile, cfg);
	}

	function saveProjectScenes(cfg: ScenesFile): void {
		writeJson(paths.projectScenesFile, cfg);
	}

	/** 场景定义所在层（写回时用） */
	function sceneLayer(name: string): "project" | "global" | "both" | "none" {
		const g = Boolean(loadRawGlobal().scenes?.[name]);
		const p = Boolean(loadRawProject().scenes?.[name]);
		if (g && p) return "both";
		if (p) return "project";
		if (g) return "global";
		return "none";
	}

	/** 写回单个场景：项目定义（含 both）写项目层，纯全局写全局层 */
	function persistScene(name: string, def: SceneDef): void {
		const layer = sceneLayer(name);
		if (layer === "project" || layer === "both") {
			const p = loadRawProject();
			p.scenes = {
				...(p.scenes ?? {}),
				[name]: denormalizeScenePaths(def, paths.projectDir, paths.projectScenesRoot),
			};
			saveProjectScenes(p);
		} else {
			const g = loadRawGlobal();
			g.scenes = { ...(g.scenes ?? {}), [name]: def };
			saveScenes(g);
		}
	}

	function loadStateFrom(file: string): SceneState {
		const s = readJson<Partial<SceneState>>(file, {});
		return {
			active: s.active ?? null,
			managed: {
				packages: Array.isArray(s.managed?.packages) ? s.managed!.packages : [],
				skills: Array.isArray(s.managed?.skills) ? s.managed!.skills : [],
				mcpServers: Array.isArray(s.managed?.mcpServers) ? s.managed!.mcpServers : [],
			},
			anchors: Array.isArray(s.anchors) ? s.anchors : [],
			version: s.version,
			migrateNotified: s.migrateNotified,
			lastScene: s.lastScene ?? null,
			lastSceneAt: s.lastSceneAt,
			suggest:
				s.suggest && typeof s.suggest.ignoreStreak === "number"
					? { ignoreStreak: s.suggest.ignoreStreak, lastSuggestedAt: s.suggest.lastSuggestedAt }
					: undefined,
			history: Array.isArray(s.history) ? (s.history as SwitchRecord[]) : [],
		};
	}

	/** 全局层状态（v0.6 及之前唯一的状态文件；loadState 为其兼容别名） */
	function loadUserState(): SceneState {
		return loadStateFrom(paths.stateFile);
	}

	function saveUserState(st: SceneState): void {
		writeJson(paths.stateFile, st);
	}

	/** 项目层状态（v0.7 激活层） */
	function loadProjectState(): SceneState {
		return loadStateFrom(paths.projectStateFile);
	}

	function saveProjectState(st: SceneState): void {
		writeJson(paths.projectStateFile, st);
	}

	/** 生效激活：项目层优先，其次全局层（两层互斥单激活，但演进/边界下取项目优先） */
	function effectiveActive(): string | null {
		return loadProjectState().active ?? loadUserState().active;
	}

	/** 生效激活的落层 */
	function effectiveScope(): "project" | "user" {
		return loadProjectState().active ? "project" : "user";
	}

	function loadUsage(): UsageFile {
		const u = readJson<Partial<UsageFile>>(paths.usageFile, {});
		return {
			autoEvolve: u.autoEvolve ?? false,
			perScene: u.perScene ?? {},
			perResource: u.perResource ?? {},
			unmanagedSeen: u.unmanagedSeen ?? {},
			_current: u._current,
		};
	}

	function saveUsage(usage: UsageFile): void {
		writeJson(paths.usageFile, usage);
	}

	/** 切换失败的错误日志：机器本地、追加写、失败不影响主流程 */
	function logError(stage: string, err: unknown): void {
		try {
			const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
			fs.appendFileSync(paths.errorLog, `${new Date().toISOString()} [${stage}] ${detail}\n`, "utf8");
		} catch { /* 日志失败不阻断 */ }
	}

	/**
	 * v0.16 运行时工具归因：把 pi 工具注册表里的 source 路径映射回包身份。
	 * 优先用已配置包的最长根匹配（支持 git 子目录与本地路径），npm store 按
	 * node_modules 结构解析（含 scoped），未配置的 git 包退回 host/owner/repo。
	 */
	/** realpath 对齐（store 可能被 symlink；macOS /var→/private/var 亦同） */
	function resolveReal(p: string): string {
		try {
			return fs.realpathSync(path.resolve(expandHome(p)));
		} catch {
			return path.resolve(expandHome(p));
		}
	}

	/**
	 * v0.19.5：工具来源路径 → 包身份。双侧 realpath 兼容：store 可能被 symlink
	 * （demo 录制环境），macOS /var→/private/var 亦同——原始与 realpath 形态都试。
	 */
	function toolSourcePackage(sourcePath: string, cfg?: ScenesFile): string | null {
		const absOrig = path.resolve(expandHome(sourcePath));
		let absReal = absOrig;
		try {
			absReal = fs.realpathSync(absOrig);
		} catch { /* 不存在的路径：保持原样 */ }
		const nmOrig = path.join(paths.npmDir, "node_modules");
		let nmReal = nmOrig;
		try {
			nmReal = fs.realpathSync(nmOrig);
		} catch { /* store 未创建 */ }
		const gitOrig = paths.gitRoot;
		let gitReal = gitOrig;
		try {
			gitReal = fs.realpathSync(gitOrig);
		} catch { /* git store 未创建 */ }
		const fromStore = (abs: string, store: string): string | null => {
			if (abs === store || abs.startsWith(store + path.sep)) {
				const parts = path.relative(store, abs).split(path.sep);
				if (parts[0]?.startsWith("@") && parts[1]) return `${parts[0]}/${parts[1]}`;
				if (parts[0]) return parts[0];
			}
			return null;
		};
		for (const [abs, nm] of [
			[absOrig, nmOrig],
			[absReal, nmReal],
		]) {
			const hit = fromStore(abs, nm);
			if (hit) return hit;
		}
		const conf = cfg ?? loadScenes();
		const entries: PackageEntry[] = [
			...(conf.common?.packages ?? []),
			...Object.values(conf.scenes ?? {}).flatMap((d) => d.packages ?? []),
		];
		const roots = entries
			.map((e) => {
				const loc = specLocation(typeof e === "string" ? e : e.source);
				if (loc.kind === "git" && loc.gitDir) {
					return { root: resolveReal(path.join(paths.gitRoot, loc.gitDir)), id: gitIdentity(loc.gitDir) };
				}
				if (loc.kind === "local" && loc.localPath) {
					const root = path.resolve(expandHome(loc.localPath));
					return { root, id: root };
				}
				return null;
			})
			.filter((x): x is { root: string; id: string } => x !== null)
			.sort((a, b) => b.root.length - a.root.length);
		for (const r of roots) {
			for (const abs of [absOrig, absReal]) {
				if (abs === r.root || abs.startsWith(r.root + path.sep)) return r.id;
			}
		}
		for (const g of [gitOrig, gitReal]) {
			if (absOrig.startsWith(g + path.sep)) {
				const parts = path.relative(g, absOrig).split(path.sep);
				if (parts.length >= 3) return parts.slice(0, 3).join("/");
			}
		}
		return null;
	}

	/** v0.16 反思开关：默认关（显式 evolve.reflection=true 才开启） */
	function reflectionEnabled(cfg: ScenesFile): boolean {
		return cfg.evolve?.reflection === true;
	}

	/** 解析场景（沿 extends 链 union 合并，带环检测）——主场景/子场景的落点 */
	function resolveScene(name: string, cfg: ScenesFile): SceneDef {
		const merged: SceneDef = { packages: [], skills: [], prompts: [], mcpServers: {} };
		const seen = new Set<string>();
		let cur: string | null = name;
		while (cur) {
			if (seen.has(cur)) throw new Error(t(`Scene extends cycle at: ${cur}`, `场景 extends 链存在环：${cur}`));
			seen.add(cur);
			const def = cfg.scenes?.[cur];
			if (!def) throw new Error(t(`Scene not found: ${cur}`, `场景不存在：${cur}`));
			merged.packages = dedupeEntries([...(merged.packages ?? []), ...(def.packages ?? [])]);
			merged.skills = [...new Set([...(merged.skills ?? []), ...(def.skills ?? [])])];
			merged.prompts = [...new Set([...(merged.prompts ?? []), ...(def.prompts ?? [])])];
			if (def.mcpServers) {
				merged.mcpServers = { ...(merged.mcpServers ?? {}), ...def.mcpServers };
			}
			if (def.description && !merged.description) merged.description = def.description;
			if (def.icon && !merged.icon) merged.icon = def.icon;
			if (def.keywords?.length) merged.keywords = [...new Set([...(merged.keywords ?? []), ...def.keywords])];
			if (def.install) merged.install = def.install;
			cur = def.extends ?? null;
		}
		return merged;
	}

	function dedupeEntries(entries: PackageEntry[]): PackageEntry[] {
		const out: PackageEntry[] = [];
		for (const e of entries) if (!out.some((x) => sameEntry(x, e))) out.push(e);
		return out;
	}

	/** 生效集合 = 通用层 ∪ 场景链（skills 展开 ~，去重；拆分 common/scene 归属供双层落点） */
	function computeTarget(
		active: string | null,
		cfg: ScenesFile,
	): {
		packages: PackageEntry[];
		commonPackages: PackageEntry[];
		scenePackages: PackageEntry[];
		skills: string[];
		commonSkills: string[];
		sceneSkills: string[];
		prompts: string[];
		mcpServers: Record<string, unknown>;
	} {
		const common = cfg.common ?? {};
		let scene: SceneDef = {};
		if (active) scene = resolveScene(active, cfg);
		// v0.9 空间隔离：拆分归属——与通用层同身份的场景包归通用层（常驻语义优先，防双层重复）
		const commonPackages = dedupeEntries([...(common.packages ?? [])]);
		const scenePackagesAll = dedupeEntries([...(scene.packages ?? [])]);
		const scenePackages = scenePackagesAll.filter((e) => !commonPackages.some((c) => sameResource(c, e)));
		const packages = dedupeByIdentity(dedupeEntries([...commonPackages, ...scenePackagesAll]));
		const commonSkills = [...new Set([...(common.skills ?? [])].map(expandHome))];
		const sceneSkills = [...new Set([...(scene.skills ?? [])].map(expandHome))];
		const skills = [...new Set([...commonSkills, ...sceneSkills])];
		const prompts = [...new Set([...(common.prompts ?? []), ...(scene.prompts ?? [])].map(expandHome))];
		const mcpServers = expandEnvPlaceholders({
			...(common.mcpServers ?? {}),
			...(scene.mcpServers ?? {}),
		}) as Record<string, unknown>;
		return { packages, commonPackages, scenePackages, skills, commonSkills, sceneSkills, prompts, mcpServers };
	}

	/** 包是否已安装（探测 npm 目录 / git clone 目录 / 本地路径） */
	function isPackageInstalled(entry: PackageEntry): boolean {
		const spec = typeof entry === "string" ? entry : entry?.source;
		if (!spec) return false;
		const loc = specLocation(expandHome(spec));
		if (loc.kind === "npm" && loc.npmName) {
			return fs.existsSync(path.join(paths.npmDir, "node_modules", loc.npmName, "package.json"));
		}
		if (loc.kind === "git" && loc.gitDir) {
			return fs.existsSync(path.join(paths.gitRoot, loc.gitDir));
		}
		if (loc.kind === "local" && loc.localPath) {
			return fs.existsSync(expandHome(loc.localPath));
		}
		return false;
	}

	/** object form 带资源过滤字段（git 多技能包）判定：项目层 delta 候选 */
	function isFilteredEntry(e: PackageEntry): boolean {
		if (typeof e !== "object" || e === null) return false;
		return ["skills", "extensions", "prompts", "themes"].some((k) => Array.isArray((e as Record<string, unknown>)[k]));
	}

	/** 场景 skill 路径 → 项目层映射：全局 scenesRoot 下的路径转项目相对（相对 <cwd>/.pi 解析），
	 *  其余（用户自定义绝对/~ 路径）原样写入项目 settings */
	function mapSceneSkillToProject(p: string): { entry: string; dir?: string; globalDir?: string } {
		const scenesRootAbs = expandHome(paths.scenesRoot);
		const abs = expandHome(p);
		if (abs === scenesRootAbs || abs.startsWith(scenesRootAbs + path.sep)) {
			const rel = path.relative(scenesRootAbs, abs); // e.g. "coding/skills"
			return {
				entry: path.posix.join("scenes", rel.split(path.sep).join("/")),
				dir: path.join(paths.projectScenesRoot, rel),
				globalDir: abs,
			};
		}
		// 项目 overlay 的场景目录：<cwd>/.pi/scenes/<name>/... → settings 相对路径
		const projRootAbs = path.resolve(paths.projectScenesRoot);
		const absResolved = path.resolve(abs);
		if (absResolved === projRootAbs || absResolved.startsWith(projRootAbs + path.sep)) {
			const rel = path.relative(projRootAbs, absResolved);
			return {
				entry: path.posix.join("scenes", rel.split(path.sep).join("/")),
				dir: absResolved,
				globalDir: absResolved,
			};
		}
		return { entry: p };
	}

	/** 幂等复制目录内容（仅复制目标缺失项，不覆盖用户已有）：返回复制文件数 */
	function copyTreeIfMissing(src: string, dst: string): number {
		let st: fs.Stats;
		try {
			st = fs.statSync(src);
		} catch {
			return 0;
		}
		if (!st.isDirectory()) return 0;
		fs.mkdirSync(dst, { recursive: true });
		let n = 0;
		for (const e of fs.readdirSync(src, { withFileTypes: true })) {
			const s = path.join(src, e.name);
			const d = path.join(dst, e.name);
			if (fs.existsSync(d)) continue;
			if (e.isDirectory()) n += copyTreeIfMissing(s, d);
			else {
				fs.copyFileSync(s, d);
				n++;
			}
		}
		return n;
	}

	/**
	 * 把目标集合落进 settings（v0.7 双层）：
	 * 1. 摘掉两层 state.managed 里的旧条目（精确匹配；两层互斥单激活）
	 * 2. 按层落点追加（项目层 filtered 条目加 autoload:false 转 delta；全局层
	 *    补资产锚点；场景 scaffold skills 映射为项目相对路径 + 幂等复制 vendor 资产）
	 * 3. preInstallPackages = 安装缺失包动作之前的快照；
	 *    pi install 会自己往 settings 写条目，diff 出来的（在目标集合内的）也归 managed
	 * 返回统计。两份 settings.json 先备份再原子写。
	 *
	 * scope："project"（默认项目级，v0.7 产品语义）| "user"（--global，≤0.6 兼容语义）。
	 * 为向后兼容旧调用（三参），签名默认值取 "user"；命令层显式传 scope。
	 */
	function applyToSettings(
		target: {
			packages: PackageEntry[];
			skills: string[];
			commonSkills?: string[];
			sceneSkills?: string[];
			mcpServers?: Record<string, unknown>;
		},
		active: string | null,
		preInstallPackages: PackageEntry[] | undefined,
		scope: "user" | "project" = "user",
	): ApplyResult {
		const useProject = scope === "project";
		const sceneSkills = target.sceneSkills ?? [];
		const userSettings = readJson<Record<string, unknown>>(paths.settingsFile, {});
		const projSettings = readJson<Record<string, unknown>>(paths.projectSettingsFile, {});
		const oldUserPkgs = Array.isArray(userSettings.packages) ? (userSettings.packages as PackageEntry[]) : [];
		const oldUserSkills = Array.isArray(userSettings.skills) ? (userSettings.skills as string[]) : [];
		const oldProjPkgs = Array.isArray(projSettings.packages) ? (projSettings.packages as PackageEntry[]) : [];
		const oldProjSkills = Array.isArray(projSettings.skills) ? (projSettings.skills as string[]) : [];
		const prevUser = loadUserState();
		const prevProj = loadProjectState();

		// 1) 摘旧：两层 managed 都摘（互斥单激活；资产锚点 anchors 不摘）
		let userPkgs = removeFrom(oldUserPkgs, prevUser.managed.packages);
		let userSkills = removeFrom(oldUserSkills, prevUser.managed.skills);
		let projPkgs = removeFrom(oldProjPkgs, prevProj.managed.packages);
		let projSkills = removeFrom(oldProjSkills, prevProj.managed.skills);
		let anchors = prevUser.anchors ?? [];

		// mcpServers 处理：摘除旧 managed
		const oldUserMcps = (userSettings.mcpServers && typeof userSettings.mcpServers === "object" && !Array.isArray(userSettings.mcpServers))
			? { ...(userSettings.mcpServers as Record<string, unknown>) }
			: {};
		const oldProjMcps = (projSettings.mcpServers && typeof projSettings.mcpServers === "object" && !Array.isArray(projSettings.mcpServers))
			? { ...(projSettings.mcpServers as Record<string, unknown>) }
			: {};
		const prevUserMcps = prevUser.managed.mcpServers ?? [];
		const prevProjMcps = prevProj.managed.mcpServers ?? [];
		let userMcps = { ...oldUserMcps };
		for (const k of prevUserMcps) {
			delete userMcps[k];
		}
		let projMcps = { ...oldProjMcps };
		for (const k of prevProjMcps) {
			delete projMcps[k];
		}

		// 全局模式：目标 filtered 条目替换同包锚点（sameEntry 精确匹配锚点写法，
		// 不碰用户手配的同包裸 spec —— 后者走 borrowed 语义保留）
		if (!useProject) {
			for (const a of [...anchors]) {
				if (!target.packages.some((t) => isFilteredEntry(t) && sameResource(t, a))) continue;
				userPkgs = userPkgs.filter((x) => !sameEntry(x, a));
				anchors = anchors.filter((x) => x !== a);
			}
		}

		const result: ApplyResult = {
			addedPackages: [],
			addedSkills: [],
			removedPackages: [...oldUserPkgs.filter((p) => !userPkgs.some((x) => sameEntry(x, p))), ...oldProjPkgs.filter((p) => !projPkgs.some((x) => sameEntry(x, p)))],
			removedSkills: [...oldUserSkills.filter((s) => !userSkills.includes(s)), ...oldProjSkills.filter((s) => !projSkills.includes(s))],
			borrowedPackages: [],
			borrowedSkills: [],
			addedMcpServers: [],
			removedMcpServers: [
				...prevUserMcps.filter((k) => !(k in userMcps)),
				...prevProjMcps.filter((k) => !(k in projMcps)),
			],
			borrowedMcpServers: [],
		};

		// 2) 补新：包条目按层落点
		const newUserManagedPkgs: PackageEntry[] = [];
		const newProjManagedPkgs: PackageEntry[] = [];
		for (const raw of target.packages) {
			// 项目模式下 filtered 条目 → delta 形态（autoload:false 复用全局克隆 + 白名单启用）
			// v0.9 空间隔离：项目模式下场景包（含裸 npm 串）一律落项目层 delta，全局层只留零暴露锚点。
			// 裸 spec → 通用 delta（** 通配全启用）：复用 delta+锚点机制共享全局安装（零磁盘复制、零重复加载），
			// 加载仅在本项目生效 —— 新目录只见通用层，场景包不再串场。
			const isCommon = (target.commonPackages ?? []).some((c) => sameResource(c, raw));
			const landed = useProject && !isCommon;
			const e: PackageEntry = landed
				? isFilteredEntry(raw)
					? { ...(raw as Record<string, unknown>), autoload: false }
					: { source: specOf(raw), autoload: false, skills: ["**"], extensions: ["**"], prompts: ["**"], themes: ["**"] }
				: raw;
			if (landed) {
				// 零暴露锚点形态判定：autoload:false 且四类资源过滤全空 —— 什么也不加载，
				// 不构成「用户的全局选择」；旧版未入账的锚点也走归一化补账而非借用
				const isAnchorForm = (x: PackageEntry | undefined): boolean =>
					typeof x === "object" &&
					x !== null &&
					(x as Record<string, unknown>).autoload === false &&
					["skills", "extensions", "prompts", "themes"].every((k) => {
						const v = (x as Record<string, unknown>)[k];
						return !Array.isArray(v) || v.length === 0;
					});
				const preUserList = preInstallPackages ?? oldUserPkgs;
				const existing = userPkgs.find((x) => sameResource(x, raw));
				// 用户手配 = 摘旧后仍在、pre 快照已有、且非锚点形态（功能性全局条目才算用户选择）
				if (existing !== undefined && !isAnchorForm(existing) && preUserList.some((x) => sameResource(x, raw))) {
					result.borrowedPackages.push(raw);
					continue;
				}
				// 锚点归一化：裸串/旧形态 → 唯一锚点形态，并补入 anchors 账本（旧版未入账自愈）。
				// 本地路径条目（🧪 项目级安装）不建全局锚点——路径只在当前项目有意义。
				const locKind = specLocation(specOf(raw)).kind;
				const anchor: PackageEntry = { source: specOf(raw), autoload: false, skills: [] };
				if (locKind !== "local" && !anchors.some((a) => sameResource(a, anchor))) anchors.push(anchor);
				userPkgs = userPkgs.filter((x) => x !== existing && !sameEntry(x, anchor));
				userPkgs.push(anchor);
			}
			let pkgsRef = landed ? projPkgs : userPkgs;
			const sink = landed ? newProjManagedPkgs : newUserManagedPkgs;
			const preList = preInstallPackages ?? (landed ? oldProjPkgs : oldUserPkgs);
			if (pkgsRef.some((x) => sameEntry(x, e))) {
				// 已存在：若来自 pi install 在本次切换中的写入（pre 快照里没有）→ 纳管
				const inPre = preList.some((x) => sameEntry(x, e));
				if (!inPre) sink.push(e);
				else result.borrowedPackages.push(e);
			} else if (typeof e === "object" && e !== null && pkgsRef.some((x) => sameResource(x, e))) {
				// 目标是对象形态（带 skills/extensions 等资源过滤），现存的同包条目是裸 spec：
				// - 裸 spec 是 pi install 在本次切换中刚写入的（不在 pre 快照里）→ 替换为对象形态，
				//   否则 anthropics/skills 这类多技能包会全量加载，场景级裁剪失效；
				// - 裸 spec 是用户先前手配的（在快照里）→ 尊重用户全局选择，视为借用。
				const preExisting = preList.some((x) => sameResource(x, e));
				if (!preExisting) {
					if (landed) {
						projPkgs = projPkgs.filter((x) => !sameResource(x, e));
						pkgsRef = projPkgs;
					} else {
						userPkgs = userPkgs.filter((x) => !sameResource(x, e));
						pkgsRef = userPkgs;
					}
					pkgsRef.push(e);
					sink.push(e);
					result.addedPackages.push(e);
				} else {
					result.borrowedPackages.push(e);
				}
			} else if (pkgsRef.some((x) => sameResource(x, e))) {
				// 同包不同写法（如用户手动 pin 了版本）：视为借用，避免重复注入与重复加载
				result.borrowedPackages.push(e);
			} else {
				pkgsRef.push(e);
				sink.push(e);
				result.addedPackages.push(e);
			}
		}

		// skills 按层落点：场景 scaffold 目录（项目模式）映射为项目相对路径 + 幂等复制 vendor
		const newUserManagedSkills: string[] = [];
		const newProjManagedSkills: string[] = [];
		for (const s of target.skills) {
			const isSceneSkill = sceneSkills.includes(s);
			if (useProject && isSceneSkill) {
				const m = mapSceneSkillToProject(s);
				if (projSkills.includes(m.entry)) {
					result.borrowedSkills.push(m.entry);
				} else {
					projSkills.push(m.entry);
					newProjManagedSkills.push(m.entry);
					result.addedSkills.push(m.entry);
				}
				// vendor 资产：全局 scaffold 目录 → 项目目录（幂等，不覆盖用户已有）
				// 项目 overlay 的目录已经就在项目里，跳过自复制
				if (m.dir && m.globalDir && path.resolve(m.dir) !== path.resolve(m.globalDir)) {
					copyTreeIfMissing(m.globalDir, m.dir);
				}
			} else {
				if (userSkills.includes(s)) {
					result.borrowedSkills.push(s);
				} else {
					userSkills.push(s);
					newUserManagedSkills.push(s);
					result.addedSkills.push(s);
				}
			}
		}

		// mcpServers 按层落点
		const targetMcps = target.mcpServers ?? {};
		const newUserManagedMcps: string[] = [];
		const newProjManagedMcps: string[] = [];
		for (const [key, val] of Object.entries(targetMcps)) {
			const currentTargetMcps = useProject ? projMcps : userMcps;
			const sink = useProject ? newProjManagedMcps : newUserManagedMcps;
			if (key in currentTargetMcps) {
				result.borrowedMcpServers!.push(key);
			} else {
				currentTargetMcps[key] = val;
				sink.push(key);
				result.addedMcpServers!.push(key);
			}
		}

		// 3) 落盘：备份 → 四文件一起 stage → 一起 commit（任一失败全量回滚）
		for (const f of [paths.settingsFile, paths.projectSettingsFile]) {
			try {
				if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.scenes-bak`);
			} catch { /* 备份失败不阻断提交（回滚仍用内存快照） */ }
		}
		userSettings.packages = userPkgs;
		userSettings.skills = userSkills;
		if (Object.keys(userMcps).length > 0 || userSettings.mcpServers !== undefined) {
			userSettings.mcpServers = userMcps;
		}
		projSettings.packages = projPkgs;
		projSettings.skills = projSkills;
		if (Object.keys(projMcps).length > 0 || projSettings.mcpServers !== undefined) {
			projSettings.mcpServers = projMcps;
		}

		// 保留 state 里本扩展不拥有的字段（migrateNotified、lastScene、suggest 冷却等，
		// 含未来版本/用户自定义字段）：从原始文档合并，而不是从白名单重建。
		const rawUserState = readJson<Record<string, unknown>>(paths.stateFile, {});
		const rawProjState = readJson<Record<string, unknown>>(paths.projectStateFile, {});
		const userStateDoc = {
			...rawUserState,
			active: useProject ? null : active,
			managed: { packages: newUserManagedPkgs, skills: newUserManagedSkills, mcpServers: newUserManagedMcps },
			anchors,
			version: 2,
		};
		const projStateDoc = {
			...rawProjState,
			active: useProject ? active : null,
			managed: { packages: newProjManagedPkgs, skills: newProjManagedSkills, mcpServers: newProjManagedMcps },
			version: 2,
		};
		try {
			const staged: StagedWrite[] = [
				stageJson(paths.settingsFile, userSettings),
				stageJson(paths.projectSettingsFile, projSettings),
				stageJson(paths.stateFile, userStateDoc),
				stageJson(paths.projectStateFile, projStateDoc),
			];
			commitStaged(staged);
		} catch (err) {
			logError("commit", err);
			const message = err instanceof Error ? err.message : String(err);
			throw new Error(t(`commit stage failed: ${message}`, `commit 阶段失败：${message}`));
		}
		return result;
	}

	// v0.6 兼容别名：loadState/saveState = 全局层（既有测试引用面不变）
	const loadState = loadUserState;
	const saveState = saveUserState;

	/** 用量记账：新会话开始（session_file 变化才计数；reload 同文件不重复计） */
	function beginSession(sessionFile: string | null, settingsPackages: PackageEntry[] | undefined): void {
		const active = effectiveActive();
		const usage = loadUsage();
		const file = sessionFile ?? "ephemeral";
		if (usage._current?.file === file) return;
		const now = new Date().toISOString();
		if (active) {
			const s = (usage.perScene[active] ??= { sessions: 0, lastActive: now });
			s.sessions += 1;
			s.lastActive = now;
		}
		// 未纳管观察：在 settings 但不在 target 且不在任何场景定义 → 吸收候选
		const cfg = loadScenes();
		const target = computeTarget(active, cfg);
		const definedAnywhere: PackageEntry[] = [
			...(cfg.common?.packages ?? []),
			...Object.values(cfg.scenes ?? {}).flatMap((d) => d.packages ?? []),
		];
		for (const e of settingsPackages ?? []) {
			if (target.packages.some((t) => sameEntry(t, e))) continue;
			if (definedAnywhere.some((t) => sameEntry(t, e))) continue;
			const key = canonical(e);
			const u = (usage.unmanagedSeen[key] ??= { count: 0, lastSeen: now, scenes: [] });
			u.count += 1;
			u.lastSeen = now;
			if (active && !u.scenes.includes(active)) u.scenes.push(active);
		}
		usage._current = { file, scene: active, seen: [] };
		saveUsage(usage);
	}

	/** 工具调用归因记账：toolName → 包 → 若在当前 target 中则计数并标记本会话 seen */
	function recordToolUse(toolName: string, toolMap: Map<string, string>): boolean {
		const pkg = toolMap.get(toolName);
		if (!pkg) return false;
		const cfg = loadScenes();
		const target = computeTarget(effectiveActive(), cfg);
		const entry = target.packages.find((e) =>
			packageIdentity(e).some((id) => pkg === id || pkg.startsWith(id + "/")),
		);
		if (!entry) return false;
		const key = canonical(entry);
		const usage = loadUsage();
		const r = (usage.perResource[key] ??= {});
		r.toolCalls = (r.toolCalls ?? 0) + 1;
		r.lastUsed = new Date().toISOString();
		if (usage._current && !usage._current.seen.includes(key)) usage._current.seen.push(key);
		saveUsage(usage);
		return true;
	}

	/** 反思记账：skill 子项有用/无用计数，用到则父目录条目标记 seen（重置 streak） */
	function recordReflection(used: string[], unused: string[]): void {
		const cfg = loadScenes();
		const target = computeTarget(effectiveActive(), cfg);
		const usage = loadUsage();
		const now = new Date().toISOString();
		const markParent = (id: string) => {
			const parent = target.skills.find((p) => id === p || id.startsWith(p + path.sep));
			if (parent && usage._current && !usage._current.seen.includes(parent)) usage._current.seen.push(parent);
		};
		for (const id of used) {
			const r = (usage.perResource[id] ??= {});
			r.reflections ??= { useful: 0, unused: 0 };
			r.reflections.useful += 1;
			r.lastUsed = now;
			markParent(id);
		}
		for (const id of unused) {
			const r = (usage.perResource[id] ??= {});
			r.reflections ??= { useful: 0, unused: 0 };
			r.reflections.unused += 1;
		}
		saveUsage(usage);
	}

	/** 会话结束：结算 absentStreak（reload 不结算，会话仍在继续） */
	function endSession(reason: string): void {
		if (reason === "reload") return;
		const cfg = loadScenes();
		const target = computeTarget(effectiveActive(), cfg);
		const usage = loadUsage();
		const seen = usage._current?.seen ?? [];
		const keys = [...target.packages.map((e) => canonical(e)), ...target.skills];
		for (const key of keys) {
			const r = (usage.perResource[key] ??= {});
			if (seen.includes(key)) {
				r.absentStreak = 0;
				r.sessionsSeen = (r.sessionsSeen ?? 0) + 1;
			} else {
				r.absentStreak = (r.absentStreak ?? 0) + 1;
			}
		}
		usage._current = undefined;
		saveUsage(usage);
	}

	/** 检测配置中「同一包多种写法」的冲突（如 common 写 @1.0.3、场景写裸名）。
	 *  只比较会同时生效的组合（common 自身、common ∪ 单个场景），避免把不同场景的
	 *  白名单差异误报为冲突；git 同名不同 owner 也不会被误报。 */
	function findSpecCollisions(cfg: ScenesFile): Array<{ id: string; entries: Array<{ where: string; spec: string }> }> {
		const out: Array<{ id: string; entries: Array<{ where: string; spec: string }> }> = [];
		const seen = new Set<string>();
		const common = (cfg.common?.packages ?? []).map((e) => ({ where: "common", e }));
		const check = (entries: Array<{ where: string; e: PackageEntry }>): void => {
			const groups: Array<{ rep: PackageEntry; entries: Array<{ where: string; spec: string }>; specs: Set<string> }> = [];
			for (const { where, e } of entries) {
				let g = groups.find((x) => sameResource(x.rep, e));
				if (!g) {
					g = { rep: e, entries: [], specs: new Set() };
					groups.push(g);
				}
				g.entries.push({ where, spec: specOf(e) });
				g.specs.add(canonical(e));
			}
			for (const g of groups) {
				if (g.specs.size <= 1) continue;
				const id = packageNameOf(g.rep) ?? specOf(g.rep);
				const key = `${id}|${g.entries.map((e) => `${e.where}=${e.spec}`).join(",")}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push({ id, entries: g.entries });
			}
		};
		check(common);
		for (const [name, def] of Object.entries(cfg.scenes ?? {})) {
			check([...common, ...(def.packages ?? []).map((e) => ({ where: name, e }))]);
		}
		return out;
	}

	/**
	 * 身份级缺失判定：磁盘已装，或 settings 已手配同包另一种写法（切换时按 borrowed 借用）。
	 * 必须在 pi install 之前做：否则 pi install 会向 settings 追加第二种写法，
	 * 同一扩展被加载两份 → pi 启动时工具重名冲突退出。
	 */
	function findMissingPackages(target: PackageEntry[], settingsPackages: PackageEntry[]): PackageEntry[] {
		return target.filter((e) => !isPackageInstalled(e) && !settingsPackages.some((x) => sameResource(x, e)));
	}

	/**
	 * 检测 settings.json 里同一包多种写法并存（如本地路径 + npm 写法）。
	 * 该状态会让 pi 启动时加载同一扩展两份、工具重名冲突退出，切换前必须拦截。
	 */
	function findSettingsDuplicates(pkgs: PackageEntry[]): Array<{ id: string; entries: string[] }> {
		const out: Array<{ id: string; entries: string[] }> = [];
		for (let i = 0; i < pkgs.length; i++) {
			for (let j = i + 1; j < pkgs.length; j++) {
				if (!sameResource(pkgs[i], pkgs[j])) continue;
				const id = packageNameOf(pkgs[i]) ?? specOf(pkgs[i]);
				let found = out.find((x) => x.id === id);
				if (!found) {
					found = { id, entries: [] };
					out.push(found);
				}
				for (const s of [specOf(pkgs[i]), specOf(pkgs[j])]) if (!found.entries.includes(s)) found.entries.push(s);
			}
		}
		return out;
	}

	/** 静态扫描安装目录，建 tool/command → 包名归因表 */
	function buildToolMap(): { tools: Map<string, string>; commands: Map<string, string> } {
		const tools = new Map<string, string>();
		const commands = new Map<string, string>();
		const roots: Array<{ dir: string; name: string }> = [];
		const nm = path.join(paths.npmDir, "node_modules");
		if (fs.existsSync(nm)) {
			for (const e of fs.readdirSync(nm, { withFileTypes: true })) {
				if (e.isDirectory() && e.name.startsWith("@")) {
					for (const c of fs.readdirSync(path.join(nm, e.name), { withFileTypes: true })) {
						if (c.isDirectory()) roots.push({ dir: path.join(nm, e.name, c.name), name: `${e.name}/${c.name}` });
					}
				} else if (e.isDirectory()) {
					roots.push({ dir: path.join(nm, e.name), name: e.name });
				}
			}
		}
		const walkGit = (dir: string, depth: number): void => {
			if (depth > 4) return;
			let ents: fs.Dirent[];
			try {
				ents = fs.readdirSync(dir, { withFileTypes: true });
			} catch {
				return;
			}
			if (ents.some((e) => e.isFile() && e.name === "package.json")) {
				const rel = path.relative(paths.gitRoot, dir).split(path.sep).join("/");
				roots.push({ dir, name: rel });
				return;
			}
			for (const e of ents) if (e.isDirectory() && !e.name.startsWith(".")) walkGit(path.join(dir, e.name), depth + 1);
		};
		if (fs.existsSync(paths.gitRoot)) walkGit(paths.gitRoot, 0);

		for (const root of roots) {
			const files: string[] = [];
			collectJsFiles(root.dir, files, { n: 60 });
			for (const f of files) {
				let src: string;
				try {
					src = fs.readFileSync(f, "utf8");
				} catch {
					continue;
				}
			for (const m of src.matchAll(/registerTool\s*\(\s*\{[\s\S]{0,600}?name\s*:\s*["'`]([^"'`]+)["'`]/g)) {
					if (!tools.has(m[1])) tools.set(m[1], root.name);
			}
			for (const m of src.matchAll(/registerCommand\s*\(\s*["'`]([^"'`]+)["'`]/g)) {
					if (!commands.has(m[1])) commands.set(m[1], root.name);
			}
			}
		}
		return { tools, commands };
	}

	// ── v0.10：vendored 资产指纹与安全更新 ──────────────────
	// 问题：scaffold 只补缺失不更新（copyTreeIfMissing 语义），包升级改了预置资产后
	// 用户落盘永远是旧版，且无感知。方案：manifest 记录「上次同步时的内容 hash」作
	// 为预设基线——用户未改过（落盘==基线）→ 跟随包新版；用户改过 → 保留用户版。
	// 所有权语义：预设层（vendored）≠ 资产层（包）≠ 激活层（settings），移交但不断更。

	function hashFileContent(file: string): string {
		return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
	}

	/** 目录指纹：递归收集 [相对路径, 文件hash] 排序后整体 hash（文件集变更即变） */
	function hashDirContent(dir: string): string {
		const parts: string[] = [];
		const walk = (d: string, rel: string) => {
			for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
				const full = path.join(d, e.name);
				if (e.isDirectory()) walk(full, `${rel}${e.name}/`);
				else parts.push(`${rel}${e.name}:${hashFileContent(full)}`);
			}
		};
		walk(dir, "");
		return createHash("sha256").update(parts.join("\n")).digest("hex");
	}

	type AssetsManifest = { files: Record<string, string> };

	function loadAssetsManifest(): AssetsManifest {
		// readJson 返回的就是 { files: {...} } 整体，不能再包一层
		return readJson<AssetsManifest>(paths.assetsManifest, { files: {} });
	}

	function saveAssetsManifest(m: AssetsManifest): void {
		writeJson(paths.assetsManifest, m);
	}

	/** 包内 vendored 资产全集：键=相对 scenesRoot 路径，值={pkgPath(绝对), isDir, hash} */
	function enumeratePkgAssets(
		assetsRoots: { skills: string; prompts: string },
		onlyScenes?: Set<string>,
	): Map<string, { pkgPath: string; isDir: boolean; hash: string }> {
		const out = new Map<string, { pkgPath: string; isDir: boolean; hash: string }>();
		const skillsRoot = assetsRoots.skills;
		if (fs.existsSync(skillsRoot)) {
			for (const scene of fs.readdirSync(skillsRoot)) {
				if (onlyScenes && !onlyScenes.has(scene)) continue;
				const sceneDir = path.join(skillsRoot, scene);
				if (!fs.statSync(sceneDir).isDirectory()) continue;
				for (const skill of fs.readdirSync(sceneDir)) {
					const pkgPath = path.join(sceneDir, skill);
					if (!fs.statSync(pkgPath).isDirectory()) continue;
					if (!fs.existsSync(path.join(pkgPath, "SKILL.md"))) continue; // 与 scaffold 同过滤
					out.set(`${scene}/skills/${skill}`, { pkgPath, isDir: true, hash: hashDirContent(pkgPath) });
				}
			}
		}
		const promptsRoot = assetsRoots.prompts;
		if (fs.existsSync(promptsRoot)) {
			for (const scene of fs.readdirSync(promptsRoot)) {
				if (onlyScenes && !onlyScenes.has(scene)) continue;
				const sceneDir = path.join(promptsRoot, scene);
				if (!fs.statSync(sceneDir).isDirectory()) continue;
				for (const f of fs.readdirSync(sceneDir)) {
					if (!f.endsWith(".md")) continue;
					const pkgPath = path.join(sceneDir, f);
					out.set(`${scene}/prompts/${f}`, { pkgPath, isDir: false, hash: hashFileContent(pkgPath) });
				}
			}
		}
		return out;
	}

	type AssetsSyncReport = {
		added: string[];
		updated: string[];
		conflicts: string[];
		removed: string[];
		baselineRepaired: string[];
	};

	/** 同步包内 vendored 资产到用户落盘（安全更新）：
	 *  added=补缺失；updated=用户未改且包有新版→覆盖；conflicts=用户改过→保留用户版；
	 *  removed=manifest 有记录但包内已删→仅提示不删；baselineRepaired=无基线且与包一致→补录。
	 *  assetsRoots 可注入（测试用），缺省从本扩展包根推导。 */
	function syncVendoredAssets(
		assetsRoots?: { skills: string; prompts: string },
		onlyScenes?: Set<string>,
	): AssetsSyncReport {
		const report: AssetsSyncReport = { added: [], updated: [], conflicts: [], removed: [], baselineRepaired: [] };
		let pkgRoot: string;
		try {
			pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
		} catch {
			return report;
		}
		const roots = assetsRoots ?? { skills: path.join(pkgRoot, "assets", "scene-skills"), prompts: path.join(pkgRoot, "assets", "scene-prompts") };
		const pkgAssets = enumeratePkgAssets(roots, onlyScenes);
		const manifest = loadAssetsManifest();
		for (const [key, info] of pkgAssets) {
			const dst = path.join(paths.scenesRoot, key);
			if (!fs.existsSync(dst)) {
				fs.cpSync(info.pkgPath, dst, { recursive: true });
				manifest.files[key] = info.hash;
				report.added.push(key);
				continue;
			}
			const userHash = info.isDir ? hashDirContent(dst) : hashFileContent(dst);
			const baseHash = manifest.files[key];
			if (baseHash === undefined) {
				// 无基线（manifest 机制引入前的落盘）：与包一致→补录基线；不一致→保守冲突
				if (userHash === info.hash) {
					manifest.files[key] = info.hash;
					report.baselineRepaired.push(key);
				} else {
					report.conflicts.push(key);
				}
			} else if (userHash === baseHash) {
				// 用户未改：跟随包新版
				if (userHash !== info.hash) {
					fs.rmSync(dst, { recursive: true });
					fs.cpSync(info.pkgPath, dst, { recursive: true });
					manifest.files[key] = info.hash;
					report.updated.push(key);
				}
			} else {
				// 用户改过：保留用户版（不动 manifest 基线）
				report.conflicts.push(key);
			}
		}
		// 包内已删的预设：仅报告（不自动删用户文件）
		for (const key of Object.keys(manifest.files)) {
			if (!pkgAssets.has(key)) report.removed.push(key);
		}
		saveAssetsManifest(manifest);
		return report;
	}

	/**
	 * 生成模板 scenes.json + 场景 skill 目录骨架 + 预置精选技能。
	 * 预设均为真实存在的包（npm/git，2026-09 核验）；git 技能包用 object form
	 * 按场景裁剪 skills 子集（anthropics/skills 16M 全量）。曾用 openclaw/agent-skills
	 * （v0.8.1 移除：定位为 OpenClaw 项目专用工作流库而非通用编码技能；autoreview/handoff
	 * 的职责已由 pi-simplify / pi-subagents 覆盖）。
	 * v0.15：编码拆为双场景 code-matt-pocock（Matt 工程流）/ code-poteto（pstack 严谨流），
	 * 白名单按技能依赖成组裁剪（poteto-mode 需全部 principle-*）。
	 * 预置技能 vendored 自高质量开源技能（MIT，见各自 SKILL.md 尾部归属声明）。
	 */
	function presetTemplate(): ScenesFile {
		return {
			$schema: "./scenes.schema.json",
			common: {
				description: t("Common layer: infrastructure that is always loaded", "通用层：任何场景都恒加载的基础设施"),
				packages: [
					"npm:pi-scenes", // 场景切换器自身（常驻才能随时切）
					"npm:pi-carryover", // 跨会话工作承接（上次干到哪、下次接着干）
				],
				skills: ["~/.pi/agent/scenes/common/skills"],
				prompts: ["~/.pi/agent/scenes/common/prompts"],
			},
			scenes: {
				"code-matt-pocock": {
					description: t(
						"Coding: live code feedback (pi-lens), subagent delegation + Matt Pocock's workflow (grill→spec→tickets→implement→review→pr)",
						"写代码：实时代码反馈（pi-lens）、子代理委派 + Matt Pocock 工程流（grill→spec→tickets→implement→review→pr）",
					),
					icon: "🍖", // grill（烤架/拷问）→ 烤肉，呼应 Matt 招牌 grill 工程流
					packages: [
						"npm:pi-lens", // LSP/linter/格式化实时代码反馈
						"npm:pi-subagents", // 单代理委派 + 脚本化多代理工作流（与 implement-spec 并行派工协同）
						{
							source: "git:github.com/mattpocock/skills", // Matt Pocock 工程技能集（MIT），glob 白名单随上游自动跟进
							skills: ["skills/engineering/**", "skills/productivity/grilling/**"],
						},
					],
					skills: ["~/.pi/agent/scenes/code-matt-pocock/skills"],
					prompts: ["~/.pi/agent/scenes/code-matt-pocock/prompts"], // scaffold 预置 pre-commit 提交前自检
				},
				"code-poteto": PRESET_CODE_POTETO,
				office: {
					description: t("Office: document parsing & generation, internal comms", "办公：文档解析与生成、内部沟通"),
					icon: "📄",
					packages: [
						"npm:pi-docparser", // PDF/Office 文档解析抽取
						{
							source: "git:github.com/anthropics/skills", // 官方办公四件套 + 内部沟通文档模板
							skills: ["skills/docx", "skills/pptx", "skills/xlsx", "skills/pdf", "skills/internal-comms"],
						},
					],
					skills: ["~/.pi/agent/scenes/office/skills"],
					prompts: ["~/.pi/agent/scenes/office/prompts"], // scaffold 预置 doc-from-notes 笔记成文
				},
				pm: {
					description: t("Product: competitive research, goal planning, requirement tracking", "产品经理：竞品调研、目标规划与需求跟踪"),
					icon: "🎯",
					packages: [
						"npm:pi-web-access", // 网页搜索/抓取/PDF/YouTube（竞品与市场调研）
						"npm:pi-goal-x", // /goal 目标规划 + 独立完成度审计（roadmap/需求跟踪）
						"npm:@juicesharp/rpiv-todo", // 需求/任务清单实时 overlay（抗 /reload 与压缩）
						"npm:@juicesharp/rpiv-ask-user-question", // 结构化提问：类型化选项代替自由猜测（需求澄清）
					],
					skills: ["~/.pi/agent/scenes/pm/skills"],
					prompts: ["~/.pi/agent/scenes/pm/prompts"], // scaffold 预置 prd-skeleton 需求骨架
				},
				research: {
					description: t("Research: multi-source search, parallel deep dives, academic literature", "咨询调研：多源检索、并行多角度深挖、学术文献"),
					icon: "🔍",
					packages: [
						"npm:pi-web-access", // 搜索/URL 抓取/PDF/视频理解（调研核心）
						"npm:pi-subagents", // 多角度并行调研（每个子代理一源）
					],
					skills: ["~/.pi/agent/scenes/research/skills"], // scaffold 预置 arxiv-research / openalex-paper-search
					prompts: ["~/.pi/agent/scenes/research/prompts"], // scaffold 预置 deep-dive 深度调研
				},
				writing: {
					description: t("Writing: research, fact-checking, style polish", "写作：素材检索、事实核查、文体打磨"),
					icon: "📝",
					packages: [
						"npm:pi-web-access", // 素材检索与事实核查（引用溯源）
						{
							source: "git:github.com/anthropics/skills", // 官方文档共创工作流（三阶段：上下文采集→迭代精炼→读者验证）
							skills: ["skills/doc-coauthoring"],
						},
					],
					skills: ["~/.pi/agent/scenes/writing/skills"], // scaffold 预置 humanizer
					prompts: ["~/.pi/agent/scenes/writing/prompts"], // scaffold 预置 fact-check 事实核查
				},
				data: {
					description: t("Data: table extraction, MCP to databases/BI", "数据分析：表格抽取、MCP 接数据库/BI"),
					icon: "📊",
					packages: [
						"npm:pi-docparser", // Excel/CSV/PDF 表格结构化抽取
						"npm:pi-mcp-adapter", // 接任意 MCP server（数据库/BI/内部数据服务）
					],
					skills: ["~/.pi/agent/scenes/data/skills"],
					prompts: ["~/.pi/agent/scenes/data/prompts"], // scaffold 预置 data-audit 数据审计
				},
				learning: {
					description: t("Learning: internalization, Feynman checks, flashcard review", "学习：知识内化、费曼检验、闪卡复习"),
					icon: "📚",
					packages: [
						"npm:pi-web-access", // 查教程/文档/视频理解（学习材料获取）
						"npm:pi-subagents", // 并行学习：子代理各读一种资料再汇总多视角笔记
					],
					skills: ["~/.pi/agent/scenes/learning/skills"],
					prompts: ["~/.pi/agent/scenes/learning/prompts"], // scaffold 预置 feynman / socratic / flashcards
				},
				productivity: {
					description: t(
						"Productivity: task management and important context capture (based on the Anthropic spec)",
						"个人生产力：任务管理、日历与重要上下文沉淀（基于 Anthropic 规范）",
					),
					icon: "⚡",
					packages: [
						"npm:pi-carryover", // 跨会话工作承接与上下文保持
					],
					skills: ["~/.pi/agent/scenes/productivity/skills"],
					prompts: ["~/.pi/agent/scenes/productivity/prompts"],
				},
			},
		};
	}

	function projectifyTemplate(t: ScenesFile): ScenesFile {
		const map = (p: string) => p.replace(/^~\/\.pi\/agent\/scenes\//, "./scenes/");
		const fix = (d: SceneDef): SceneDef => ({
			...d,
			skills: d.skills?.map(map),
			prompts: d.prompts?.map(map),
		});
		const scenes: Record<string, SceneDef> = {};
		for (const [name, def] of Object.entries(t.scenes ?? {})) scenes[name] = fix(def);
		return { ...t, common: t.common ? fix(t.common) : undefined, scenes };
	}

	function schemaSource(): string | null {
		try {
			const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
			const src = path.join(pkgRoot, "assets", "scenes.schema.json");
			return fs.existsSync(src) ? src : null;
		} catch {
			return null;
		}
	}

	function copySchema(project: boolean): string | null {
		const src = schemaSource();
		if (!src) return null;
		const dst = project ? paths.projectSchemaFile : paths.schemaFile;
		if (fs.existsSync(dst)) return null;
		fs.mkdirSync(path.dirname(dst), { recursive: true });
		fs.copyFileSync(src, dst);
		return dst;
	}

	/**
	 * v0.17 scaffold：
	 * - 默认全量预置；minimal 只建 common + office
	 * - project 写 <cwd>/.pi/scenes.json，路径改为 ./scenes/...
	 * - 复制 scenes.schema.json，并在文件里写 $schema
	 */
	function scaffold(options?: { minimal?: boolean; project?: boolean }): string[] {
		const created: string[] = [];
		const project = options?.project === true;
		const targetFile = project ? paths.projectScenesFile : paths.scenesFile;
		const sceneRoot = project ? paths.projectScenesRoot : paths.scenesRoot;
		let template = presetTemplate();
		if (options?.minimal) template = { ...template, scenes: { office: template.scenes!.office } };
		if (project) template = projectifyTemplate(template);

		if (!fs.existsSync(targetFile)) {
			writeJson(targetFile, template);
			created.push(targetFile);
		}
		for (const s of ["common", ...Object.keys(template.scenes ?? {})]) {
			for (const kind of ["skills", "prompts"] as const) {
				const dir = path.join(sceneRoot, s, kind);
				if (!fs.existsSync(dir)) {
					fs.mkdirSync(dir, { recursive: true });
					created.push(dir);
				}
			}
		}
		const schema = copySchema(project);
		if (schema) created.push(schema);

		const onlyScenes = new Set(Object.keys(template.scenes ?? {}));
		if (project) {
			// 项目层自包含：先把全局 vendored 资产同步好，再复制到项目
			try {
				syncVendoredAssets(undefined, onlyScenes);
			} catch { /* 无 assets 时跳过 */ }
			for (const s of Object.keys(template.scenes ?? {})) {
				for (const kind of ["skills", "prompts"] as const) {
					copyTreeIfMissing(path.join(paths.scenesRoot, s, kind), path.join(paths.projectScenesRoot, s, kind));
				}
			}
		} else {
			// v0.10：vendored 预置（技能+模板）统一走安全同步：补缺失 + 记指纹基线 +
			// 未修改的跟随包新版（用户改过的保留）。所有权语义见 syncVendoredAssets 注释。
			try {
				const report = syncVendoredAssets(undefined, onlyScenes);
				for (const key of report.added) created.push(path.join(paths.scenesRoot, key));
			} catch {
				// 资产同步失败不阻断 scaffold（如测试环境无 assets）
			}
		}
		return created;
	}

	/** 预置模板里存在、但用户配置里缺失的场景名 */
	function missingPresets(cfg: ScenesFile): string[] {
		return Object.keys(presetTemplate().scenes ?? {}).filter((n) => !cfg.scenes?.[n]);
	}

	/** 只补缺失预置，绝不覆盖已有场景定义 */
	function mergePresets(cfg: ScenesFile, names: string[]): { cfg: ScenesFile; added: string[] } {
		const template = presetTemplate();
		const next: ScenesFile = structuredClone(cfg);
		next.scenes ??= {};
		const added: string[] = [];
		for (const n of names) {
			const def = template.scenes?.[n];
			if (!def || next.scenes[n]) continue;
			next.scenes[n] = def;
			added.push(n);
		}
		return { cfg: next, added };
	}

	/** 零暴露锚点 / 项目 delta 形态（autoload:false）——跨层同包是设计内组合，不算冲突 */
	function isDeltaLike(e: PackageEntry): boolean {
		return typeof e === "object" && e !== null && (e as Record<string, unknown>).autoload === false;
	}

	/** 递归收集未设置的 ${ENV} 占位（doctor 用） */
	function collectUnresolvedEnv(value: unknown, prefix: string[], out: Array<{ path: string; name: string }>): void {
		if (typeof value === "string") {
			for (const m of value.matchAll(ENV_PATTERN)) {
				if (process.env[m[1]] === undefined) out.push({ path: prefix.join("."), name: m[1] });
			}
			return;
		}
		if (Array.isArray(value)) {
			value.forEach((v, i) => collectUnresolvedEnv(v, [...prefix, String(i)], out));
			return;
		}
		if (value && typeof value === "object") {
			for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
				collectUnresolvedEnv(v, [...prefix, k], out);
			}
		}
	}

	/** 递归收集 MCP 配置里的明文敏感字段路径 */
	function walkMcpSecrets(value: unknown, prefix: string[], out: string[]): void {
		if (value === null || typeof value !== "object") return;
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			const here = [...prefix, k];
			if (
				typeof v === "string" &&
				v.length > 0 &&
				!v.startsWith("${") &&
				/(token|secret|password|passwd|api[_-]?key|authorization|credential)/i.test(k)
			) {
				out.push(here.join("."));
			} else if (v && typeof v === "object") {
				walkMcpSecrets(v, here, out);
			}
		}
	}

	/**
	 * v0.16 配置与状态体检（纯函数，命令层只负责渲染）。
	 * 覆盖：激活场景失效、同层/跨层双写法、配置内同包异写法、缺失包、
	 * 继承链无效、skill/prompt 路径缺失、managed 孤儿、MCP 明文密钥。
	 */
	function diagnose(cfg: ScenesFile): DiagnosisFinding[] {
		const out: DiagnosisFinding[] = [];
		const userSettings = readJson<Record<string, unknown>>(paths.settingsFile, {});
		const projSettings = readJson<Record<string, unknown>>(paths.projectSettingsFile, {});
		const userPkgs = Array.isArray(userSettings.packages) ? (userSettings.packages as PackageEntry[]) : [];
		const projPkgs = Array.isArray(projSettings.packages) ? (projSettings.packages as PackageEntry[]) : [];
		const userSkills = Array.isArray(userSettings.skills) ? (userSettings.skills as string[]) : [];
		const projSkills = Array.isArray(projSettings.skills) ? (projSettings.skills as string[]) : [];
		const active = effectiveActive();

		if (active && !cfg.scenes?.[active]) {
			out.push({
				code: "active-scene-missing",
				severity: "error",
				message: t(`Active scene "${active}" is not in scenes.json`, `当前激活场景「${active}」不在 scenes.json 中`),
				fix: t("Run /scene off, or restore the scene definition", "/scene off，或恢复该场景定义"),
			});
		}

		for (const [layer, pkgs] of [["全局", userPkgs], ["项目", projPkgs]] as const) {
			for (const d of findSettingsDuplicates(pkgs)) {
				out.push({
					code: "duplicate-same-layer",
					severity: "error",
					message: t(
						`[${layer}] same package with multiple spellings: ${d.id} → ${d.entries.join(" | ")}`,
						`[${layer}] 同一包存在多种写法：${d.id} → ${d.entries.join(" | ")}`,
					),
					fix: t(
						"Remove one spelling (duplicates make pi exit on tool-name conflicts)",
						"删除其中一种写法（双写法会导致 pi 启动工具冲突）",
					),
				});
			}
		}

		for (const u of userPkgs) {
			for (const p of projPkgs) {
				if (!sameResource(u, p)) continue;
				if (isDeltaLike(u) && isDeltaLike(p)) continue;
				out.push({
					code: "duplicate-cross-layer",
					severity: "error",
					message: t(
						`Same package active in both layers: ${specOf(u)} | ${specOf(p)}`,
						`同一包同时以功能性条目出现在两层：${specOf(u)} | ${specOf(p)}`,
					),
					fix: t(
						"Keep one layer; make the other an autoload:false delta, or remove it",
						"保留一层；另一层改为 autoload:false 的 delta，或删除",
					),
				});
			}
		}

		for (const c of findSpecCollisions(cfg)) {
			out.push({
				code: "spec-collision",
				severity: "warning",
				message: t(
					`scenes.json same package, multiple spellings: ${c.id} → ${c.entries.map((e) => `${e.where}=${e.spec}`).join(" | ")}`,
					`scenes.json 同一包多种写法：${c.id} → ${c.entries.map((e) => `${e.where}=${e.spec}`).join(" | ")}`,
				),
				fix: t("Unify to one spelling", "统一为一种写法"),
			});
		}

		// 激活场景可能已删除或继承环：此时按仅通用层体检，错误由上面的 finding 报告
		let target: ReturnType<typeof computeTarget>;
		try {
			target = computeTarget(active && cfg.scenes?.[active] ? active : null, cfg);
		} catch {
			target = computeTarget(null, cfg);
		}
		for (const m of findMissingPackages(target.packages, [...projPkgs, ...userPkgs])) {
			const md = describePackage(m);
			const isProjectLocal = md?.kind === "local" && (md.identity === paths.projectDir || md.identity.startsWith(paths.projectDir + path.sep));
			out.push(
				isProjectLocal
					? {
							code: "project-package-missing",
							severity: "warning",
							message: t(
								`Project-installed package missing (experimental): ${specOf(m)}`,
								`项目本地安装的包缺失（实验特性）：${specOf(m)}`,
							),
							fix: t("Switch away and back to reinstall into .pi/node_modules", "切走再切回即可重装到 .pi/node_modules"),
						}
					: {
							code: "missing-package",
							severity: "warning",
							message: t(`Scene package not installed: ${specOf(m)}`, `当前场景的包尚未安装：${specOf(m)}`),
							fix: `pi install ${specOf(m)}`,
						},
			);
		}

		for (const d of lockDrift(cfg)) {
			out.push({
				code: "lock-drift",
				severity: "warning",
				message: t(
					`Lock drift: ${d.spec} (locked ${d.expected}, now ${d.actual})`,
					`锁文件漂移：${d.spec}（锁 ${d.expected}，现 ${d.actual}）`,
				),
				fix: t("Run /scene lock to refresh, or inspect the upstream change", "/scene lock 更新锁文件，或检查上游变更"),
			});
		}

		for (const name of Object.keys(cfg.scenes ?? {})) {
			try {
				resolveScene(name, cfg);
			} catch (err: any) {
				out.push({
					code: "invalid-extends",
					severity: "error",
					message: t(
						`Scene "${name}" has an invalid extends chain: ${err?.message ?? String(err)}`,
						`场景「${name}」继承链无效：${err?.message ?? String(err)}`,
					),
					fix: t("Fix the extends target or remove the cycle", "修正 extends 指向或移除环"),
				});
			}
		}

		const checkPaths = (kind: "skills" | "prompts"): void => {
			const seen = new Set<string>();
			const defs: Array<[string, SceneDef]> = [
				["common", cfg.common ?? {}],
				...Object.entries(cfg.scenes ?? {}),
			];
			for (const [name, def] of defs) {
				for (const raw of def[kind] ?? []) {
					const p = expandHome(raw);
					if (seen.has(p)) continue;
					seen.add(p);
					if (!fs.existsSync(p)) {
						out.push({
							code: `missing-${kind}-path`,
							severity: "warning",
							message: t(
								`Scene "${name}" ${kind} path does not exist: ${raw}`,
								`场景「${name}」的 ${kind} 路径不存在：${raw}`,
							),
							fix: t("Run /scene init to scaffold, or fix the path", "/scene init 生成骨架，或修正路径"),
						});
					}
				}
			}
		};
		checkPaths("skills");
		checkPaths("prompts");

		for (const [layer, st, pkgs, skills] of [
			["全局", loadUserState(), userPkgs, userSkills],
			["项目", loadProjectState(), projPkgs, projSkills],
		] as const) {
			for (const e of st.managed.packages) {
				const present = pkgs.some((x) => sameEntry(x, e));
				const inTarget = target.packages.some((x) => sameEntry(x, e));
				if (!present && !inTarget) {
					out.push({
						code: "orphan-managed",
						severity: "warning",
						message: t(
							`[${layer}] managed entry no longer in settings: ${specOf(e)}`,
							`[${layer}] managed 记录指向已不在 settings 的条目：${specOf(e)}`,
						),
						fix: t("Cleaned up on the next switch; or delete scenes-state.json", "下次切换会自动清理；也可删除 scenes-state.json"),
					});
				}
			}
			for (const s of st.managed.skills) {
				if (!skills.includes(s)) {
					out.push({
						code: "orphan-managed",
						severity: "warning",
						message: t(`[${layer}] managed skill no longer in settings: ${s}`, `[${layer}] managed skill 记录已不在 settings：${s}`),
						fix: t("Cleaned up on the next switch", "下次切换会自动清理"),
					});
				}
			}
		}

		const scanMcp = (label: string, servers: Record<string, unknown> | undefined): void => {
			const hits: string[] = [];
			walkMcpSecrets(servers ?? {}, [], hits);
			for (const h of hits) {
				out.push({
					code: "plaintext-mcp-secret",
					severity: "warning",
					message: t(
						`${label} MCP config has a plaintext secret: ${h}`,
						`${label} MCP 配置含明文敏感字段：${h}`,
					),
					fix: t("Use an ${ENV} placeholder instead", "改用环境变量占位（${ENV_NAME}）"),
				});
			}
		};
		scanMcp(t("common", "通用层"), cfg.common?.mcpServers);
		for (const [name, def] of Object.entries(cfg.scenes ?? {})) scanMcp(t(`scene ${name}`, `场景 ${name}`), def.mcpServers);

		const scanEnv = (label: string, servers: Record<string, unknown> | undefined): void => {
			const missing: Array<{ path: string; name: string }> = [];
			collectUnresolvedEnv(servers ?? {}, [], missing);
			for (const m of missing) {
				out.push({
					code: "unresolved-mcp-env",
					severity: "warning",
					message: t(
						`${label} MCP config references an unset environment variable: ${m.name} (${m.path})`,
						`${label} MCP 配置引用了未设置的环境变量：${m.name}（${m.path}）`,
					),
					fix: t(`export ${m.name}=... then restart, or use a set variable`, `export ${m.name}=... 后重启，或改用已设置的变量`),
				});
			}
		};
		scanEnv(t("common", "通用层"), cfg.common?.mcpServers);
		for (const [name, def] of Object.entries(cfg.scenes ?? {})) scanEnv(t(`scene ${name}`, `场景 ${name}`), def.mcpServers);

		return out;
	}

	/** v0.16 切换预览：当前场景 → 目标场景的增删资源；场景包标记为共享全局安装 */
	function diffTarget(current: string | null, next: string | null, cfg: ScenesFile): SceneDiff {
		// 失效或继承环的当前/目标场景按仅通用层处理，避免命令层因陈旧 state 抛错
		const computeSafe = (n: string | null) => {
			try {
				return computeTarget(n && cfg.scenes?.[n] ? n : null, cfg);
			} catch {
				return computeTarget(null, cfg);
			}
		};
		const cur = computeSafe(current);
		const nxt = computeSafe(next);
		const pkgDelta = (a: PackageEntry[], b: PackageEntry[]): PackageEntry[] =>
			a.filter((x) => !b.some((y) => sameResource(x, y)));
		const added = {
			packages: pkgDelta(nxt.packages, cur.packages),
			skills: nxt.skills.filter((s) => !cur.skills.includes(s)),
			prompts: nxt.prompts.filter((s) => !cur.prompts.includes(s)),
			mcpServers: Object.keys(nxt.mcpServers).filter((k) => !(k in cur.mcpServers)),
		};
		const removed = {
			packages: pkgDelta(cur.packages, nxt.packages),
			skills: cur.skills.filter((s) => !nxt.skills.includes(s)),
			prompts: cur.prompts.filter((s) => !nxt.prompts.includes(s)),
			mcpServers: Object.keys(cur.mcpServers).filter((k) => !(k in nxt.mcpServers)),
		};
		const sharedPackages = nxt.packages.filter(
			(e) => !nxt.commonPackages.some((c) => sameResource(c, e)),
		);
		return { added, removed, sharedPackages };
	}

	/**
	 * v0.15.1 升级自动迁移：老用户升级扩展后 scenes.json（用户文件）不会被 scaffold 覆盖，
	 * 新场景命令（/scene code-matt-pocock、/scene code-poteto）不会自动出现。
	 * 本函数在每次 session_start 时幂等执行：
	 * 1) 旧预设 `coding` → 改名 `code-matt-pocock`（保留用户对该场景的一切自定义字段，
	 *    仅同步 icon 💻→🍖 与 skills/prompts 路径；code-matt-pocock 已存在时不动 coding，避免覆盖）
	 * 2) 缺失的新预设 `code-poteto` → 注入完整定义（与 scaffold 同源常量）
	 * 3) 落盘工件跟随迁移（幂等）：全局/项目场景目录 mv、assets manifest key、
	 *    两层 state（active/lastScene/managed.skills）、两层 settings 里的 scenes/coding/ 路径
	 * 返回变更报告；无变化返回 null（零动作零提示）。写入由入口层负责（备份 + saveScenes）。
	 */
	function migratePresets(): { cfg: ScenesFile; renamed: boolean; added: string[] } | null {
		// v0.19.3（#43）：迁移只服务“已有 scenes.json 的升级用户”——全新安装（文件缺失）必须零动作，
		// 否则会把孤零零的 code-poteto 当成“迁移结果”落盘成伪 scenes.json，顶掉首跑 scaffold。
		if (!fs.existsSync(paths.scenesFile)) return null;
		// 迁移只改全局层：项目 overlay 由用户自己维护
		const cfg = loadRawGlobal();
		const old = cfg.scenes ?? {};
		let renamed = false;
		const added: string[] = [];
		const scenes: Record<string, SceneDef> = {};
		for (const [name, def] of Object.entries(old)) {
			if (name === "coding" && !old["code-matt-pocock"]) {
				const migrated: SceneDef = {
					...def,
					icon: def.icon === "💻" || !def.icon ? "🍖" : def.icon,
					skills: (def.skills ?? []).map((s) => s.replace("scenes/coding/", "scenes/code-matt-pocock/")),
					prompts: (def.prompts ?? []).map((s) => s.replace("scenes/coding/", "scenes/code-matt-pocock/")),
				};
				scenes["code-matt-pocock"] = migrated;
				renamed = true;
				continue;
			}
			scenes[name] = def;
		}
		if (!scenes["code-poteto"]) {
			scenes["code-poteto"] = PRESET_CODE_POTETO;
			added.push("code-poteto");
		}
		if (!renamed && added.length === 0) return null;
		const next: ScenesFile = { ...cfg, scenes };
		migrateSceneArtifacts();
		return { cfg: next, renamed, added };
	}

	/** 落盘工件跟随场景改名（幂等：目标已存在则跳过；全部失败安全）。 */
	function migrateSceneArtifacts(): void {
		const mvSceneDir = (root: string): void => {
			const from = path.join(root, "coding");
			const to = path.join(root, "code-matt-pocock");
			try {
				if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
			} catch { /* 目录迁移失败不阻断（下次启动重试） */ }
		};
		mvSceneDir(paths.scenesRoot);
		mvSceneDir(paths.projectScenesRoot);
		// manifest key：coding/... → code-matt-pocock/...
		try {
			const m = loadAssetsManifest();
			const keys = Object.keys(m.files);
			if (keys.some((k) => k.startsWith("coding/"))) {
				m.files = Object.fromEntries(keys.map((k) => [k.replace(/^coding\//, "code-matt-pocock/"), m.files[k]]));
				saveAssetsManifest(m);
			}
		} catch { /* manifest 迁移失败不阻断 */ }
		// 两层 state：active/lastScene + managed.skills 路径
		const fixState = (load: () => SceneState, save: (s: SceneState) => void): void => {
			try {
				const st = load();
				if (st.active !== "coding" && st.lastScene !== "coding" && !(st.managed?.skills ?? []).some((s) => s.includes("scenes/coding/"))) return;
				if (st.active === "coding") st.active = "code-matt-pocock";
				if (st.lastScene === "coding") st.lastScene = "code-matt-pocock";
				st.managed.skills = (st.managed?.skills ?? []).map((s) => s.replace("scenes/coding/", "scenes/code-matt-pocock/"));
				save(st);
			} catch { /* state 迁移失败不阻断 */ }
		};
		fixState(loadUserState, saveUserState);
		fixState(loadProjectState, saveProjectState);
		// 两层 settings：递归替换字符串值里的 scenes/coding/ 路径（原子写）
		type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
		const fixSettings = (file: string): void => {
			try {
				if (!fs.existsSync(file)) return;
				const data = JSON.parse(fs.readFileSync(file, "utf8")) as JsonValue;
				let touched = false;
				const walk = (v: JsonValue): JsonValue => {
					if (typeof v === "string") {
						if (v.includes("scenes/coding/")) {
							touched = true;
							return v.replace(/scenes\/coding\//g, "scenes/code-matt-pocock/");
						}
						return v;
					}
					if (Array.isArray(v)) return v.map(walk);
					if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
					return v;
				};
				const next = walk(data);
				if (touched) writeJson(file, next);
			} catch { /* settings 迁移失败不阻断 */ }
		};
		fixSettings(paths.settingsFile);
		fixSettings(paths.projectSettingsFile);
	}

	/** 项目 init 提示：仓库 .gitignore 是否缺少 .pi/ */
	function needsGitignoreHint(): boolean {
		const root = path.dirname(paths.projectDir);
		const file = path.join(root, ".gitignore");
		try {
			const lines = fs
				.readFileSync(file, "utf8")
				.split(/\r?\n/)
				.map((l) => l.trim());
			return !lines.includes(".pi/") && !lines.includes(".pi");
		} catch {
			return true;
		}
	}

	/**
	 * 导入 Claude Plugin / Cowork 插件（或包含 plugin.json / skills 目录的插件）为场景
	 */
	function importClaudePlugin(
		sourcePath: string,
		options?: { sceneName?: string; icon?: string; scope?: "project" | "global" },
	): ImportReport {
		const scope = options?.scope ?? "global";
		const absSource = path.resolve(expandHome(sourcePath));
		if (!fs.existsSync(absSource)) {
			throw new Error(`找不到插件源路径：${sourcePath} (${absSource})`);
		}
		const st = fs.statSync(absSource);
		if (!st.isDirectory()) {
			throw new Error(`插件源必须是目录：${sourcePath}`);
		}

		// 1) 寻找 plugin.json
		let pluginMeta: { name?: string; description?: string } = {};
		const manifestPaths = [
			path.join(absSource, ".claude-plugin", "plugin.json"),
			path.join(absSource, "plugin.json"),
		];
		for (const mf of manifestPaths) {
			if (fs.existsSync(mf)) {
				try {
					pluginMeta = JSON.parse(fs.readFileSync(mf, "utf8"));
					break;
				} catch { /* 清单解析失败：尝试下一个候选 */ }
			}
		}

		// 确定场景名：优先用户指定 → 其次 plugin.json 的 name → 目录名
		let name = (options?.sceneName || pluginMeta.name || path.basename(absSource))
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "-");
		if (!name) name = "imported-scene";

		const desc = pluginMeta.description || `从 ${path.basename(absSource)} 导入的 Claude 知识工作流场景`;

		// 2) 确定场景落盘目录（全局 ~/.pi/agent/scenes 或项目 <cwd>/.pi/scenes）
		const destRoot = scope === "project" ? paths.projectScenesRoot : paths.scenesRoot;
		const sceneDir = path.join(destRoot, name);
		const skillsDstDir = path.join(sceneDir, "skills");
		const promptsDstDir = path.join(sceneDir, "prompts");
		fs.mkdirSync(skillsDstDir, { recursive: true });
		fs.mkdirSync(promptsDstDir, { recursive: true });

		// 3) 提取 skills
		const importedSkills: string[] = [];
		const skillsSrcDir = path.join(absSource, "skills");
		if (fs.existsSync(skillsSrcDir) && fs.statSync(skillsSrcDir).isDirectory()) {
			const entries = fs.readdirSync(skillsSrcDir);
			for (const e of entries) {
				const sp = path.join(skillsSrcDir, e);
				if (fs.statSync(sp).isDirectory()) {
					const dp = path.join(skillsDstDir, e);
					fs.cpSync(sp, dp, { recursive: true });
					importedSkills.push(e);
				}
			}
		} else if (fs.existsSync(path.join(absSource, "SKILL.md"))) {
			const dp = path.join(skillsDstDir, name);
			fs.cpSync(absSource, dp, { recursive: true });
			importedSkills.push(name);
		}

		// 4) 提取 commands → 转为 prompts
		const importedPrompts: string[] = [];
		const commandsSrcDir = path.join(absSource, "commands");
		if (fs.existsSync(commandsSrcDir) && fs.statSync(commandsSrcDir).isDirectory()) {
			const entries = fs.readdirSync(commandsSrcDir);
			for (const e of entries) {
				const cp = path.join(commandsSrcDir, e);
				if (fs.statSync(cp).isFile()) {
					const base = path.basename(e, path.extname(e));
					const dp = path.join(promptsDstDir, `${base}.md`);
					fs.copyFileSync(cp, dp);
					importedPrompts.push(base);
				}
			}
		}

		// 5) 提取 .mcp.json
		const importedMcpServers: string[] = [];
		const secretPaths: string[] = [];
		let mcpServers: Record<string, unknown> = {};
		const mcpJsonPath = path.join(absSource, ".mcp.json");
		if (fs.existsSync(mcpJsonPath)) {
			try {
				const mcpCfg = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
				if (mcpCfg && typeof mcpCfg.mcpServers === "object" && mcpCfg.mcpServers !== null) {
					mcpServers = mcpCfg.mcpServers;
					importedMcpServers.push(...Object.keys(mcpServers));
					walkMcpSecrets(mcpServers, [], secretPaths);
				}
			} catch { /* .mcp.json 非法：忽略 */ }
		}

		// 6) 更新 scenes.json（只写目标层，避免把 merged 配置复制到全局）
		const skillsPath = scope === "project" ? `./scenes/${name}/skills` : `~/.pi/agent/scenes/${name}/skills`;
		const promptsPath = scope === "project" ? `./scenes/${name}/prompts` : `~/.pi/agent/scenes/${name}/prompts`;
		const cfg = scope === "project" ? loadRawProject() : loadRawGlobal();
		cfg.scenes = cfg.scenes || {};
		cfg.scenes[name] = {
			description: desc,
			icon: options?.icon || "🧩",
			skills: [skillsPath],
			prompts: [promptsPath],
			...(importedMcpServers.length > 0 ? { mcpServers } : {}),
		};
		if (scope === "project") {
			cfg.$schema ??= "./scenes.schema.json";
			saveProjectScenes(cfg);
		} else {
			saveScenes(cfg);
		}

		return {
			sceneName: name,
			sourcePath: absSource,
			scope,
			skillsCount: importedSkills.length,
			skills: importedSkills,
			promptsCount: importedPrompts.length,
			prompts: importedPrompts,
			mcpServersCount: importedMcpServers.length,
			mcpServers: importedMcpServers,
			secretPaths,
			description: desc,
		};
	}

	// ── v0.17 场景导出 / 导入 ────────────────────────────────

	function sanitizeSceneName(name: string): string {
		const cleaned = (name || "imported-scene")
			.trim()
			.toLowerCase()
			.replace(/[^\p{L}\p{N}_-]+/gu, "-")
			.replace(/^-+|-+$/g, "");
		return cleaned || "imported-scene";
	}

	/** 生效场景（extends 已展开）→ 可移植场景包 */
	function sceneToPackage(name: string, cfg: ScenesFile): ScenePackage {
		// 项目场景的绝对路径还原为 ./scenes/...，保证 json 包可移植
		const def = denormalizeScenePaths(resolveScene(name, cfg), paths.projectDir, paths.projectScenesRoot);
		return {
			schemaVersion: 1,
			name,
			...(def.description ? { description: def.description } : {}),
			...(def.icon ? { icon: def.icon } : {}),
			packages: def.packages ?? [],
			skills: def.skills ?? [],
			prompts: def.prompts ?? [],
			...(def.mcpServers && Object.keys(def.mcpServers).length ? { mcpServers: def.mcpServers } : {}),
			...(def.keywords?.length ? { keywords: def.keywords } : {}),
		};
	}

	/** 目录/文件内容复制进目标目录（同名跳过，返回新增条目数） */
	function copyInto(src: string, dst: string): number {
		fs.mkdirSync(dst, { recursive: true });
		let st: fs.Stats;
		try {
			st = fs.statSync(src);
		} catch {
			return 0;
		}
		if (st.isFile()) {
			const target = path.join(dst, path.basename(src));
			if (fs.existsSync(target)) return 0;
			fs.copyFileSync(src, target);
			return 1;
		}
		let n = 0;
		for (const e of fs.readdirSync(src, { withFileTypes: true })) {
			const s = path.join(src, e.name);
			const d = path.join(dst, e.name);
			if (e.isDirectory()) {
				if (fs.existsSync(d)) continue;
				fs.cpSync(s, d, { recursive: true });
				n++;
			} else if (!fs.existsSync(d)) {
				fs.copyFileSync(s, d);
				n++;
			}
		}
		return n;
	}

	function copyMarkdownInto(src: string, dst: string): number {
		fs.mkdirSync(dst, { recursive: true });
		let st: fs.Stats;
		try {
			st = fs.statSync(src);
		} catch {
			return 0;
		}
		if (st.isFile()) {
			if (!src.endsWith(".md")) return 0;
			const target = path.join(dst, path.basename(src));
			if (fs.existsSync(target)) return 0;
			fs.copyFileSync(src, target);
			return 1;
		}
		let n = 0;
		for (const e of fs.readdirSync(src, { withFileTypes: true })) {
			if (e.isFile() && e.name.endsWith(".md")) {
				const d = path.join(dst, e.name);
				if (!fs.existsSync(d)) {
					fs.copyFileSync(path.join(src, e.name), d);
					n++;
				}
			}
		}
		return n;
	}

	/**
	 * v0.17 导出场景：
	 * - json：单文件场景包
	 * - dir：自包含目录（scene.json + skills/ + prompts/）
	 * - claude：Claude Plugin 布局（.claude-plugin/plugin.json + skills/ + commands/ + .mcp.json）
	 */
	function exportScene(
		name: string,
		format: "json" | "dir" | "claude" = "json",
		outPath?: string,
		cfg?: ScenesFile,
	): SceneExportReport {
		const conf = cfg ?? loadScenes();
		if (!conf.scenes?.[name]) throw new Error(`场景不存在：${name}`);
		const pkg = sceneToPackage(name, conf);
		const warnings: string[] = [];
		const cwd = process.cwd();

		if (format === "json") {
			for (const p of [...(pkg.skills ?? []), ...(pkg.prompts ?? [])]) {
				if (path.isAbsolute(p) || p.startsWith("~/")) warnings.push(`绝对/~ 路径不可移植：${p}`);
			}
			const out = outPath ?? path.join(cwd, `${name}.scene.json`);
			writeJson(out, pkg);
			return { name, format, outPath: out, files: 1, warnings };
		}

		const out = outPath ?? path.join(cwd, format === "claude" ? `${name}.claude` : `${name}.scene`);
		fs.rmSync(out, { recursive: true, force: true });
		fs.mkdirSync(out, { recursive: true });

		if (format === "dir") {
			let skills = 0;
			let prompts = 0;
			for (const s of pkg.skills ?? []) {
				const abs = expandHome(s);
				if (!fs.existsSync(abs)) {
					warnings.push(`skill 路径不存在，已跳过：${s}`);
					continue;
				}
				skills += copyInto(abs, path.join(out, "skills"));
			}
			for (const p of pkg.prompts ?? []) {
				const abs = expandHome(p);
				if (!fs.existsSync(abs)) {
					warnings.push(`prompt 路径不存在，已跳过：${p}`);
					continue;
				}
				prompts += copyMarkdownInto(abs, path.join(out, "prompts"));
			}
			pkg.skills = skills > 0 ? ["./skills"] : [];
			pkg.prompts = prompts > 0 ? ["./prompts"] : [];
			writeJson(path.join(out, "scene.json"), pkg);
			return { name, format, outPath: out, files: skills + prompts + 1, warnings };
		}

		// claude
		fs.mkdirSync(path.join(out, ".claude-plugin"), { recursive: true });
		let skills = 0;
		let commands = 0;
		for (const s of pkg.skills ?? []) {
			const abs = expandHome(s);
			if (!fs.existsSync(abs)) {
				warnings.push(`skill 路径不存在，已跳过：${s}`);
				continue;
			}
			skills += copyInto(abs, path.join(out, "skills"));
		}
		for (const p of pkg.prompts ?? []) {
			const abs = expandHome(p);
			if (!fs.existsSync(abs)) {
				warnings.push(`prompt 路径不存在，已跳过：${p}`);
				continue;
			}
			commands += copyMarkdownInto(abs, path.join(out, "commands"));
		}
		writeJson(path.join(out, ".claude-plugin", "plugin.json"), {
			name,
			description: pkg.description ?? name,
			version: "1.0.0",
			author: { name: "pi-scenes" },
		});
		if (pkg.mcpServers && Object.keys(pkg.mcpServers).length > 0) {
			writeJson(path.join(out, ".mcp.json"), { mcpServers: pkg.mcpServers });
		}
		return { name, format, outPath: out, files: skills + commands + 1, warnings };
	}

	function parseScenePackage(input: string | unknown): ScenePackage {
		let v: any;
		try {
			v = typeof input === "string" ? JSON.parse(input) : input;
		} catch {
			throw new Error("场景包不是合法 JSON");
		}
		if (!v || typeof v !== "object" || typeof v.name !== "string") throw new Error("场景包缺少 name");
		if (v.schemaVersion !== 1) throw new Error(`不支持的场景包版本：${v.schemaVersion}`);
		return v as ScenePackage;
	}

	/** 把场景包安装进目标层（project 默认；global 可选） */
	function installScenePackage(
		pkg: ScenePackage,
		sourceDir: string | undefined,
		sourceLabel: string,
		options?: { scope?: "project" | "global"; name?: string; icon?: string },
	): SceneImportReport {
		const scope = options?.scope ?? "project";
		const name = sanitizeSceneName(options?.name ?? pkg.name);
		const destRoot = scope === "project" ? paths.projectScenesRoot : paths.scenesRoot;
		const dest = path.join(destRoot, name);
		const warnings: string[] = [];
		fs.mkdirSync(dest, { recursive: true });

		let copiedSkills = 0;
		let copiedPrompts = 0;
		if (sourceDir) {
			const srcSkills = path.join(sourceDir, "skills");
			if (fs.existsSync(srcSkills)) {
				fs.cpSync(srcSkills, path.join(dest, "skills"), { recursive: true });
				copiedSkills = 1;
			}
			const srcPrompts = path.join(sourceDir, "prompts");
			if (fs.existsSync(srcPrompts)) {
				fs.cpSync(srcPrompts, path.join(dest, "prompts"), { recursive: true });
				copiedPrompts = 1;
			}
		}

		const skillsPath = scope === "project" ? `./scenes/${name}/skills` : `~/.pi/agent/scenes/${name}/skills`;
		const promptsPath = scope === "project" ? `./scenes/${name}/prompts` : `~/.pi/agent/scenes/${name}/prompts`;
		const rewrite = (p: string): string => {
			if (!sourceDir) return p;
			const abs = path.resolve(expandHome(p));
			if (abs === sourceDir || abs.startsWith(sourceDir + path.sep)) {
				const rel = path.relative(sourceDir, abs).split(path.sep).join("/");
				return scope === "project" ? `./${rel}` : path.join(dest, rel);
			}
			return p;
		};

		const secretPaths: string[] = [];
		if (pkg.mcpServers) walkMcpSecrets(pkg.mcpServers, [], secretPaths);
		const def: SceneDef = {
			...(pkg.description ? { description: pkg.description } : {}),
			...(options?.icon ?? pkg.icon ? { icon: options?.icon ?? pkg.icon } : {}),
			...(pkg.packages?.length ? { packages: pkg.packages } : {}),
			...(pkg.skills?.length ? { skills: pkg.skills.map(rewrite) } : {}),
			...(pkg.prompts?.length ? { prompts: pkg.prompts.map(rewrite) } : {}),
			...(pkg.mcpServers && Object.keys(pkg.mcpServers).length ? { mcpServers: pkg.mcpServers } : {}),
			...(pkg.keywords?.length ? { keywords: pkg.keywords } : {}),
		};
		if (def.skills?.some((p) => p === "./skills" || p === "skills")) def.skills = [skillsPath];
		if (def.prompts?.some((p) => p === "./prompts" || p === "prompts")) def.prompts = [promptsPath];
		if (!def.skills?.length && fs.existsSync(path.join(dest, "skills"))) def.skills = [skillsPath];
		if (!def.prompts?.length && fs.existsSync(path.join(dest, "prompts"))) def.prompts = [promptsPath];
		if (!sourceDir && (pkg.skills ?? []).some((p) => p === "./skills" || p === "skills")) {
			warnings.push("场景包引用了 ./skills，但导入源不是目录，技能文件未复制");
		}

		const cfg = scope === "project" ? loadRawProject() : loadRawGlobal();
		cfg.scenes = { ...(cfg.scenes ?? {}), [name]: def };
		if (scope === "project") {
			cfg.$schema ??= "./scenes.schema.json";
			saveProjectScenes(cfg);
		} else {
			saveScenes(cfg);
		}

		return {
			sceneName: name,
			sourcePath: sourceLabel,
			kind: "scene-package",
			scope,
			scenes: [name],
			skillsCount: copiedSkills || def.skills?.length || 0,
			promptsCount: copiedPrompts || def.prompts?.length || 0,
			mcpServersCount: Object.keys(def.mcpServers ?? {}).length,
			secretPaths,
			warnings,
		};
	}

	function importSceneSet(
		raw: any,
		baseDir: string,
		sourceLabel: string,
		options?: { scope?: "project" | "global"; name?: string; icon?: string },
	): SceneImportReport {
		const scope = options?.scope ?? "project";
		const entries = Object.entries(raw?.scenes ?? {});
		if (entries.length === 0) throw new Error("场景集里没有 scenes");
		const scenes: string[] = [];
		const warnings: string[] = [];
		const secretPaths: string[] = [];
		let skills = 0;
		let prompts = 0;
		let mcp = 0;
		for (const [name, def] of entries) {
			const pkg: ScenePackage = { schemaVersion: 1, name, ...(def as SceneDef) } as ScenePackage;
			const r = installScenePackage(pkg, baseDir, sourceLabel, { ...options, scope, name });
			scenes.push(r.sceneName);
			warnings.push(...r.warnings);
			secretPaths.push(...r.secretPaths);
			skills += r.skillsCount;
			prompts += r.promptsCount;
			mcp += r.mcpServersCount;
		}
		return {
			sceneName: scenes[0] ?? "",
			sourcePath: sourceLabel,
			kind: "scene-set",
			scope,
			scenes,
			skillsCount: skills,
			promptsCount: prompts,
			mcpServersCount: mcp,
			secretPaths,
			warnings,
		};
	}

	/**
	 * v0.17 导入：支持 Claude Plugin 目录、场景包目录、场景 JSON、场景集 JSON、HTTPS URL。
	 * 默认写项目层（--global 覆盖）。
	 */
	async function importScene(
		source: string,
		options?: { scope?: "project" | "global"; name?: string; icon?: string },
	): Promise<SceneImportReport> {
		const scope = options?.scope ?? "project";
		if (/^(https?|data):/i.test(source)) {
			const res = await (globalThis as any).fetch(source);
			if (!res?.ok) throw new Error(`下载失败：${res?.status ?? "?"} ${res?.statusText ?? ""}`.trim());
			const pkg = parseScenePackage(await res.text());
			return installScenePackage(pkg, undefined, source, { ...options, scope });
		}

		const abs = path.resolve(expandHome(source));
		if (!fs.existsSync(abs)) throw new Error(`找不到导入源：${source}`);
		const st = fs.statSync(abs);

		if (st.isDirectory()) {
			// 解析顺序按规范：scene.json → scenes.json → Claude plugin
			if (fs.existsSync(path.join(abs, "scene.json"))) {
				const pkg = parseScenePackage(fs.readFileSync(path.join(abs, "scene.json"), "utf8"));
				return installScenePackage(pkg, abs, abs, { ...options, scope });
			}
			if (fs.existsSync(path.join(abs, "scenes.json"))) {
				const raw = JSON.parse(fs.readFileSync(path.join(abs, "scenes.json"), "utf8"));
				return importSceneSet(raw, abs, abs, { ...options, scope });
			}
			if (
				fs.existsSync(path.join(abs, ".claude-plugin", "plugin.json")) ||
				fs.existsSync(path.join(abs, "plugin.json"))
			) {
				const r = importClaudePlugin(abs, { sceneName: options?.name, icon: options?.icon, scope });
				return {
					sceneName: r.sceneName,
					sourcePath: abs,
					kind: "claude-plugin",
					scope,
					scenes: [r.sceneName],
					skillsCount: r.skillsCount,
					promptsCount: r.promptsCount,
					mcpServersCount: r.mcpServersCount,
					secretPaths: r.secretPaths,
					warnings: [],
				};
			}
			throw new Error(`目录里没有 scene.json / scenes.json / plugin.json：${abs}`);
		}

		if (abs.endsWith(".json")) {
			const raw = JSON.parse(fs.readFileSync(abs, "utf8"));
			if (raw && typeof raw === "object" && raw.scenes && !raw.name) {
				return importSceneSet(raw, path.dirname(abs), abs, { ...options, scope });
			}
			return installScenePackage(parseScenePackage(raw), path.dirname(abs), abs, { ...options, scope });
		}

		throw new Error(`不支持的导入源：${source}`);
	}

	// ── v0.17 锁文件 ────────────────────────────────────────

	function lockFileFor(scope?: "project" | "global"): string {
		if (scope === "project") return paths.projectLockFile;
		if (scope === "global") return paths.lockFile;
		return fs.existsSync(paths.projectScenesFile) ? paths.projectLockFile : paths.lockFile;
	}

	/** 解析当前生效包集合的 npm 版本 / git commit */
	function buildLock(cfg: ScenesFile): LockFile {
		const entries = allPackages(cfg);
		const packages: Record<string, LockEntry> = {};
		for (const e of entries) {
			const spec = specOf(e);
			if (!spec || packages[spec]) continue;
			const d = describePackage(e);
			if (!d) continue;
			if (d.kind === "npm") {
				const pj = path.join(paths.npmDir, "node_modules", d.name, "package.json");
				const version = readJson<{ version?: string }>(pj, {}).version;
				packages[spec] = { kind: "npm", name: d.name, ...(version ? { version } : {}) };
			} else if (d.kind === "git") {
				const dir = path.join(paths.gitRoot, d.identity);
				const r = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" });
				const commit = r.status === 0 ? r.stdout.trim() : undefined;
				packages[spec] = { kind: "git", name: d.name, ...(commit ? { commit } : {}) };
			} else {
				packages[spec] = { kind: "local", name: d.name };
			}
		}
		return { lockVersion: 1, generatedAt: new Date().toISOString(), packages };
	}

	function readLock(): LockFile | null {
		const candidates = [paths.projectLockFile, paths.lockFile];
		for (const f of candidates) {
			const l = readJson<LockFile | null>(f, null);
			if (l && l.lockVersion === 1) return l;
		}
		return null;
	}

	function writeLock(cfg: ScenesFile, scope?: "project" | "global"): { path: string; lock: LockFile } {
		const file = lockFileFor(scope);
		const lock = buildLock(cfg);
		writeJson(file, lock);
		return { path: file, lock };
	}

	/** 锁文件漂移：期望版本/commit 与当前安装不一致（或包已缺失） */
	function lockDrift(cfg: ScenesFile, lock?: LockFile | null): LockDrift[] {
		const l = lock ?? readLock();
		if (!l) return [];
		const now = buildLock(cfg);
		const out: LockDrift[] = [];
		for (const [spec, entry] of Object.entries(l.packages)) {
			const expected = entry.version ?? entry.commit ?? "";
			const current = now.packages[spec];
			if (!current) {
				if (expected) out.push({ spec, expected, actual: "missing" });
				continue;
			}
			const actual = current.version ?? current.commit ?? "";
			if (expected && actual !== expected) out.push({ spec, expected, actual: actual || "missing" });
		}
		return out;
	}

	// ── v0.19.1 注册表 / search / add ────────────────────────

	const DEFAULT_REGISTRY = "Feng-H/pi-scenes-presets";

	type FetchImpl = (url: string) => Promise<{ ok: boolean; status?: number; text: () => Promise<string> }>;

	function defaultFetch(): FetchImpl {
		return ((globalThis as any).fetch ?? (async () => ({ ok: false, status: 0, text: async () => "" }))) as FetchImpl;
	}

	function splitRepoRef(registry: string): { repo: string; ref?: string } {
		const i = registry.indexOf("#");
		return i >= 0 ? { repo: registry.slice(0, i), ref: registry.slice(i + 1) } : { repo: registry };
	}

	async function fetchRawIndex(registry: string, fetchImpl: FetchImpl): Promise<RegistryEntry[]> {
		const { repo, ref: fixed } = splitRepoRef(registry);
		const refs = fixed ? [fixed] : ["main", "master"];
		let lastStatus: number | undefined;
		for (const ref of refs) {
			const url = `https://raw.githubusercontent.com/${repo}/${ref}/index.json`;
			const res = await fetchImpl(url);
			if (res?.ok) {
				const data = JSON.parse(await res.text());
				if (data && Array.isArray(data.presets)) return data.presets as RegistryEntry[];
				throw new Error(t(`invalid index.json in ${repo}`, `${repo} 的 index.json 格式无效`));
			}
			lastStatus = res?.status;
		}
		throw new Error(t(`registry unreachable: ${repo} (${lastStatus ?? "network error"})`, `注册表不可达：${repo}（${lastStatus ?? "网络错误"}）`));
	}

	function registryList(cfg: ScenesFile): string[] {
		return cfg.registries?.length ? cfg.registries : [DEFAULT_REGISTRY];
	}

	async function searchRegistry(
		cfg: ScenesFile,
		query: string | null,
		fetchImpl?: FetchImpl,
	): Promise<{ results: SearchResult[]; errors: string[] }> {
		const f = fetchImpl ?? defaultFetch();
		const q = query?.trim().toLowerCase();
		const results: SearchResult[] = [];
		const errors: string[] = [];
		for (const r of registryList(cfg)) {
			try {
				const presets = await fetchRawIndex(r, f);
				for (const p of presets) {
					if (!p?.name) continue;
					if (!q) {
						results.push({ entry: p, registry: r });
						continue;
					}
					const hay = `${p.name} ${p.description ?? ""} ${(p.keywords ?? []).join(" ")}`.toLowerCase();
					if (hay.includes(q)) results.push({ entry: p, registry: r });
				}
			} catch (err: any) {
				errors.push(err?.message ?? String(err));
			}
		}
		return { results, errors };
	}

	function splitRepoSpec(source: string): { repoUrl: string; ref?: string; subPath?: string } {
		let s = source.trim();
		let ref: string | undefined;
		let subPath: string | undefined;
		if (/^https?:\/\//i.test(s)) {
			// https://github.com/o/r[/tree/<ref>[/<sub>]]
			const m = s.match(/^https?:\/\/[^/]+\/([^/]+\/[^/#]+?)(?:\.git)?(?:\/tree\/([^/\s]+)((?:\/[^\s]*))?)(?:#.*)?$/i);
			if (m) {
				ref = m[2] || undefined;
				subPath = m[3]?.replace(/^\/+/, "") || undefined;
				return { repoUrl: `https://github.com/${m[1]}`, ref, subPath };
			}
			return { repoUrl: s.replace(/\.git$/i, "") };
		}
		const hash = s.indexOf("#");
		if (hash >= 0) {
			ref = s.slice(hash + 1) || undefined;
			s = s.slice(0, hash);
		}
		return { repoUrl: `https://github.com/${s.replace(/\.git$/i, "")}`, ref, subPath };
	}

	async function addFromRepo(
		source: string,
		opts?: {
			scope?: "project" | "global";
			name?: string;
			icon?: string;
			fetchImpl?: FetchImpl;
			cloneImpl?: (url: string, ref: string, dst: string) => boolean;
		},
	): Promise<SceneImportReport> {
		const { repoUrl, ref: fixedRef, subPath } = splitRepoSpec(source);
		const refs = fixedRef ? [fixedRef] : ["main", "master"];
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-add-"));
		const clone = opts?.cloneImpl ?? ((url: string, ref: string, dst: string) => spawnSync("git", ["clone", "--depth", "1", "--branch", ref, url, dst], { encoding: "utf8" }).status === 0);
		try {
			let cloned: string | null = null;
			const tried: string[] = [];
			for (const ref of refs) {
				const dst = path.join(tmp, ref);
				if (clone(repoUrl, ref, dst)) {
					cloned = dst;
					break;
				}
				tried.push(ref);
			}
			if (!cloned) {
				throw new Error(
					t(
						`could not clone ${repoUrl} (tried refs: ${refs.join(", ")})`,
						`无法克隆 ${repoUrl}（尝试过分支：${refs.join(", ")}）`,
					),
				);
			}
			const root = subPath ? path.join(cloned, subPath) : cloned;
			if (!fs.existsSync(root)) {
				throw new Error(t(`subpath not found in repo: ${subPath}`, `仓库中不存在子路径：${subPath}`));
			}
			const r = await importScene(root, { scope: opts?.scope ?? "project", name: opts?.name, icon: opts?.icon });
			if (subPath) r.sourcePath = `${repoUrl}#${fixedRef ?? "(default)"}:${subPath}`;
			return r;
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	}

	// ── v0.18 预算估算 / 切换历史 ────────────────────────────

	const TOOL_TOKEN_FALLBACK = 250;

	/** v0.19.7 CJK-aware：CJK 码点按 1 token，其余按 1/4，向上取整（最小 1）。
	 *  旧实现 chars÷4 对中文低估约 5 倍（15 字 → 3 而非 ~15）。 */
	function estimateTokens(text: string): number {
		let cjk = 0;
		let other = 0;
		for (const ch of text) {
			const cp = ch.codePointAt(0) ?? 0;
			const isCjk =
				(cp >= 0x3400 && cp <= 0x4dbf) ||
				(cp >= 0x4e00 && cp <= 0x9fff) ||
				(cp >= 0x3040 && cp <= 0x30ff) ||
				(cp >= 0xac00 && cp <= 0xd7af) ||
				(cp >= 0xf900 && cp <= 0xfaff) ||
				(cp >= 0x3000 && cp <= 0x303f) || // CJK punctuation
				(cp >= 0xff00 && cp <= 0xffef) || // fullwidth forms
				(cp >= 0x20000 && cp <= 0x2ffff);
			if (isCjk) cjk++;
			else other++;
		}
		return Math.max(1, Math.ceil(cjk + other / 4));
	}

	function formatTokens(n: number): string {
		return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
	}

	function frontmatterOf(file: string): { name?: string; description?: string; hint?: string } {
		try {
			const head = fs.readFileSync(file, "utf8").slice(0, 2500);
			const fm = head.match(/^---\r?\n([\s\S]*?)\r?\n---/);
			const body = fm ? fm[1] : "";
			const get = (k: string) =>
				body
					.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1]
					?.trim()
					.replace(/^["']|["']$/g, "");
			const firstLine = head
				.split(/\r?\n/)
				.map((l) => l.trim())
				.find((l) => l && l !== "---" && !/^[a-zA-Z-]+:/.test(l));
			return { name: get("name"), description: get("description"), hint: get("argument-hint") ?? firstLine };
		} catch {
			return {};
		}
	}

	function listPromptFiles(pathsList: string[]): string[] {
		const out: string[] = [];
		for (const p of pathsList) {
			const abs = expandHome(p);
			let st: fs.Stats;
			try {
				st = fs.statSync(abs);
			} catch {
				continue;
			}
			if (st.isFile()) {
				if (/\.md$/i.test(abs)) out.push(abs);
				continue;
			}
			try {
				for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
					if (e.isFile() && /\.md$/i.test(e.name)) out.push(path.join(abs, e.name));
				}
			} catch { /* 目录不可读：跳过 */ }
		}
		return [...new Set(out)];
	}

	function dirSize(root: string, budget = { n: 5000 }): number {
		let total = 0;
		const walk = (d: string): void => {
			if (budget.n <= 0) return;
			let ents: fs.Dirent[];
			try {
				ents = fs.readdirSync(d, { withFileTypes: true });
			} catch {
				return;
			}
			for (const e of ents) {
				if (budget.n <= 0) return;
				const p = path.join(d, e.name);
				if (e.isDirectory()) {
					walk(p);
				} else {
					try {
						total += fs.statSync(p).size;
						budget.n -= 1;
					} catch { /* 文件消失：跳过 */ }
				}
			}
		};
		walk(root);
		return total;
	}

	function packageWeight(e: PackageEntry, commonPackages: PackageEntry[]): PackageWeight {
		const spec = specOf(e);
		const d = describePackage(e);
		const installed = isPackageInstalled(e);
		const shared = !commonPackages.some((c) => sameResource(c, e));
		let version: string | undefined;
		let sizeBytes: number | undefined;
		let project: boolean | undefined;
		if (d?.kind === "npm") {
			const pj = path.join(paths.npmDir, "node_modules", d.name, "package.json");
			version = readJson<{ version?: string }>(pj, {}).version;
			sizeBytes = dirSize(path.join(paths.npmDir, "node_modules", d.name));
		} else if (d?.kind === "git") {
			sizeBytes = dirSize(path.join(paths.gitRoot, d.identity));
		} else if (d?.kind === "local") {
			sizeBytes = dirSize(d.identity);
			if (d.identity === paths.projectDir || d.identity.startsWith(paths.projectDir + path.sep)) {
				project = true;
			}
		}
		return {
			spec,
			installed,
			...(version ? { version } : {}),
			...(sizeBytes ? { sizeBytes } : {}),
			shared,
			...(project ? { project } : {}),
		};
	}

	/**
	 * v0.18 场景预算估算（字符数 ÷ 4，向上取整；明确标注 approximate）。
	 * - skills：SKILL.md frontmatter 的 name + description
	 * - prompts：命令名 + frontmatter description / argument-hint
	 * - tools：运行时注册表（可传 opts.tools）优先；否则静态扫描 + 固定回退值
	 * - packages：安装状态、npm 版本、磁盘体积、是否共享全局安装
	 */
	function estimateBudget(
		cfg: ScenesFile,
		scene: string | null,
		opts?: { tools?: ToolMeta[] },
	): SceneBudget {
		const target = computeTarget(scene, cfg);
		const skills: BudgetItem[] = listSkillChildren(target.skills).map((sk) => {
			const fm = frontmatterOf(sk.id);
			const text = `${fm.name ?? sk.label} ${fm.description ?? ""}`.trim();
			return { id: sk.id, label: sk.label, tokens: estimateTokens(text) };
		});
		const prompts: BudgetItem[] = listPromptFiles(target.prompts).map((file) => {
			const fm = frontmatterOf(file);
			const label = path.basename(file, ".md");
			const text = `${label} ${fm.description ?? fm.hint ?? ""}`.trim();
			return { id: file, label, tokens: estimateTokens(text) };
		});

		// v0.19.5：git bundle 白名单技能也计入（object-form skills globs 匹配到的
		// SKILL.md）——它们同样占上下文，此前估算器完全漏算（demo 里 20 个工程技能 → ~0）。
		for (const e of target.packages) {
			if (typeof e !== "object" || e === null || !Array.isArray((e as Record<string, unknown>).skills)) continue;
			const spec = specOf(e);
			const loc = specLocation(spec);
			if (loc.kind !== "git" || !loc.gitDir) continue;
			const bundleDir = resolveReal(path.join(paths.gitRoot, loc.gitDir));
			if (!fs.existsSync(bundleDir)) continue;
			const globs = (e as Record<string, unknown>).skills as string[];
			const seenB = new Set<string>();
			const globSegs = globs.map((g) => g.split("/"));
			const segMatches = (pSeg: string, rSeg: string): boolean => {
				if (pSeg === "**") return true;
				return new RegExp(`^${pSeg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`).test(rSeg);
			};
			const mayContain = (rel: string): boolean => {
				const relSegs = rel.split("/");
				for (const segs of globSegs) {
					let ok = true;
					for (let i = 0; i < relSegs.length; i++) {
						const pSeg = segs[i];
						if (pSeg === undefined) {
							ok = false;
							break;
						}
						if (pSeg === "**") return true;
						if (!segMatches(pSeg, relSegs[i])) {
							ok = false;
							break;
						}
					}
					if (ok) return true;
				}
				return false;
			};
			const walk = (dir: string, rel: string, budget: { n: number }): void => {
				if (budget.n <= 0) return;
				let ents: fs.Dirent[];
				try {
					ents = fs.readdirSync(dir, { withFileTypes: true });
				} catch {
					return;
				}
				for (const ent of ents) {
					if (budget.n <= 0) return;
					const full = path.join(dir, ent.name);
					const relFull = rel ? `${rel}/${ent.name}` : ent.name;
					if (ent.isDirectory()) {
						if (mayContain(relFull)) walk(full, relFull, budget);
					} else if (/^SKILL\.md$/i.test(ent.name)) {
						if (!globs.some((g) => globMatchPath(g, relFull))) continue;
						const fm = frontmatterOf(full);
						const label = fm.name ?? path.basename(path.dirname(full));
						if (seenB.has(label) || seenB.has(full)) continue;
						seenB.add(full);
						skills.push({
							id: full,
							label,
							tokens: estimateTokens(`${fm.name ?? label} ${fm.description ?? ""}`.trim()),
						});
					}
				}
			};
			walk(bundleDir, "", { n: 400 });
		}

		const tools: BudgetItem[] = [];
		const seen = new Set<string>();
		const matchesTarget = (pkg: string): boolean =>
			target.packages.some((e) => packageIdentity(e).some((id) => pkg === id || pkg.startsWith(id + "/")));
		if (opts?.tools && opts.tools.length > 0) {
			for (const t of opts.tools) {
				if (!t?.name || seen.has(t.name)) continue;
				const pkg = t.sourcePath ? toolSourcePackage(t.sourcePath, cfg) : null;
				if (!pkg || !matchesTarget(pkg)) continue;
				seen.add(t.name);
				tools.push({
					id: t.name,
					label: t.name,
					tokens: estimateTokens(JSON.stringify({ name: t.name, description: t.description ?? "", parameters: t.parameters ?? {} })),
				});
			}
		} else {
			for (const [name, pkg] of buildToolMap().tools) {
				if (seen.has(name) || !matchesTarget(pkg)) continue;
				seen.add(name);
				tools.push({ id: name, label: name, tokens: estimateTokens(name) + TOOL_TOKEN_FALLBACK });
			}
		}

		const packages = target.packages.map((e) => packageWeight(e, target.commonPackages));
		const skillTokens = skills.reduce((n, x) => n + x.tokens, 0);
		const promptTokens = prompts.reduce((n, x) => n + x.tokens, 0);
		const toolTokens = tools.reduce((n, x) => n + x.tokens, 0);
		return {
			scene,
			skills,
			prompts,
			tools,
			mcpServers: Object.keys(target.mcpServers),
			packages,
			skillTokens,
			promptTokens,
			toolTokens,
			totalTokens: skillTokens + promptTokens + toolTokens,
			approximate: !(opts?.tools && opts.tools.length > 0),
		};
	}

	/** v0.19.7 模型上下文/成本：占比与每轮输入成本（字段缺失 → null） */
	function budgetContext(budget: SceneBudget, model?: ModelBudgetContext): BudgetContextInfo {
		const win = typeof model?.contextWindow === "number" && model.contextWindow > 0 ? model.contextWindow : undefined;
		const price = typeof model?.inputCostPerMillion === "number" ? model.inputCostPerMillion : undefined;
		return {
			contextPercent: win ? (budget.totalTokens / win) * 100 : null,
			costPerTurn: price !== undefined ? (budget.totalTokens / 1_000_000) * price : null,
		};
	}

	function formatPercent(p: number | null): string | null {
		if (p === null) return null;
		return p < 1 ? `${p.toFixed(2)}%` : `${p.toFixed(1)}%`;
	}

	function formatCost(c: number | null): string | null {
		if (c === null) return null;
		return c < 0.01 ? `$${c.toFixed(4)}` : `$${c.toFixed(3)}`;
	}

	function toBudgetPayload(b: SceneBudget, model?: ModelBudgetContext): BudgetPayload {
		const c = budgetContext(b, model);
		return {
			scene: b.scene,
			skillTokens: b.skillTokens,
			promptTokens: b.promptTokens,
			toolTokens: b.toolTokens,
			totalTokens: b.totalTokens,
			approximate: b.approximate,
			contextPercent: c.contextPercent,
			costPerTurn: c.costPerTurn,
			counts: { skills: b.skills.length, prompts: b.prompts.length, tools: b.tools.length },
			packages: b.packages,
			mcpServers: b.mcpServers,
		};
	}

	/** v0.19.7 状态数据（human 渲染与 --json 共用） */
	function statusPayload(
		cfg: ScenesFile,
		active: string | null,
		opts?: { tools?: ToolMeta[]; model?: ModelBudgetContext },
	): SceneStatusPayload {
		const proj = loadProjectState();
		const user = loadUserState();
		// 陈旧 state（激活场景已删除）不能让只读命令崩溃：按仅通用层体检
		const safeActive = active && cfg.scenes?.[active] ? active : null;
		const target = computeTarget(safeActive, cfg);
		const budget = estimateBudget(cfg, safeActive, { tools: opts?.tools });
		return {
			projectSceneFile: fs.existsSync(paths.projectScenesFile) ? paths.projectScenesFile : null,
			projectScene: proj.active,
			globalScene: user.active,
			effectiveScene: active,
			activeMissing: Boolean(active && !cfg.scenes?.[active]),
			scope: effectiveScope(),
			packages: target.packages.map(specOf),
			skills: target.skills,
			prompts: target.prompts,
			mcpServers: Object.keys(target.mcpServers),
			budget: toBudgetPayload(budget, opts?.model),
			availableScenes: Object.keys(cfg.scenes ?? {}),
			anchors: (user.anchors ?? []).map(specOf),
			collisions: findSpecCollisions(cfg),
		};
	}

	/** v0.19.7 对比数据（human 渲染与 --json 共用） */
	function measurePayload(
		current: string | null,
		target: string | null,
		cfg: ScenesFile,
		opts?: { tools?: ToolMeta[]; model?: ModelBudgetContext },
	): MeasurePayload {
		const safe = (n: string | null) => (n && cfg.scenes?.[n] ? n : null);
		const a = estimateBudget(cfg, safe(current), { tools: opts?.tools });
		const b = estimateBudget(cfg, safe(target), { tools: opts?.tools });
		a.scene = current;
		b.scene = target;
		const tokenDelta = b.totalTokens - a.totalTokens;
		return {
			current: toBudgetPayload(a, opts?.model),
			target: toBudgetPayload(b, opts?.model),
			currentMissing: Boolean(current && !cfg.scenes?.[current]),
			targetMissing: Boolean(target && !cfg.scenes?.[target]),
			delta: {
				tokens: tokenDelta,
				percent: a.totalTokens > 0 ? Math.round((tokenDelta / a.totalTokens) * 100) : null,
				tools: b.tools.length - a.tools.length,
			},
		};
	}

	function recordSwitch(
		from: string | null,
		to: string | null,
		scope: "project" | "user",
		fromScope?: "project" | "user",
	): void {
		if (from === to) return;
		const st = scope === "project" ? loadProjectState() : loadUserState();
		const history = [
			... (st.history ?? []),
			{ at: new Date().toISOString(), from, to, scope, fromScope: fromScope ?? scope },
		].slice(-20);
		const next = { ...st, history };
		if (scope === "project") saveProjectState(next);
		else saveUserState(next);
	}

	function switchHistory(): SwitchRecord[] {
		const p = loadProjectState().history ?? [];
		const u = loadUserState().history ?? [];
		return [...p, ...u].sort((a, b) => a.at.localeCompare(b.at));
	}

	function lastSwitch(): SwitchRecord | null {
		return switchHistory().at(-1) ?? null;
	}

	function statsSnapshot(): {
		active: string | null;
		autoEvolve: boolean;
		cooldown: number;
		scenes: Array<[string, SceneSession]>;
		resources: Array<{ key: string; label: string; toolCalls: number; absentStreak?: number }>;
		reflection: Array<{ key: string; label: string; useful: number; unused: number }>;
		unmanaged: Array<{ label: string; count: number; scenes: string[] }>;
		history: SwitchRecord[];
	} {
		const usage = loadUsage();
		const proj = loadProjectState();
		const scenes = Object.entries(usage.perScene).sort((a, b) => b[1].sessions - a[1].sessions);
		const resources = Object.entries(usage.perResource)
			.filter(([, r]) => (r.toolCalls ?? 0) > 0)
			.map(([key, r]) => ({ key, label: shortLabel(key), toolCalls: r.toolCalls ?? 0, absentStreak: r.absentStreak }))
			.sort((a, b) => b.toolCalls - a.toolCalls);
		const reflection = Object.entries(usage.perResource)
			.filter(([, r]) => r.reflections)
			.map(([key, r]) => ({ key, label: shortLabel(key), useful: r.reflections!.useful, unused: r.reflections!.unused }));
		const unmanaged = Object.entries(usage.unmanagedSeen)
			.filter(([, u]) => u.count > 0)
			.map(([key, u]) => ({ label: shortLabel(key), count: u.count, scenes: u.scenes }));
		return {
			active: effectiveActive(),
			autoEvolve: usage.autoEvolve ?? false,
			cooldown: proj.suggest?.ignoreStreak ?? 0,
			scenes,
			resources,
			reflection,
			unmanaged,
			history: switchHistory().slice(-10),
		};
	}

	// ── v0.14 场景意图提示（/scene suggest）──────────────────
	// 纯关键词启发式（无 LLM）：场景可声明 keywords（权重 2，用户声明）+ 预置场景内置词表（强词 2 / 弱词 1）。
	// 出手条件：best 得分 ≥ 2 且严格高于次名（平手不出手，避免误导）；非阻塞 notify，每会话至多一次。

	function suggestEnabled(cfg: ScenesFile): boolean {
		return cfg.suggest?.enabled !== false;
	}

	function suggestAllowed(): { ok: boolean; why?: "active" | "muted" } {
		if (effectiveActive()) return { ok: false, why: "active" };
		if ((loadProjectState().suggest?.ignoreStreak ?? 0) >= 3) return { ok: false, why: "muted" };
		return { ok: true };
	}

	function matchScene(text: string, cfg: ScenesFile): { name: string; score: number } | null {
		const lower = text.toLowerCase();
		let best: { name: string; score: number } | null = null;
		let second = 0;
		for (const [name, def] of Object.entries(cfg.scenes ?? {})) {
			const preset = PRESET_KEYWORDS[name];
			const userKw = Array.isArray(def.keywords) ? def.keywords : [];
			let score = 0;
			for (const k of userKw) if (lower.includes(k.toLowerCase())) score += 2;
			if (preset) {
				for (const k of preset.strong) if (lower.includes(k.toLowerCase())) score += 2;
				for (const k of preset.weak) if (lower.includes(k.toLowerCase())) score += 1;
			}
			if (score <= 0) continue;
			if (!best || score > best.score) {
				second = best ? best.score : second;
				best = { name, score };
			} else if (score > second) {
				second = score;
			}
		}
		if (!best || best.score < 2 || best.score <= second) return null;
		return best;
	}

	function recordSuggested(_scene: string): void {
		const ps = loadProjectState();
		saveProjectState({
			...ps,
			suggest: { ignoreStreak: ps.suggest?.ignoreStreak ?? 0, lastSuggestedAt: new Date().toISOString() },
		});
	}

	/** 会话收尾结算：提示后用户切到了建议场景 → 重置冷却；否则忽略计数 +1（≥3 冷却静默） */
	function settleSuggested(scene: string | null, activeNow: string | null): void {
		if (!scene) return;
		const ps = loadProjectState();
		const ignoreStreak = activeNow === scene ? 0 : (ps.suggest?.ignoreStreak ?? 0) + 1;
		saveProjectState({ ...ps, suggest: { ignoreStreak, lastSuggestedAt: ps.suggest?.lastSuggestedAt } });
	}

	/** 切换场景时记录项目最近使用（历史线数据源）+ 重置提示冷却；off 不清除 lastScene */
	function recordSceneUse(name: string): void {
		const ps = loadProjectState();
		saveProjectState({
			...ps,
			lastScene: name,
			lastSceneAt: new Date().toISOString(),
			suggest: { ignoreStreak: 0, lastSuggestedAt: ps.suggest?.lastSuggestedAt },
		});
	}

	return {
		paths,
		loadRawGlobal,
		loadRawProject,
		loadScenes,
		saveScenes,
		saveProjectScenes,
		persistScene,
		loadState,
		saveState,
		loadUserState,
		saveUserState,
		loadProjectState,
		saveProjectState,
		effectiveActive,
		effectiveScope,
		loadUsage,
		saveUsage,
		logError,
		toolSourcePackage,
		reflectionEnabled,
		diagnose,
		diffTarget,
		resolveScene,
		computeTarget,
		isPackageInstalled,
		findMissingPackages,
		findSettingsDuplicates,
		applyToSettings,
		findSpecCollisions,
		beginSession,
		recordToolUse,
		recordReflection,
		endSession,
		buildToolMap,
		scaffold,
		missingPresets,
		mergePresets,
		migratePresets,
		syncVendoredAssets,
		importClaudePlugin,
		needsGitignoreHint,
		sceneToPackage,
		exportScene,
		importScene,
		buildLock,
		readLock,
		writeLock,
		lockDrift,
		estimateTokens,
		estimateBudget,
		formatTokens,
		budgetContext,
		formatPercent,
		formatCost,
		statusPayload,
		measurePayload,
		searchRegistry,
		addFromRepo,
		registryList,
		remapProjectPackages,
		recordSwitch,
		switchHistory,
		lastSwitch,
		statsSnapshot,
		suggestEnabled,
		suggestAllowed,
		matchScene,
		recordSuggested,
		settleSuggested,
		recordSceneUse,
	};
}

// ── 扩展入口 ────────────────────────────────────────────────

const PICKER_OFF = t("∅  common layer only (scenes off)", "∅  仅通用层（关闭场景）");
const PICKER_CANCEL = t("—— Cancel", "—— 取消");

/** v0.14 预置场景内置意图词表：strong 权重 2 / weak 权重 1；用户 scenes.json 可用 keywords 覆盖/叠加 */
const PRESET_KEYWORDS: Record<string, { strong: string[]; weak: string[] }> = {
	"code-matt-pocock": {
		strong: ["重构", "refactor", "报错", "调试", "debug", "bug", "单元测试", "单测", "tdd", "类型错误", "编译错误", "报异常", "实现一个", "写个脚本"],
		weak: ["代码", "函数", "测试", "提交", "commit", "部署", "npm", "git", "脚本", "性能", "代码审查", "依赖"],
	},
	"code-poteto": {
		// 差异化词表：只用 pstack 特色工作流词，避免与 code-matt-pocock 重叠
		// （重叠词双方命中 → 平手不出手，意图提示保守正确；偏好可经 scenes.json keywords 覆盖）
		strong: ["playbook", "poteto", "pstack", "swarm", "hillclimb", "autopilot", "过夜跑", "多阶段计划", "正式验证", "statechart"],
		weak: ["严谨", "并行多代理", "验证链", "爆炸半径", "blast radius"],
	},
	office: {
		strong: ["ppt", "docx", "xlsx", "excel", "幻灯片", "会议纪要", "周报", "写邮件", "邮件草稿", "word文档", "pdf转"],
		weak: ["文档", "表格", "通知", "公告", "简历", "排版"],
	},
	pm: {
		strong: ["竞品分析", "prd", "需求文档", "用户故事", "roadmap", "排期", "目标拆解", "需求拆解"],
		weak: ["产品", "需求", "迭代", "里程碑", "优先级", "backlog"],
	},
	research: {
		strong: ["调研", "文献综述", "arxiv", "论文", "深度调研", "行业报告", "信源"],
		weak: ["检索", "搜集", "多角度", "对比分析", "调查"],
	},
	writing: {
		strong: ["润色", "写文章", "公众号", "推文", "文风", "去ai味", "改写"],
		weak: ["文章", "写作", "文案", "标题", "摘要", "草稿"],
	},
	data: {
		strong: ["数据分析", "数据清洗", "透视表", "可视化", "sql", "图表", "统计一下"],
		weak: ["数据", "csv", "数据库", "报表", "统计"],
	},
	learning: {
		strong: ["费曼", "闪卡", "苏格拉底", "eli5", "教我", "通俗易懂"],
		weak: ["学习", "理解", "概念", "复习", "入门", "讲解"],
	},
	productivity: {
		strong: ["待办", "任务清单", "任务管理"],
		weak: ["任务", "日程", "计划"],
	},
};

/** v0.19.2 命令分组：一级只留热路径，其余按用途归组；旧平铺名仍是可用别名。
 *  v0.19.4：改为函数——描述按当前语言即时计算（语言可在会话内切换）。 */
function getCommandGroups(): Array<{
	name: string;
	label: string;
	description: string;
	commands: Array<{ name: string; args?: string; description: string }>;
}> {
	return [
		{
			name: "info",
			label: t("ℹ️ info", "ℹ️ info"),
			description: t("diagnose & inspect", "诊断与查看"),
			commands: [
				{ name: "doctor", description: t("diagnose config & state", "体检配置与状态") },
				{ name: "diff", args: "<scene>", description: t("switch preview", "切换预览") },
				{ name: "measure", args: "[scene] [--json]", description: t("budget comparison", "预算对比") },
				{ name: "stats", description: t("usage dashboard", "用量仪表盘") },
				{ name: "history", description: t("recent switches", "最近切换") },
			],
		},
		{
			name: "config",
			label: t("⚙️ config", "⚙️ config"),
			description: t("scaffold, presets & preferences", "初始化、预置与偏好"),
			commands: [
				{ name: "init", args: "[--minimal|--project]", description: t("scaffold scenes.json", "生成模板") },
				{ name: "presets", description: t("merge missing presets", "合入缺失预置") },
				{ name: "migrate", description: t("convert a legacy global scene", "迁移遗留全局场景") },
				{ name: "suggest", args: "on|off", description: t("scene-suggestion hints", "场景意图提示开关") },
				{ name: "evolve", args: "[auto]", description: t("evolution proposals", "进化提案") },
				{ name: "update-assets", description: t("sync preset templates/skills", "同步预置模板/skill") },
				{ name: "lock", description: t("write scenes.lock", "写 scenes.lock") },
				{ name: "lang", args: "[en|zh]", description: t("switch UI language (persisted)", "切换界面语言（持久化）") },
			],
		},
		{
			name: "registry",
			label: t("🌍 registry", "🌍 registry"),
			description: t("community presets", "社区预置"),
			commands: [
				{ name: "search", args: "[query]", description: t("search community presets", "搜索社区预置") },
				{ name: "add", args: "<owner/repo>", description: t("install a scene from a repo", "从仓库安装场景") },
			],
		},
		{
			name: "share",
			label: t("📤 share", "📤 share"),
			description: t("export & import scenes", "导出与导入"),
			commands: [
				{ name: "export", args: "<scene> [--format json|dir|claude]", description: t("export a scene", "导出场景") },
				{ name: "import", args: "<file|dir|url>", description: t("import a scene package / Claude plugin", "导入场景包 / Claude 插件") },
			],
		},
	];
}

export default function (pi: ExtensionAPI) {
	const baseDir = process.env.PI_SCENES_DIR || path.join(os.homedir(), ".pi", "agent");
	const core = makeCore(baseDir);
	// v0.14 意图提示会话记账：每会话至多提示一次（历史线 + 意图线共享预算）
	const suggestSession: { used: boolean; scene: string | null } = { used: false, scene: null };

	/**
	 * 状态栏常驻场景徽标：项目场景 ◆ <名>（默认层级）；全局场景 ◇ <名> ⌘（--global）。
	 * 切换后用户始终知道自己在哪个场景、哪一层。off 时清除；
	 * session_start 时幂等重放（重启 pi 后恢复）。
	 */
	function updateSceneBadge(ctx: any): void {
		try {
			const ui = ctx?.ui;
			if (!ui || typeof ui.setStatus !== "function") return;
			const proj = core.loadProjectState().active;
			const user = core.loadUserState().active;
			const active = proj ?? user;
			if (active) {
				const icon = core.loadScenes().scenes?.[active]?.icon?.trim() || (proj ? "◆" : "◇");
				const text = `${icon} ${active}${proj ? "" : " ⌘"}`;
				ui.setStatus("pi-scene", ui.theme?.fg ? ui.theme.fg("accent", text) : text);
			} else {
				ui.setStatus("pi-scene", undefined);
			}
		} catch { /* 徽标清理失败不阻断 */ }
	}

	/** 读两层 settings 的 packages（供缺失判定与冲突检测） */
	function readAllSettingsPackages(): { user: PackageEntry[]; project: PackageEntry[] } {
		const u = readJson<Record<string, unknown>>(core.paths.settingsFile, {});
		const p = readJson<Record<string, unknown>>(core.paths.projectSettingsFile, {});
		return {
			user: Array.isArray(u.packages) ? (u.packages as PackageEntry[]) : [],
			project: Array.isArray(p.packages) ? (p.packages as PackageEntry[]) : [],
		};
	}

	/** 执行切换（name=null 表示仅通用层；scope=project 项目级默认 / user 全局） */
	async function doSwitch(ctx: any, name: string | null, scope: "user" | "project"): Promise<void> {
		const cfg = core.loadScenes();
		const from = core.effectiveActive();
		const fromScope = core.effectiveScope();
		if (name && !cfg.scenes?.[name]) {
			ctx.ui.notify(
				t(
					`Scene not found: ${name} (available: ${Object.keys(cfg.scenes ?? {}).join(", ") || "none"})`,
					`场景不存在：${name}（可用：${Object.keys(cfg.scenes ?? {}).join(", ") || "无"}）`,
				),
				"error",
			);
			return;
		}
		const scopeLabel = scope === "project" ? t(" (project, this directory only)", "（项目级，仅当前目录生效）") : t(" (global, every project)", "（全局，所有项目生效）");
		const label = name
			? `"${name}"${cfg.scenes?.[name]?.description ? ` — ${cfg.scenes[name].description}` : ""}${scopeLabel}`
			: `${t("common layer only", "仅通用层")}${scopeLabel}`;

		const target = core.computeTarget(name, cfg);
		// 🧪 v0.19.1 实验特性：install: "project" → 场景包装进 <cwd>/.pi/node_modules
		const installProject = name != null && cfg.scenes?.[name]?.install === "project";
		let installSpecs = new Map<string, string>();
		if (installProject) {
			const remapped = core.remapProjectPackages(target.packages, target.commonPackages, core.paths.projectDir);
			target.packages = remapped.packages;
			installSpecs = remapped.specs;
		}

		// 同包多种写法：身份级去重已保证只加载首个，但提醒用户统一配置
		const collisions = core.findSpecCollisions(cfg);
		if (collisions.length > 0) {
			ctx.ui.notify(
				t(
					`⚠️ scenes.json has multiple spellings of the same package (first wins, no double load):\n${collisions
						.map((c) => `  · ${c.id}: ${c.entries.map((e) => `${e.where}=${e.spec}`).join(" | ")}`)
						.join("\n")}\nConsider unifying them`,
					`⚠️ scenes.json 里同一包存在多种写法（已自动按首个生效，不重复加载）：\n${collisions
						.map((c) => `  · ${c.id}: ${c.entries.map((e) => `${e.where}=${e.spec}`).join(" | ")}`)
						.join("\n")}\n建议统一写法，避免困惑`,
				),
				"info",
			);
		}

		const pre = readAllSettingsPackages();
		const prePkgs = [...pre.project, ...pre.user];

		// settings 层内同包异写法并存（跨层同包是 v0.7 设计内：delta + 锚点）：
		// pi 启动会加载同一扩展两份、工具重名冲突退出 —— 先拦截并给出修复指引
		const dups = [
			...core.findSettingsDuplicates(pre.user).map((d) => ({ ...d, where: "全局" })),
			...core.findSettingsDuplicates(pre.project).map((d) => ({ ...d, where: "项目" })),
		];
		if (dups.length > 0) {
			ctx.ui.notify(
				t(
					`⚠️ settings has multiple spellings of the same package; pi exits on tool-name conflicts at startup. Remove one first:\n${dups
						.map((d) => `  · [${d.where}] ${d.id}: ${d.entries.join(" | ")}`)
						.join("\n")}`,
					`⚠️ settings 里同一包存在多种写法并存，pi 启动时会因工具重名冲突而退出，请先手动删除其中一种：\n${dups
						.map((d) => `  · [${d.where}] ${d.id}: ${d.entries.join(" | ")}`)
						.join("\n")}\n修复后再切换场景`,
				),
				"error",
			);
			return;
		}

		// 缺失包：确认后逐个 pi install（全局 scope pi 不自动装，必须显式装）
		// 身份级判定：settings 已手配同包异写法（如本地路径）→ 视为可用，跳过安装；
		// 否则 pi install 会向 settings 追加第二种写法 → 同一扩展加载两份 → pi 启动冲突退出
		const missing = core.findMissingPackages(target.packages, prePkgs);
		let preInstallPackages: PackageEntry[] | undefined;
		if (missing.length > 0) {
			const ok = await ctx.ui.confirm(
				t("Scene packages not installed", "场景包未安装"),
				installProject
					? t(
							`Install ${missing.length} package(s) into this project (<cwd>/.pi/node_modules, experimental — one copy per project)?\n${missing.map((m) => `  · ${specOf(m)}`).join("\n")}`,
							`把 ${missing.length} 个包装进本项目（<cwd>/.pi/node_modules，实验特性——每个项目一份拷贝）？\n${missing.map((m) => `  · ${specOf(m)}`).join("\n")}`,
						)
					: t(
							`Install ${missing.length} package(s) now? (installed once under ~/.pi/agent, shared by all projects)\n${missing.map((m) => `  · ${specOf(m)}`).join("\n")}`,
							`以下 ${missing.length} 个包尚未安装，现在安装吗？（统一装到全局 ~/.pi/agent，所有项目共享缓存）\n${missing.map((m) => `  · ${specOf(m)}`).join("\n")}`,
						),
			);
			if (!ok) {
				ctx.ui.notify(t("Switch cancelled (no changes were made)", "已取消切换（未做任何修改）"), "info");
				return;
			}
			preInstallPackages = prePkgs;
			for (const m of missing) {
				const origSpec = installSpecs.get(specOf(m));
				const r = origSpec
					? spawnSync("npm", ["install", "--prefix", core.paths.projectDir, origSpec], { stdio: "inherit" })
					: spawnSync("pi", ["install", specOf(m)], { stdio: "inherit" });
				if (r.status !== 0) {
					ctx.ui.notify(t(`Install failed: ${specOf(m)} (exit ${r.status}); switch aborted`, `安装失败：${specOf(m)}（exit ${r.status}），已中止切换`), "error");
					return;
				}
			}
			const post = readAllSettingsPackages();
			const still = core.findMissingPackages(target.packages, [...post.project, ...post.user]);
			if (still.length > 0) {
				ctx.ui.notify(t(`Still not installed: ${still.map(specOf).join(", ")}; switch aborted`, `仍有包未安装：${still.map(specOf).join(", ")}，已中止切换`), "error");
				return;
			}
		}

		let r: ApplyResult;
		try {
			r = core.applyToSettings(target, name, preInstallPackages, scope);
		} catch (err: any) {
			core.logError("switch", err);
			ctx.ui.notify(
				t(
					`Switch failed and was rolled back (no partial writes): ${err?.message ?? String(err)}\nError log: ${core.paths.errorLog}`,
					`切换失败，已回滚（settings 未半写）：${err?.message ?? String(err)}\n错误日志：${core.paths.errorLog}`,
				),
				"error",
			);
			return;
		}
		try {
			core.recordSwitch(from, name, scope, fromScope); // v0.18 切换历史 / undo
		} catch { /* 历史记录失败不阻断切换 */ }
		if (scope === "project" && name) {
			try {
				core.recordSceneUse(name); // v0.14 项目历史线数据源 + 重置提示冷却
			} catch { /* 场景历史记录失败不阻断切换 */ }
		}
		updateSceneBadge(ctx);
		const promptCount = target.prompts.filter((p) => fs.existsSync(p)).length;
		let receipt = "";
		try {
			const fromBudget = core.estimateBudget(cfg, from, { tools: runtimeToolsForBudget() });
			const toBudget = core.estimateBudget(cfg, name, name === from ? { tools: runtimeToolsForBudget() } : undefined);
			const tokenDelta = toBudget.totalTokens - fromBudget.totalTokens;
			const toolDelta = toBudget.tools.length - fromBudget.tools.length;
			const ctxInfo = core.budgetContext(toBudget, modelBudgetContext(ctx));
			const pct = core.formatPercent(ctxInfo.contextPercent);
			const cost = core.formatCost(ctxInfo.costPerTurn);
			const ctxSuffix = [pct ? t(`≈${pct} ctx`, `≈${pct} 上下文`) : "", cost ? t(`≈${cost}/turn`, `≈${cost}/轮`) : ""]
				.filter(Boolean)
				.join(" · ");
			const ctxSuffixText = ctxSuffix ? ` · ${ctxSuffix}` : "";
			receipt = t(
				`\n  est. tokens: ~${core.formatTokens(fromBudget.totalTokens)} → ~${core.formatTokens(toBudget.totalTokens)} (${signOf(tokenDelta)}${core.formatTokens(Math.abs(tokenDelta))}) · tools ${signOf(toolDelta)}${Math.abs(toolDelta)}${ctxSuffixText}`,
				`\n  估算 tokens：~${core.formatTokens(fromBudget.totalTokens)} → ~${core.formatTokens(toBudget.totalTokens)}（${signOf(tokenDelta)}${core.formatTokens(Math.abs(tokenDelta))}）· tools ${signOf(toolDelta)}${Math.abs(toolDelta)}${ctxSuffixText}`,
			);
		} catch { /* 估算失败不阻断切换 */ }
		ctx.ui.notify(
			t(
				`Switched to ${label}\n  +${r.addedPackages.length} pkgs +${r.addedSkills.length} skills · -${r.removedPackages.length} pkgs -${r.removedSkills.length} skills · templates ${promptCount}/${target.prompts.length}${receipt}\n  hot-reloading…`,
				`已切换到 ${label}\n  +${r.addedPackages.length} 包 +${r.addedSkills.length} skill · -${r.removedPackages.length} 包 -${r.removedSkills.length} skill · 模板目录 ${promptCount}/${target.prompts.length}${receipt}\n  正在热重载…`,
			),
			"info",
		);
		await ctx.reload();
		return;
	}

	/**
	 * 参数 Tab 补全（pi 原生 getArgumentCompletions），v0.19.2 分组版：
	 * - 空前缀：场景（icon+描述+当前标记）+ 热路径（off/status/undo/help）+ 4 个分组
	 * - `<group> <Tab>`：只列出该组子命令；`<group> <partial>` 组内前缀过滤
	 * - 旧平铺名：补全为新的分组位置（doc<Tab> → info doctor）；旧名仍可直接使用
	 * - 场景名优先于组名；无匹配返回 null（pi 停用补全弹窗，不打断输入）
	 */
	function sceneCompletions(prefix: string): Array<{ value: string; label: string; description?: string }> | null {
		const raw = (prefix ?? "").trim();
		const p = raw.toLowerCase();
		let cfg: ScenesFile = {};
		let active: string | null = null;
		try {
			cfg = core.loadScenes();
			active = core.effectiveActive();
		} catch { /* 配置不可读：给出空补全 */ }

		const sceneItems = Object.entries(cfg.scenes ?? {}).map(([name, def]) => {
			const icon = def?.icon?.trim() || "◆";
			const shown = def?.description ? displaySceneDescription(name, def.description) : undefined;
			const desc = shown
				? active === name
					? `${t("current", "当前")} · ${shown}`
					: shown
				: active === name
					? t("current scene", "当前场景")
					: undefined;
			return { value: name, label: `${icon} ${name}`, description: desc };
		});

		// 组内补全：前缀形如 "info" / "info d"；场景精确同名时场景优先
		const groups = getCommandGroups();
		const groupMatch = p.match(new RegExp(`^(${groups.map((g) => g.name).join("|")})(?:\\s+(.*))?$`));
		if (groupMatch) {
			const exactScene = sceneItems.find((i) => i.value.toLowerCase() === groupMatch[1]);
			if (exactScene && !groupMatch[2]) return [exactScene];
			const g = groups.find((x) => x.name === groupMatch[1])!;
			const lit = (a: string) => a.replace(/[\[\]<>&|]/g, " ").split(/\s+/).filter((w) => /^[a-z]/.test(w));
			const subWords = (groupMatch[2] ?? "").trim().split(/\s+/).filter(Boolean);
			const items: Array<{ value: string; label: string; description?: string }> = [];
			for (const c of g.commands) {
				if (subWords.length === 0) {
					items.push({ value: `${g.name} ${c.name}`, label: `${g.name} ${c.name}`, description: c.description });
				} else if (subWords.length === 1) {
					// 单词：命令名前缀 或 参数字面量前缀（evolve a → auto）
					if (c.name.startsWith(subWords[0])) {
						items.push({ value: `${g.name} ${c.name}`, label: `${g.name} ${c.name}`, description: c.description });
					} else if (c.name === subWords[0]) {
						const argWord = lit(c.args ?? "").find((w) => w.startsWith(subWords[0]));
						if (argWord) items.push({ value: `${g.name} ${c.name} ${argWord}`, label: `${g.name} ${c.name} ${argWord}`, description: c.description });
					}
				} else if (c.name === subWords[0]) {
					// 两词：命令 + 参数字面量前缀
					const argWord = lit(c.args ?? "").find((w) => w.startsWith(subWords[1]));
					if (argWord) items.push({ value: `${g.name} ${c.name} ${argWord}`, label: `${g.name} ${c.name} ${argWord}`, description: c.description });
				}
			}
			return items.length ? items : null;
		}

		const items: Array<{ value: string; label: string; description?: string }> = [];

		// 场景名（前缀匹配）
		for (const item of sceneItems) {
			if (!p || item.value.toLowerCase().startsWith(p)) items.push(item);
		}

		// 热路径一级
		const hot: Array<[string, string]> = [
			["off", t("common layer only (scenes off)", "仅通用层（关闭场景）")],
			["status", t("active scene, effective resources, budget (--json)", "当前场景与生效资源、预算（--json）")],
			["undo", t("undo the last switch", "撤销上一次切换")],
			["help", t("grouped command overview", "分组命令总览")],
		];
		for (const [v, d] of hot) {
			if (!p || v.startsWith(p)) items.push({ value: v, label: v, description: d });
		}

		// 分组（一级短列表）
		for (const g of groups) {
			if (!p || g.name.startsWith(p)) {
				items.push({
					value: g.name,
					label: `${g.label} ${g.name}`,
					description: `${g.description} · ${g.commands.map((c) => c.name).join(" · ")}`,
				});
			}
		}

		// 旧平铺名 → 新位置（仅在有输入且命令名前缀命中时出现；旧名本身仍可直接使用）
		const legacy: Array<{ value: string; label: string; description?: string }> = [];
		if (p) {
			const words = p.split(/\s+/);
			const lit = (a: string) => a.replace(/[\[\]<>&|]/g, " ").split(/\s+/).filter((w) => /^[a-z]/.test(w));
			for (const g of groups) {
				for (const c of g.commands) {
					// 单词：doctor → info doctor；两词：evolve a → config evolve auto
					if (c.name.startsWith(p)) {
						legacy.push({
							value: `${g.name} ${c.name}`,
							label: `${c.name} ${t("(now", "（现为")} ${g.name} ${c.name})`,
							description: c.description,
						});
					} else if (words.length >= 2 && c.name === words[0]) {
						const argWord = lit(c.args ?? "").find((w) => w.startsWith(words[1]));
						if (argWord) {
							legacy.push({
								value: `${g.name} ${c.name} ${argWord}`,
								label: `${p} ${t("(now", "（现为")} ${g.name} ${c.name} ${argWord})`,
								description: c.description,
							});
						}
					}
				}
			}
		}

		const seen = new Set<string>();
		const dedup = [...items, ...legacy].filter((i) => {
			if (seen.has(i.value)) return false;
			seen.add(i.value);
			return true;
		});
		return dedup.length ? dedup : null;
	}

	/** 命令提示行（palette 一行可见）：动态拼入当前场景名清单，注册时求值 */
	function sceneCommandDescription(): string {
		let names: string[] = [];
		try {
			names = Object.keys(core.loadScenes().scenes ?? {});
		} catch { /* 配置不可读：降级为占位 */ }
		return t(
		`Switch scene (Tab after a space lists and completes): ${names.join("/") || "<name>"}`,
		`切换场景（空格后 Tab 列出并补全）：${names.join("/") || "<name>"}`,
	);
	}

	/**
	 * 解析全局标志（v0.19.5）：只认整词 token——`-g` 仅作首 token，`--global`
	 * 首尾均可。绝不触碰参数内部文本：旧实现的 replace 用非锚定正则剥 `-g`，
	 * 会把含 "-g" 的路径（如 …/cmd-gtk7mp/…）剥坏成 "…cmd tk7mp/…"（issue #51）。
	 */
	function parseScopeFlag(arg: string): [boolean, string] {
		const tokens = arg.split(/\s+/).filter(Boolean);
		let global = false;
		let rest = arg;
		if (tokens[0] === "--global" || tokens[0] === "-g") {
			global = true;
			rest = arg.slice(tokens[0].length).trim();
		} else if (tokens.length > 1 && tokens[tokens.length - 1] === "--global") {
			global = true;
			rest = arg.slice(0, arg.length - tokens[tokens.length - 1].length).trim();
		}
		return [global, rest];
	}

	const sceneCommand = {
		title: "场景切换",
		description: sceneCommandDescription(),
		getArgumentCompletions: sceneCompletions,
		handler: async (args: string, ctx: any) => {
			const [wantGlobal, parsedArg] = parseScopeFlag((args ?? "").trim());
			let arg = parsedArg;
			const scope: "user" | "project" = wantGlobal ? "user" : "project";

			// v0.19.2 命令分组：/scene info|config|registry|share <sub> → 改写为子命令路由。
			// 场景名优先于组名；旧的一级平铺命令保持为隐藏别名（直接落在下面的 if 链）。
			{
				const tokens = arg.split(/\s+/).filter(Boolean);
				const first = tokens[0];
				let isGroup = false;
				let isScene = false;
				let groups = getCommandGroups();
				try {
					isGroup = Boolean(first) && !core.loadScenes().scenes?.[first] && groups.some((g) => g.name === first);
					isScene = Boolean(first && core.loadScenes().scenes?.[first]);
				} catch { /* 配置不可读：按普通参数走 */ }
				if (isGroup && !isScene) {
					if (tokens.length === 1) {
						const g = groups.find((x) => x.name === first)!;
						const lines = g.commands.map(
							(c) => `  /scene ${g.name} ${c.name}${c.args ? ` ${c.args}` : ""} — ${c.description}`,
						);
						ctx.ui.notify(t(`/scene ${g.name} commands:`, `/scene ${g.name} 子命令：`) + "\n" + lines.join("\n"), "info");
						return;
					}
					arg = arg.slice(first.length).trim();
				}
			}

			// v0.19.7 --json 标志：从参数中剥离，供 status/measure 输出机器可读数据
			const jsonFlag = takeFlag(arg, "--json");
			const wantJson = jsonFlag.found;
			if (wantJson) arg = jsonFlag.rest;

			if (arg === "help") {
				const lines = getCommandGroups().map((g) => {
					const cmds = g.commands.map((c) => c.name + (c.args ? ` ${c.args}` : "")).join(" · ");
					return t(
						`/scene ${g.name} — ${cmds}`,
						`/scene ${g.name} — ${cmds}`,
					);
				});
				ctx.ui.notify(
					t(
						[
							"Level 1: /scene <name> · off · status · undo · help",
							"Groups (old flat names still work as aliases):",
							...lines.map((l) => `  ${l}`),
						].join("\n"),
						[
							"一级：/scene <场景名> · off · status · undo · help",
							"分组（旧的平铺命令仍可用）：",
							...lines.map((l) => `  ${l}`),
						].join("\n"),
					),
					"info",
				);
				return;
			}

			if (arg === "init" || arg.startsWith("init ")) {
				const minimal = /(?:^|\s)--minimal(?:\s|$)/.test(arg);
				const project = /(?:^|\s)--project(?:\s|$)/.test(arg);
				const created = core.scaffold({ minimal, project });
				const target = project ? core.paths.projectScenesFile : core.paths.scenesFile;
				const gitignoreHint =
					project && core.needsGitignoreHint()
						? t(
								"\nHint: this repo's .gitignore does not contain .pi/ — consider adding it so activation files stay out of git",
								"\n提示：当前仓库 .gitignore 未包含 .pi/，建议加入以避免激活文件污染 git",
							)
						: "";
				ctx.ui.notify(
					created.length
						? t(
								`Scaffolded ${project ? "project" : "global"} template${minimal ? " (minimal: common + office)" : ""}:\n${created.map((c) => `  · ${c}`).join("\n")}\nEdit ${target} to configure your scenes${gitignoreHint}`,
								`已生成${project ? "项目" : "全局"}模板${minimal ? "（minimal：common + office）" : ""}：\n${created.map((c) => `  · ${c}`).join("\n")}\n编辑 ${target} 配置你的场景${gitignoreHint}`,
							)
						: t(
								`${target} already exists, left untouched (use /scene presets to add new presets)${gitignoreHint}`,
								`${target} 已存在，未覆盖（用 /scene presets 补新预置）${gitignoreHint}`,
							),
					"info",
				);
				return;
			}

			const hasAnyScenes = fs.existsSync(core.paths.scenesFile) || fs.existsSync(core.paths.projectScenesFile);
			if (!hasAnyScenes) {
				const ok = await ctx.ui.confirm(
					t("No scenes.json found", "未找到 scenes.json"),
					t(
						`Scaffold a template?\nGlobal: ${core.paths.scenesFile}\nProject: ${core.paths.projectScenesFile} (/scene init --project)`,
						`是否生成模板？\n全局：${core.paths.scenesFile}\n项目：${core.paths.projectScenesFile}（/scene init --project）`,
					),
				);
				if (ok) {
					const created = core.scaffold();
					ctx.ui.notify(
						t(
							`Scaffolded:\n${created.map((c) => `  · ${c}`).join("\n")}\nEdit it, then /scene <name> to switch`,
							`已生成：\n${created.map((c) => `  · ${c}`).join("\n")}\n编辑后用 /scene <name> 切换`,
						),
						"info",
					);
				}
				return;
			}

			if (arg === "status") {
				const cfg = core.loadScenes();
				const active = core.effectiveActive();
				const payload = core.statusPayload(cfg, active, {
					tools: runtimeToolsForBudget(),
					model: modelBudgetContext(ctx),
				});
				if (wantJson) {
					emitJson(ctx, payload);
					return;
				}
				const icon = (n: string | null) => (n ? `${cfg.scenes?.[n]?.icon?.trim() || "◆"} ${n}` : t("(none)", "（无）"));
				const b = payload.budget;
				const lines = [
					...(payload.activeMissing
						? [
								t(
									`⚠️ Active scene "${payload.effectiveScene}" is not in scenes.json — showing the common layer`,
									`⚠️ 激活场景「${payload.effectiveScene}」不在 scenes.json 中——按仅通用层显示`,
								),
							]
						: []),
					t(
						`Project scene file: ${payload.projectSceneFile ?? "(none, global only)"}`,
						`项目场景文件：${payload.projectSceneFile ?? "（无，仅全局层）"}`,
					),
					t(
						`Project scene (${core.paths.projectDir}): ${icon(payload.projectScene)}`,
						`项目场景（${core.paths.projectDir}）：${icon(payload.projectScene)}`,
					),
					t(
						`Global scene (--global): ${payload.globalScene ? `${cfg.scenes?.[payload.globalScene]?.icon?.trim() || "◇"} ${payload.globalScene}` : "(none)"}`,
						`全局场景（--global）：${payload.globalScene ? `${cfg.scenes?.[payload.globalScene]?.icon?.trim() || "◇"} ${payload.globalScene}` : "（无）"}`,
					),
					t(
						`Effective scene: ${payload.effectiveScene ? icon(payload.effectiveScene) : "(none, common layer only)"}`,
						`生效场景：${payload.effectiveScene ? icon(payload.effectiveScene) : "（无，仅通用层）"}`,
					),
					t(
						`Packages (${payload.packages.length}): ${payload.packages.join(", ") || "—"}`,
						`生效 packages（${payload.packages.length}）：${payload.packages.join(", ") || "—"}`,
					),
					t(
						`Skills (${payload.skills.length}): ${payload.skills.join(", ") || "—"}`,
						`生效 skills（${payload.skills.length}）：${payload.skills.join(", ") || "—"}`,
					),
					t(
						`Prompt templates (${payload.prompts.length}, via resources_discover): ${payload.prompts.join(", ") || "—"}`,
						`生效 prompt 模板（${payload.prompts.length}，resources_discover 注入）：${payload.prompts.join(", ") || "—"}`,
					),
					t(
						`MCP servers (${payload.mcpServers.length}): ${payload.mcpServers.join(", ") || "—"}`,
						`生效 MCP servers（${payload.mcpServers.length}）：${payload.mcpServers.join(", ") || "—"}`,
					),
					budgetLine(b),
					b.packages.length
						? t(
								`Packages: ${b.packages
									.map(
										(p) =>
											`${p.spec}${p.version ? `@${p.version}` : ""}${p.installed ? "" : t(" (not installed)", "（未安装）")}${p.sizeBytes ? ` ${(p.sizeBytes / 1048576).toFixed(1)}MB` : ""}${p.shared ? ` [${t("shared", "共享")}]` : ""}${p.project ? ` [${t("project", "项目")}]` : ""}`,
									)
									.join(" · ")}`,
								`包重量：${b.packages
									.map(
										(p) =>
											`${p.spec}${p.version ? `@${p.version}` : ""}${p.installed ? "" : "（未安装）"}${p.sizeBytes ? ` ${(p.sizeBytes / 1048576).toFixed(1)}MB` : ""}${p.shared ? " [共享]" : ""}${p.project ? " [项目]" : ""}`,
									)
									.join(" · ")}`,
							)
						: t("Packages: —", "包重量：—"),
					t(
						`Available scenes: ${payload.availableScenes.join(", ") || "—"}`,
						`可用场景：${payload.availableScenes.join(", ") || "—"}`,
					),
				];
				if (payload.anchors.length > 0) {
					lines.push(
						t(
							`Asset anchors (zero-exposure, shared global cache): ${payload.anchors.join(", ")}`,
							`资产锚点（零暴露，全局缓存共享）：${payload.anchors.join(", ")}`,
						),
					);
				}
				if (payload.collisions.length > 0) {
					lines.push(
						t(
							`⚠️ same package, multiple spellings (first wins): ${payload.collisions.map((c) => `${c.id}(${c.entries.map((e) => e.spec).join("|")})`).join(", ")}`,
							`⚠️ 同包多种写法（已按首个生效）：${payload.collisions.map((c) => `${c.id}(${c.entries.map((e) => e.spec).join("|")})`).join("、")}`,
						),
					);
				}
				ctx.ui.notify(lines.join("\n"), "info");
				return;
			}

			if (arg.startsWith("import ") || arg === "import") {
				const rest = arg.replace(/^import\s*/, "").trim();
				if (!rest) {
					ctx.ui.notify(t("Usage: /scene import <file|dir|URL> [--as <name>] [--global]", "用法：/scene import <文件|目录|URL> [--as <场景名>] [--global]"), "error");
					return;
				}
				let src = rest.replace(/(?:^|\s)--project(?:\s|$)/g, " ").trim();
				let asName: string | undefined;
				const m = src.match(/--as\s+([^\s]+)/);
				if (m) {
					asName = m[1];
					src = src.replace(/--as\s+[^\s]+/, "").trim();
				}
				try {
					const r = await core.importScene(src, { scope: scope === "user" ? "global" : "project", name: asName });
					const lines = [
						t(
							`✅ Imported scene "${r.sceneName}" → ${r.scope === "project" ? "project" : "global"} layer (${r.kind})`,
							`✅ 已导入场景「${r.sceneName}」→ ${r.scope === "project" ? "项目层" : "全局层"}（${r.kind}）`,
						),
						t(`  · Scenes: ${r.scenes.join(", ")}`, `  · 场景：${r.scenes.join("、")}`),
						t(
							`  · Skill dirs: ${r.skillsCount} · Templates: ${r.promptsCount} · MCP: ${r.mcpServersCount}`,
							`  · 技能目录：${r.skillsCount} · 模板：${r.promptsCount} · MCP：${r.mcpServersCount}`,
						),
						r.secretPaths.length
							? t(
									`  ⚠️ plaintext secrets detected: ${r.secretPaths.join(", ")} (move them to \${ENV} placeholders)`,
									`  ⚠️ 检测到明文密钥：${r.secretPaths.join("、")}（建议改用 \${ENV} 占位）`,
								)
							: "",
						r.warnings.length ? `  ⚠️ ${r.warnings.join("；")}` : "",
						t(`👉 /scene ${r.sceneName} to switch`, `👉 /scene ${r.sceneName} 切换`),
					].filter(Boolean);
					ctx.ui.notify(lines.join("\n"), "info");
				} catch (err: any) {
					ctx.ui.notify(t(`Import failed: ${err?.message || String(err)}`, `导入失败：${err?.message || String(err)}`), "error");
				}
				return;
			}

			if (arg.startsWith("export ") || arg === "export") {
				const rest = arg.replace(/^export\s*/, "").trim();
				if (!rest) {
					ctx.ui.notify(t("Usage: /scene export <scene> [--format json|dir|claude] [--out <path>]", "用法：/scene export <场景名> [--format json|dir|claude] [--out <路径>]"), "error");
					return;
				}
				const parts = rest.split(/\s+/);
				const name = parts[0];
				let format = "json";
				let out: string | undefined;
				const fi = parts.indexOf("--format");
				if (fi >= 0 && parts[fi + 1]) format = parts[fi + 1];
				const oi = parts.indexOf("--out");
				if (oi >= 0 && parts[oi + 1]) out = parts[oi + 1];
				if (!["json", "dir", "claude"].includes(format)) {
					ctx.ui.notify(t(`Unsupported format: ${format} (json|dir|claude)`, `不支持的格式：${format}（json|dir|claude）`), "error");
					return;
				}
				try {
					const r = core.exportScene(name, format as "json" | "dir" | "claude", out);
					ctx.ui.notify(
						t(
							`Exported "${r.name}" → ${r.outPath} (${r.format}, ${r.files} file(s))${r.warnings.length ? `\n⚠️ ${r.warnings.join("; ")}` : ""}`,
							`已导出「${r.name}」→ ${r.outPath}（${r.format}，${r.files} 个文件）${r.warnings.length ? `\n⚠️ ${r.warnings.join("；")}` : ""}`,
						),
						"info",
					);
				} catch (err: any) {
					ctx.ui.notify(t(`Export failed: ${err?.message || String(err)}`, `导出失败：${err?.message || String(err)}`), "error");
				}
				return;
			}

			if (arg === "update-assets") {
				const r = core.syncVendoredAssets();
				const total = r.added.length + r.updated.length + r.conflicts.length + r.removed.length + r.baselineRepaired.length;
				if (total === 0) {
					ctx.ui.notify(t("Preset assets are up to date (nothing added/updated/conflicted)", "预置资产已是最新（无新增/更新/冲突）"), "info");
					return;
				}
				const lines = [
					t(`Preset asset sync (package assets → ~/.pi/agent/scenes/):`, `预置资产同步（包内 assets → ~/.pi/agent/scenes/）：`),
					r.added.length ? t(`  + added ${r.added.length}: ${r.added.join(", ")}`, `  + 新增 ${r.added.length}：${r.added.join("、")}`) : "",
					r.updated.length ? t(`  ↻ updated ${r.updated.length} (unmodified, followed the new package version): ${r.updated.join(", ")}`, `  ↻ 更新 ${r.updated.length}（你未修改，已跟随包新版）：${r.updated.join("、")}`) : "",
					r.conflicts.length ? t(`  ⚠️ conflicts ${r.conflicts.length} (you edited them; kept yours): ${r.conflicts.join(", ")}`, `  ⚠️ 冲突 ${r.conflicts.length}（你改过，保留你的版本）：${r.conflicts.join("、")}`) : "",
					r.removed.length ? t(`  ✂️ removed upstream ${r.removed.length} (kept locally): ${r.removed.join(", ")}`, `  ✂️ 包内已移除 ${r.removed.length}（本地保留未删）：${r.removed.join("、")}`) : "",
					r.baselineRepaired.length ? t(`  ∿ baselines recorded ${r.baselineRepaired.length} (first fingerprint pass)`, `  ∿ 补录基线 ${r.baselineRepaired.length}（首次纳入指纹管理）`) : "",
				].filter(Boolean);
				if (r.updated.length > 0) lines.push(t("Templates/skills updated; takes effect after /reload", "已更新模板/skill，/reload 后生效"));
				ctx.ui.notify(lines.join("\n"), "info");
				return;
			}

			if (arg === "doctor") {
				const findings = core.diagnose(core.loadScenes());
				if (findings.length === 0) {
					ctx.ui.notify(t("✅ Doctor: configuration and state look good", "✅ 体检通过：配置与状态未发现问题"), "info");
					return;
				}
				const mark = (s: string) => (s === "error" ? "✖" : s === "warning" ? "⚠️" : "·");
				const lines = findings.map(
					(f) => `${mark(f.severity)} [${f.code}] ${f.message}${f.fix ? `\n    → ${f.fix}` : ""}`,
				);
				const errors = findings.filter((f) => f.severity === "error").length;
				ctx.ui.notify(
					t(
						`Scene doctor (${findings.length} finding(s), ${errors} error(s)):\n${lines.join("\n")}`,
						`场景体检（${findings.length} 项，${errors} 个错误）：\n${lines.join("\n")}`,
					),
					errors > 0 ? "error" : "info",
				);
				return;
			}

			if (arg === "diff" || arg.startsWith("diff ")) {
				const targetName = arg.replace(/^diff\s*/, "").trim() || null;
				const cfg = core.loadScenes();
				if (targetName && !cfg.scenes?.[targetName]) {
					ctx.ui.notify(
						t(
							`Scene not found: ${targetName} (available: ${Object.keys(cfg.scenes ?? {}).join(", ") || "none"})`,
							`场景不存在：${targetName}（可用：${Object.keys(cfg.scenes ?? {}).join(", ") || "无"}）`,
						),
						"error",
					);
					return;
				}
				const active = core.effectiveActive();
				const d = core.diffTarget(active, targetName, cfg);
				const fmt = (label: string, items: string[]) =>
					items.length ? `  ${label}：${items.join("、")}` : "";
				const lines = [
					t(
						`Switch preview: ${active ?? t("common layer only", "仅通用层")} → ${targetName ?? t("common layer only", "仅通用层")}`,
						`切换预览：${active ?? "仅通用层"} → ${targetName ?? "仅通用层"}`,
					),
					fmt("+ packages", d.added.packages.map(specOf)),
					fmt("- packages", d.removed.packages.map(specOf)),
					fmt("+ skills", d.added.skills),
					fmt("- skills", d.removed.skills),
					fmt("+ prompts", d.added.prompts),
					fmt("- prompts", d.removed.prompts),
					fmt("+ mcp", d.added.mcpServers),
					fmt("- mcp", d.removed.mcpServers),
					d.sharedPackages.length
						? t(
								`  ⚠️ shared global extensions (concurrent projects will swap them): ${d.sharedPackages.map(specOf).join(", ")}`,
								`  ⚠️ 共享全局扩展（多项目并行会互换）：${d.sharedPackages.map(specOf).join("、")}`,
							)
						: "",
				].filter(Boolean);
				ctx.ui.notify(lines.join("\n"), "info");
				return;
			}

			if (arg === "search" || arg.startsWith("search ")) {
				const query = arg.replace(/^search\s*/, "").trim() || null;
				const cfg = core.loadScenes();
				ctx.ui.notify(t("Searching registries…", "正在搜索注册表…"), "info");
				const { results, errors } = await core.searchRegistry(cfg, query, (globalThis as any).fetch?.bind(globalThis));
				const lines: string[] = [];
				const DEFAULT_REGISTRY = "Feng-H/pi-scenes-presets";
				for (const { entry, registry } of results.slice(0, 15)) {
					const icon = entry.icon ? `${entry.icon} ` : "";
					const addRef = entry.ref ? `#${entry.ref}` : "";
					const addPath = entry.path ? `/tree/${entry.ref || "main"}/${entry.path}` : "";
					const builtIn = entry.builtin
						? t(` (built-in → /scene ${entry.name})`, `（内置 → /scene ${entry.name}）`)
						: t(` → /scene add ${entry.source}${addRef}${addPath}`, ` → /scene add ${entry.source}${addRef}${addPath}`);
					const from = registry !== DEFAULT_REGISTRY ? t(` [from ${registry}]`, `（来自 ${registry}）`) : "";
					lines.push(`${icon}${entry.name} — ${entry.description ?? ""}${builtIn}${from}`);
				}
				if (results.length === 0 && errors.length === 0) {
					lines.push(t("No matching presets", "没有匹配的预置场景"));
				}
				for (const e of errors) lines.push(`⚠️ ${e}`);
				ctx.ui.notify(
					t(`Registry search${query ? `: "${query}"` : ""} — ${results.length} result(s)`, `注册表搜索${query ? `：“${query}”` : ""} — ${results.length} 条结果`),
					errors.length && results.length === 0 ? "error" : "info",
				);
				if (lines.length) ctx.ui.notify(lines.join("\n"), errors.length && results.length === 0 ? "error" : "info");
				return;
			}

			if (arg === "add" || arg.startsWith("add ")) {
				const rest = arg.replace(/^add\s*/, "").trim();
				if (!rest) {
					ctx.ui.notify(t("Usage: /scene add <owner/repo[#ref]> [--as <name>] [--global]", "用法：/scene add <owner/repo[#ref]> [--as <名称>] [--global]"), "error");
					return;
				}
				let src = rest.replace(/(?:^|\s)--project(?:\s|$)/g, " ").trim();
				let asName: string | undefined;
				const m = src.match(/--as\s+([^\s]+)/);
				if (m) {
					asName = m[1];
					src = src.replace(/--as\s+[^\s]+/, "").trim();
				}
				ctx.ui.notify(t(`Fetching ${src}…`, `正在获取 ${src}…`), "info");
				try {
					const r = await core.addFromRepo(src, {
						scope: scope === "user" ? "global" : "project",
						name: asName,
					});
					const lines = [
						t(
							`✅ Installed scene "${r.sceneName}" → ${r.scope === "project" ? "project" : "global"} layer`,
							`✅ 已安装场景「${r.sceneName}」→ ${r.scope === "project" ? "项目层" : "全局层"}`,
						),
						t(`  · Scenes: ${r.scenes.join(", ")}`, `  · 场景：${r.scenes.join("、")}`),
						t(
							`  · Skill dirs: ${r.skillsCount} · Templates: ${r.promptsCount} · MCP: ${r.mcpServersCount}`,
							`  · 技能目录：${r.skillsCount} · 模板：${r.promptsCount} · MCP：${r.mcpServersCount}`,
						),
						r.secretPaths.length
							? t(
									`  ⚠️ plaintext secrets detected: ${r.secretPaths.join(", ")} (move them to \${ENV} placeholders)`,
									`  ⚠️ 检测到明文密钥：${r.secretPaths.join("、")}（建议改用 \${ENV} 占位）`,
								)
							: "",
						t(`👉 /scene ${r.sceneName} to switch`, `👉 /scene ${r.sceneName} 切换`),
					].filter(Boolean);
					ctx.ui.notify(lines.join("\n"), "info");
				} catch (err: any) {
					ctx.ui.notify(t(`Install failed: ${err?.message || String(err)}`, `安装失败：${err?.message || String(err)}`), "error");
				}
				return;
			}

			if (arg === "lock") {
				const cfg = core.loadScenes();
				const r = core.writeLock(cfg);
				ctx.ui.notify(
					t(`Wrote lock file: ${r.path}\n${Object.keys(r.lock.packages).length} package(s)`, `已写入锁文件：${r.path}\n${Object.keys(r.lock.packages).length} 个包`),
					"info",
				);
				return;
			}

			if (arg === "measure" || arg.startsWith("measure ")) {
				const target = arg.replace(/^measure\s*/, "").trim() || null;
				const cfg = core.loadScenes();
				if (target && !cfg.scenes?.[target]) {
					ctx.ui.notify(t(`Scene not found: ${target}`, `场景不存在：${target}`), "error");
					return;
				}
				const current = core.effectiveActive();
				const payload = core.measurePayload(current, target, cfg, {
					tools: runtimeToolsForBudget(),
					model: modelBudgetContext(ctx),
				});
				if (wantJson) {
					emitJson(ctx, payload);
					return;
				}
				const pct = payload.delta.percent === null ? "" : ` (${payload.delta.percent >= 0 ? "+" : ""}${payload.delta.percent}%)`;
				const cur = payload.current;
				const nxt = payload.target;
				const stale = [
					...(payload.currentMissing
						? [t(`⚠️ current scene "${current}" is not in scenes.json — compared as common layer`, `⚠️ 当前场景「${current}」不在 scenes.json 中——按仅通用层对比`)]
						: []),
					...(payload.targetMissing
						? [t(`⚠️ target scene "${target}" is not in scenes.json`, `⚠️ 目标场景「${target}」不在 scenes.json 中`)]
						: []),
				];
				ctx.ui.notify(
					t(
						[
							...stale,
							`Current: ${current ?? "common layer only"} ${budgetLine(cur)}`,
							`Target: ${target ?? "common layer only"} ${budgetLine(nxt)}`,
							`Delta: ${signOf(payload.delta.tokens)}${core.formatTokens(Math.abs(payload.delta.tokens))} tokens${pct} · tools ${signOf(payload.delta.tools)}${Math.abs(payload.delta.tools)}`,
							"(CJK-aware estimate; tools prefer the runtime registry)",
						].join("\n"),
						[
							...stale,
							`当前：${current ?? "仅通用层"} ${budgetLine(cur)}`,
							`目标：${target ?? "仅通用层"} ${budgetLine(nxt)}`,
							`差值：${signOf(payload.delta.tokens)}${core.formatTokens(Math.abs(payload.delta.tokens))} tokens${pct} · tools ${signOf(payload.delta.tools)}${Math.abs(payload.delta.tools)}`,
							"（中文按 1 token/字估算；tools 优先用运行时注册表）",
						].join("\n"),
					),
					"info",
				);
				return;
			}

			if (arg === "history") {
				const h = core.switchHistory();
				if (h.length === 0) {
					ctx.ui.notify(t("No switch history yet", "还没有切换历史"), "info");
					return;
				}
				const lines = h
					.slice(-10)
					.reverse()
					.map((r) =>
						t(
							`${r.at.slice(0, 19).replace("T", " ")}  ${r.from ?? "common only"} → ${r.to ?? "common only"} (${r.scope === "project" ? "project" : "global"})`,
							`${r.at.slice(0, 19).replace("T", " ")}  ${r.from ?? "仅通用层"} → ${r.to ?? "仅通用层"}（${r.scope === "project" ? "项目" : "全局"}）`,
						),
					);
				ctx.ui.notify(lines.join("\n"), "info");
				return;
			}

			if (arg === "undo") {
				const last = core.lastSwitch();
				if (!last) {
					ctx.ui.notify(t("Nothing to undo", "没有可撤销的切换"), "info");
					return;
				}
				await doSwitch(ctx, last.from, last.fromScope ?? last.scope);
				return;
			}

			if (arg === "stats") {
				await showStats(ctx);
				return;
			}

			if (arg === "evolve auto") {
				const usage = core.loadUsage();
				usage.autoEvolve = !usage.autoEvolve;
				core.saveUsage(usage);
				ctx.ui.notify(
						usage.autoEvolve
							? t(
									"Auto-evolve on: absorb/retire proposals apply at session end (common and command-only packages are protected; changes take effect on the next reload)",
									"自动进化已开启：会话结束自动应用吸收/淘汰（不动 common 与无工具信号的包；变更下次重载生效）",
								)
							: t("Auto-evolve off", "自动进化已关闭"),
					"info",
				);
				return;
			}

			if (arg === "evolve") {
				await runEvolve(ctx);
				return;
			}

			if (arg === "lang" || arg.startsWith("lang ")) {
				const sub = arg.replace(/^lang\s*/, "").trim().toLowerCase();
				const current = getLanguage();
				if (!sub) {
					ctx.ui.notify(
						t(
							`UI language: ${current === "zh" ? "Chinese" : "English"}\nUsage: /scene config lang en|zh (persisted in scenes.json; overrides PI_SCENES_LANG)`,
							`界面语言：${current === "zh" ? "中文" : "English"}\n用法：/scene config lang en|zh（持久化到 scenes.json，优先于 PI_SCENES_LANG）`,
						),
						"info",
					);
					return;
				}
				const next: "en" | "zh" | null =
					sub === "en" || sub === "en-US" || sub === "english" ? "en" : sub === "zh" || sub === "zh-CN" || sub === "中文" ? "zh" : null;
				if (!next) {
					ctx.ui.notify(t(`Unsupported language: ${sub} (use en | zh)`, `不支持的语言：${sub}（可用 en | zh）`), "error");
					return;
				}
				setLanguage(next);
				// #43 教训：全新安装（无 scenes.json）只切内存语言，不写文件——
				// 否则会造出假配置，触发 migratePresets 注入 code-poteto
				if (fs.existsSync(core.paths.scenesFile)) {
					const raw = core.loadRawGlobal();
					backupScenes();
					core.saveScenes({ ...raw, lang: next });
				}
				ctx.ui.notify(
					t(
						fs.existsSync(core.paths.scenesFile)
							? `UI language switched to English (persisted in ${core.paths.scenesFile}; overrides PI_SCENES_LANG)`
							: `UI language switched to English for this session (no scenes.json yet — run /scene init to persist)`,
						fs.existsSync(core.paths.scenesFile)
							? `界面语言已切换为中文（持久化到 ${core.paths.scenesFile}，优先于 PI_SCENES_LANG）`
							: `界面语言本次会话已切换为中文（尚无 scenes.json——运行 /scene init 后再持久化）`,
					),
					"info",
				);
				return;
			}

			if (arg === "suggest" || arg.startsWith("suggest ")) {
				const sub = arg.replace(/^suggest\s*/, "").trim();
				if (sub === "on" || sub === "off") {
					// 全局偏好只写全局层，避免把项目场景复制进全局
					const cfgNow = core.loadRawGlobal();
					backupScenes();
					core.saveScenes({ ...cfgNow, suggest: { ...(cfgNow.suggest ?? {}), enabled: sub === "on" } });
				}
				const enabled = core.suggestEnabled(core.loadScenes());
				ctx.ui.notify(
					t(
						`Scene suggestions: ${enabled ? "on" : "off"}\nWith no scene active, session start (project history) or your first message (keyword match) shows one non-blocking hint; 3 ignored hints in a row cool down until you switch`,
						`场景意图提示：${enabled ? "开" : "关"}\n无激活场景时，会话启动（项目历史）或首条消息（关键词命中）→ 非阻塞提示一次；连续忽略 3 次自动冷却，切换场景后重置`,
					),
					"info",
				);
				return;
			}

			if (arg === "presets") {
				const cfg = core.loadScenes();
				const missing = core.missingPresets(cfg);
				if (missing.length === 0) {
					ctx.ui.notify(t("All presets are present; nothing to merge", "预置场景已齐全，无需合并"), "info");
					return;
				}
				const ok = await ctx.ui.confirm(
					t("New presets available", "新增预置场景"),
					t(
						`These presets are not in your config:\n${missing.map((n) => `  · ${n}`).join("\n")}\n\nAdd them? (missing ones only — existing definitions are never overwritten)`,
						`以下预置场景不在你的配置里：\n${missing.map((n) => `  · ${n}`).join("\n")}\n\n加入吗？（只补缺失，绝不覆盖已有定义）`,
					),
				);
				if (!ok) return;
				const raw = core.loadRawGlobal();
				const { cfg: next, added } = core.mergePresets(raw, missing);
				if (added.length === 0) {
					ctx.ui.notify(t("No presets to add", "没有可加入的预置场景"), "info");
					return;
				}
				backupScenes();
				core.saveScenes(next);
				core.scaffold(); // 建目录 + 同步 vendored 资产；不覆盖 scenes.json
				ctx.ui.notify(t(`Added presets: ${added.join(", ")} (takes effect after /reload)`, `已加入预置：${added.join("、")}（/reload 后生效）`), "info");
				return;
			}

			if (arg === "off" || arg === "none") {
				// off 无论何种 scope 都摘两层（用户意图 = 全部关掉）；资产锚点保留
				await doSwitch(ctx, null, scope);
				return;
			}

			if (arg === "migrate") {
				const user = core.loadUserState();
				if (!user.active) {
					ctx.ui.notify(t("No ≤0.6 legacy global scene to migrate", "没有 ≤0.6 遗留的全局场景，无需迁移"), "info");
				return;
				}
				const ok = await ctx.ui.confirm(
					t("Migrate the global scene to this project", "迁移全局场景为项目场景"),
					t(
						`Global scene "${user.active}" detected (≤0.6 mode, every directory).\nConvert it to this directory's project scene?\n· Assets (packages and clones) stay shared globally\n· Activation entries move to ${core.paths.projectSettingsFile}`,
						`检测到全局场景「${user.active}」（≤0.6 模式，所有目录生效）。\n转为当前目录的项目场景？\n· 资产（包与克隆）不动，仍在全局共享\n· 激活条目移到 ${core.paths.projectSettingsFile}`,
					),
				);
				if (!ok) return;
				await doSwitch(ctx, user.active, "project");
				return;
			}

			if (arg) {
				await doSwitch(ctx, arg, scope);
				return;
			}

			// 无参数：选择器（默认项目级；● 当前项目场景 / ◐ 当前全局场景 / ○ 未激活）
			const cfg = core.loadScenes();
			const projActive = core.loadProjectState().active;
			const userActive = core.loadUserState().active;
			const active = projActive ?? userActive;
			const names = Object.keys(cfg.scenes ?? {});
			if (names.length === 0) {
				ctx.ui.notify(t(`No scenes defined yet — edit ${core.paths.scenesFile}`, `scenes.json 里还没有定义场景，编辑 ${core.paths.scenesFile}`), "info");
				return;
			}
			// 选择器条目同步显示场景 icon（label→name 映射解析，免字符串切片）
			const labelToName = new Map<string, string>();
			const items: string[] = names.map((n) => {
				const d = cfg.scenes![n]?.description ? displaySceneDescription(n, cfg.scenes![n]!.description!) : "";
				const icon = cfg.scenes![n]?.icon?.trim() || "◆";
				const cur = projActive === n ? "●" : userActive === n ? "◐" : "○";
				const layer = projActive === n ? " [项目]" : userActive === n ? " [全局]" : "";
				const label = `${cur} ${icon} ${n}${d ? ` · ${d}` : ""}${layer}`;
				labelToName.set(label, n);
				return label;
			});
			const extra = [PICKER_OFF + (active === null ? "  [当前]" : ""), PICKER_CANCEL];
			const choice = await ctx.ui.select(
				t(`Switch scene (writes ${core.paths.projectSettingsFile})`, `切换场景（写入 ${core.paths.projectSettingsFile}）`),
				[...items, ...extra],
			);
			if (!choice || choice === PICKER_CANCEL) return;
			if (choice.startsWith(PICKER_OFF)) {
				if (active === null) {
					ctx.ui.notify(t("Already on the common layer only", "当前已是仅通用层"), "info");
					return;
				}
				await doSwitch(ctx, null, "project");
				return;
			}
			// label → 场景名（含 icon/描述的完整条目作为 key，避免解析歧义）
			const name = labelToName.get(choice);
			if (!name) return;
			if (active === name && projActive === name) {
				ctx.ui.notify(t(`Already in project scene "${name}"`, `当前已在项目场景「${name}」`), "info");
				return;
			}
			await doSwitch(ctx, name, "project");
		},
	};

	pi.registerCommand("scene", sceneCommand);

	// ── v0.2：用量采集与自进化 ──────────────────────────────

	let toolMapCache: { at: number; value: { tools: Map<string, string>; commands: Map<string, string> } } | null = null;
	// v0.16：运行时工具注册表归因（比静态扫描可靠；静态扫描仅作 command/降级兜底）
	let runtimeToolMap: Map<string, string> | null = null;
	/** v0.19.7 从 ctx.model 提取预算上下文（缺失字段不传） */
	function modelBudgetContext(ctx: any): ModelBudgetContext | undefined {
		const m = ctx?.model;
		if (!m) return undefined;
		return {
			contextWindow: typeof m.contextWindow === "number" ? m.contextWindow : undefined,
			inputCostPerMillion: typeof m?.cost?.input === "number" ? m.cost.input : undefined,
		};
	}

	/** 整词 flag 剥离（#51 教训：绝不触碰参数内部文本） */
	function takeFlag(input: string, flag: string): { rest: string; found: boolean } {
		const tokens = input.split(/\s+/).filter(Boolean);
		if (!tokens.includes(flag)) return { rest: input, found: false };
		return { rest: input.replace(new RegExp(`(?:^|\\s)${flag}(?:\\s|$)`, "g"), " ").trim(), found: true };
	}

	/** v0.19.7 --json 输出：非 TUI 模式写 stdout，TUI 给一行可复制通知 */
	function emitJson(ctx: any, payload: unknown): void {
		const text = JSON.stringify(payload);
		const mode = ctx?.mode;
		if (mode === "print" || mode === "rpc" || mode === "json") {
			console.log(text);
			return;
		}
		ctx.ui.notify(text, "info");
	}

	/** v0.19.7 预算行（含上下文占比与每轮成本，human 输出用） */
	function budgetLine(
		b: Pick<BudgetPayload, "totalTokens" | "skillTokens" | "promptTokens" | "toolTokens" | "approximate" | "contextPercent" | "costPerTurn">,
	): string {
		const pct = core.formatPercent(b.contextPercent);
		const cost = core.formatCost(b.costPerTurn);
		const extra = [pct ? t(`≈${pct} of context`, `≈${pct} 上下文`) : "", cost ? t(`≈${cost}/turn`, `≈${cost}/轮`) : ""]
			.filter(Boolean)
			.join(" · ");
		return t(
			`Estimated prompt tokens: ~${core.formatTokens(b.totalTokens)} (skills ~${core.formatTokens(b.skillTokens)} · prompts ~${core.formatTokens(b.promptTokens)} · tools ~${core.formatTokens(b.toolTokens)}${b.approximate ? ", tools estimated statically" : ""})${extra ? ` · ${extra}` : ""}`,
			`估算 prompt tokens：~${core.formatTokens(b.totalTokens)}（skills ~${core.formatTokens(b.skillTokens)} · prompts ~${core.formatTokens(b.promptTokens)} · tools ~${core.formatTokens(b.toolTokens)}${b.approximate ? "，tools 静态估算" : ""}）${extra ? ` · ${extra}` : ""}`,
		);
	}

	function getRuntimeToolMap(): Map<string, string> {
		if (runtimeToolMap) return runtimeToolMap;
		runtimeToolMap = new Map();
		for (const t of runtimeToolsForBudget()) {
			if (!t.sourcePath) continue;
			const pkg = core.toolSourcePackage(t.sourcePath);
			if (pkg) runtimeToolMap.set(t.name, pkg);
		}
		return runtimeToolMap;
	}
	/** v0.18 预算估算用：把运行时工具元数据传给 core */
	function runtimeToolsForBudget(): ToolMeta[] {
		try {
			return ((pi as any).getAllTools?.() ?? [])
				.map((t: any) => ({
					name: String(t?.name ?? ""),
					description: t?.description,
					parameters: t?.parameters,
					sourcePath: t?.sourceInfo?.path,
				}))
				.filter((t: ToolMeta) => t.name.length > 0);
		} catch {
			return [];
		}
	}

	function getToolMap() {
		if (toolMapCache && Date.now() - toolMapCache.at < 5 * 60_000) return toolMapCache.value;
		const value = core.buildToolMap();
		toolMapCache = { at: Date.now(), value };
		return value;
	}

	function hasToolsForTarget(): Set<string> {
		const cfg = core.loadScenes();
		const target = core.computeTarget(core.effectiveActive(), cfg);
		const owners = new Set(getToolMap().tools.values());
		const owns = (id: string) => [...owners].some((o) => o === id || o.startsWith(id + "/"));
		return new Set(target.packages.filter((e) => packageIdentity(e).some(owns)).map((e) => canonical(e)));
	}

	function backupScenes(): void {
		for (const f of [core.paths.scenesFile, core.paths.projectScenesFile]) {
			try {
				if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.scenes-bak`);
			} catch { /* 备份失败不阻断主流程 */ }
		}
	}

	function buildStatsLines(): string[] {
		const s = core.statsSnapshot();
		const lines: string[] = [];
		lines.push(
			t(
				`Effective scene: ${s.active ?? "common only"} · auto-evolve: ${s.autoEvolve ? "on" : "off"} · hint cooldown: ${s.cooldown}/3`,
				`生效场景：${s.active ?? "仅通用层"} · 自动进化：${s.autoEvolve ? "on" : "off"} · 提示冷却：${s.cooldown}/3`,
			),
		);
		lines.push("");
		lines.push(t("Scene sessions:", "场景会话："));
		if (!s.scenes.length) lines.push("  —");
		for (const [name, v] of s.scenes.slice(0, 8)) {
			lines.push(
				t(
					`  ${name.padEnd(22)} ${String(v.sessions).padStart(3)}x  last ${v.lastActive.slice(0, 10)}`,
					`  ${name.padEnd(22)} ${String(v.sessions).padStart(3)} 次  最近 ${v.lastActive.slice(0, 10)}`,
				),
			);
		}
		lines.push("");
		lines.push(t("Top resources:", "资源调用 Top："));
		if (!s.resources.length) lines.push("  —");
		for (const r of s.resources.slice(0, 10)) {
			lines.push(
				t(
					`  ${r.label.padEnd(28)} ${String(r.toolCalls).padStart(4)}x${r.absentStreak ? `  idle ${r.absentStreak}` : ""}`,
					`  ${r.label.padEnd(28)} ${String(r.toolCalls).padStart(4)} 次${r.absentStreak ? `  连续未用 ${r.absentStreak}` : ""}`,
				),
			);
		}
		lines.push("");
		lines.push(t("Reflections:", "反思命中："));
		if (!s.reflection.length) lines.push("  —");
		for (const r of s.reflection.slice(0, 10)) {
			const total = r.useful + r.unused;
			const rate = total ? Math.round((r.useful / total) * 100) : 0;
			lines.push(t(`  ${r.label.padEnd(28)} ✓${r.useful} / ✗${r.unused} (${rate}%)`, `  ${r.label.padEnd(28)} ✓${r.useful} / ✗${r.unused}（${rate}%）`));
		}
		lines.push("");
		lines.push(t("Unmanaged observations:", "未纳管观察："));
		if (!s.unmanaged.length) lines.push("  —");
		for (const u of s.unmanaged.slice(0, 8)) {
			lines.push(`  ${u.label.padEnd(28)} ×${u.count}${u.scenes.length ? ` (${u.scenes.join("/")})` : ""}`);
		}
		lines.push("");
		lines.push(t("Recent switches:", "最近切换："));
		if (!s.history.length) lines.push("  —");
		for (const h of s.history.slice(-6).reverse()) {
			lines.push(t(`  ${h.at.slice(0, 19).replace("T", " ")}  ${h.from ?? "common"} → ${h.to ?? "common"}`, `  ${h.at.slice(0, 19).replace("T", " ")}  ${h.from ?? "通用层"} → ${h.to ?? "通用层"}`));
		}
		return lines;
	}

	/** v0.18 stats TUI：可滚动面板；TUI 不可用时返回 false 由调用方降级 */
	async function showStatsTui(ctx: any, lines: string[]): Promise<boolean> {
		let truncateToWidth: (s: string, w: number) => string = (s) => s;
		try {
			const mod: any = await import("@earendil-works/pi-tui");
			if (typeof mod.truncateToWidth === "function") truncateToWidth = mod.truncateToWidth;
		} catch { /* 无 TUI 包：不截断 */ }
		try {
			await ctx.ui.custom((tui: any, theme: any, keybindings: any, done: (v?: unknown) => void) => {
				const viewport = 18;
				let offset = 0;
				let cached: string[] | undefined;
				let cachedWidth: number | undefined;
				const invalidate = () => {
					cached = undefined;
					cachedWidth = undefined;
				};
				return {
					render(width: number): string[] {
						if (cached && cachedWidth === width) return cached;
						cachedWidth = width;
						const max = Math.max(0, lines.length - viewport);
						offset = Math.min(offset, max);
						const slice = lines.slice(offset, offset + viewport);
						cached = [
							theme.fg("accent", "pi-scenes stats"),
							...slice.map((l) => truncateToWidth(l, width)),
							theme.fg(
								"dim",
								`↑/↓ 滚动 · q 关闭 · ${Math.min(offset + 1, lines.length)}-${Math.min(offset + viewport, lines.length)}/${lines.length}`,
							),
						];
						return cached;
					},
					handleInput(data: string): void {
						if (keybindings.matches(data, "tui.select.up")) offset = Math.max(0, offset - 1);
						else if (keybindings.matches(data, "tui.select.down"))
							offset = Math.min(Math.max(0, lines.length - viewport), offset + 1);
						else if (data === "q" || keybindings.matches(data, "tui.select.cancel")) {
							done(undefined);
							return;
						} else return;
						invalidate();
						tui.requestRender();
					},
					invalidate,
				};
			});
			return true;
		} catch {
			return false;
		}
	}

	async function showStats(ctx: any): Promise<void> {
		const lines = buildStatsLines();
		if (typeof ctx?.ui?.custom === "function") {
			const ok = await showStatsTui(ctx, lines);
			if (ok) return;
		}
		ctx.ui.notify(lines.join("\n"), "info");
	}

	async function runEvolve(ctx: any): Promise<void> {
		const cfg = core.loadScenes();
		const usage = core.loadUsage();
		const proposals = computeProposals(cfg, usage, { hasTools: hasToolsForTarget() });
		if (proposals.length === 0) {
			ctx.ui.notify(t("No evolution proposals yet (still observing — see /scene stats)", "暂无进化提案（观察积累中，用 /scene stats 查看用量）"), "info");
			return;
		}
		const accepted: Proposal[] = [];
		for (const p of proposals) {
			const head =
				p.kind === "absorb"
					? t(`absorb: scenes.${p.scene}.packages += ${specOf(p.entry)}`, `吸收：scenes.${p.scene}.packages += ${specOf(p.entry)}`)
					: t(
							`retire: scenes.${p.scene}.${p.skillPath ? "skills" : "packages"} -= ${p.label}`,
							`淘汰：scenes.${p.scene}.${p.skillPath ? "skills" : "packages"} -= ${p.label}`,
						);
			const ok = await ctx.ui.confirm(
				t("Scene evolution proposal", "场景进化提案"),
				t(`${head}\nReason: ${p.reason}\n\nApply this one?`, `${head}\n依据：${p.reason}\n\n应用这条吗？`),
			);
			if (ok) accepted.push(p);
		}
		if (!accepted.length) {
			ctx.ui.notify(t("Cancelled (no changes were made)", "已取消（未做任何修改）"), "info");
			return;
		}
		const next = applyProposals(cfg, accepted);
		backupScenes();
		for (const scene of new Set(accepted.map((p) => p.scene))) {
			const def = next.scenes?.[scene];
			if (def) core.persistScene(scene, def);
		}
		const active = core.effectiveActive();
		try {
			core.applyToSettings(core.computeTarget(active, next), active, undefined, core.effectiveScope());
		} catch (err: any) {
			core.logError("evolve", err);
			ctx.ui.notify(
				t(
					`Failed to apply proposals and rolled back: ${err?.message ?? String(err)}\nError log: ${core.paths.errorLog}`,
					`应用提案失败，已回滚：${err?.message ?? String(err)}\n错误日志：${core.paths.errorLog}`,
				),
				"error",
			);
			return;
		}
		ctx.ui.notify(t(`Applied ${accepted.length} proposal(s), hot-reloading…`, `已应用 ${accepted.length} 条提案，正在热重载…`), "info");
		await ctx.reload();
	}

	function buildDigest(ctx: any): string {
		let entries: any[] = [];
		try {
			entries = ctx.sessionManager?.getEntries?.() ?? [];
		} catch { /* 条目不可读：视为空 */ }
		const msgs = entries.filter((e) => e?.type === "message").slice(-40);
		return msgs
			.map((e) => {
				const role = e.message?.role ?? "?";
				const content = e.message?.content;
				const text =
					typeof content === "string"
						? content
						: Array.isArray(content)
							? content.filter((c: any) => c?.type === "text").map((c: any) => c.text).join(" ")
							: "";
				return `${role}: ${text.replace(/\s+/g, " ").slice(0, 160)}`;
			})
			.join("\n")
			.slice(0, 6000);
	}

	async function runReflection(ctx: any): Promise<void> {
		const cfg = core.loadScenes();
		if (!core.reflectionEnabled(cfg)) return; // v0.16：默认关，避免退出阻塞与隐式 token
		const target = core.computeTarget(core.effectiveActive(), cfg);
		const skills = listSkillChildren(target.skills);
		if (!skills.length) return;
		const auth = await ctx.modelRegistry.getApiKeyAndHeaders(ctx.model);
		if (!auth?.ok || !auth.apiKey) return;
		const sys =
				"你是 pi 资源使用分析器。根据会话记录判断哪些已加载 skill 实际被用到或对完成任务有帮助。只输出紧凑 JSON，禁止任何其他文字。";
		const user = `已加载 skill 清单：\n${skills.map((s) => `- ${s.label}`).join("\n")}\n\n会话尾部摘录：\n${buildDigest(ctx)}\n\n请输出 {"used":["<label>",...],"unused":["<label>",...]}。used=实际用到或明显有帮助；unused=完全未涉及。`;
		// 动态 import：测试环境（无 node_modules）不触达；pi 运行时由 jiti alias 解析
		const { complete } = await import("@earendil-works/pi-ai/compat");
		const resp = await complete(
			ctx.model,
			{ systemPrompt: sys, messages: [{ role: "user", content: user }] },
			{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal: AbortSignal.timeout(30_000), cacheRetention: "none" },
		);
		const parsed = parseJsonLoose(extractText(resp));
		if (!parsed || !Array.isArray(parsed.used) || !Array.isArray(parsed.unused)) return;
		const byLabel = new Map(skills.map((s) => [s.label, s.id]));
		const used = (parsed.used as unknown[]).map((l) => byLabel.get(String(l))).filter(Boolean) as string[];
		const unused = (parsed.unused as unknown[]).map((l) => byLabel.get(String(l))).filter(Boolean) as string[];
		core.recordReflection(used, unused);
	}

	function maybeAutoEvolve(ctx: any, reason: string): void {
		const usage = core.loadUsage();
		if (!usage.autoEvolve) return;
		const cfg = core.loadScenes();
		const proposals = computeProposals(cfg, usage, { hasTools: hasToolsForTarget() });
		if (!proposals.length) return;
		const next = applyProposals(cfg, proposals);
		backupScenes();
		for (const scene of new Set(proposals.map((p) => p.scene))) {
			const def = next.scenes?.[scene];
			if (def) core.persistScene(scene, def);
		}
		const active = core.effectiveActive();
		try {
			core.applyToSettings(core.computeTarget(active, next), active, undefined, core.effectiveScope());
		} catch (err: any) {
			core.logError("auto-evolve", err);
			try {
				ctx.ui.notify(t(`Auto-evolve failed and rolled back: ${err?.message ?? String(err)}`, `自动进化应用失败，已回滚：${err?.message ?? String(err)}`), "error");
			} catch { /* 通知失败不阻断 */ }
			return;
		}
		// 不在 shutdown 里 ctx.reload()（会递归触发 shutdown）；变更下次自然重载生效
		if (reason !== "quit") {
			try {
				ctx.ui.notify(
						t(
							`Auto-evolve applied ${proposals.length} proposal(s) (effective on next reload):\n${proposals.map((p) => (p.kind === "absorb" ? `+ ${specOf(p.entry)} → ${p.scene}` : `- ${p.label} (${p.scene})`)).join("\n")}`,
							`自动进化已应用 ${proposals.length} 条提案（下次重载生效）：\n${proposals.map((p) => (p.kind === "absorb" ? `+ ${specOf(p.entry)} → ${p.scene}` : `- ${p.label} (${p.scene})`)).join("\n")}`,
						),
						"info",
				);
			} catch { /* 通知失败不阻断 */ }
		}
	}

	/** ≤0.6 遗留全局场景的一次性迁移提示（不自动改配置，只提醒一次） */
	/** v0.15.1 升级自动迁移：旧 coding 预设改名 + 补 code-poteto（幂等，无变化零提示）。
	 *  老用户升级扩展后 scenes.json（用户文件）不会被 scaffold 覆盖，新命令不会自动出现——
	 *  本函数在每次 session_start 补齐：改名/注入 + 落盘工件（目录/manifest/state/settings）同步，
	 *  激活状态无感切换，下次 reload 完全生效。 */
	function migratePresetScenes(ctx: any): void {
		try {
			const r = core.migratePresets();
			if (!r) return;
			backupScenes();
			core.saveScenes(r.cfg);
			updateSceneBadge(ctx); // active 已随迁，徽标立即刷新
			const parts: string[] = [];
			if (r.renamed) parts.push(t("coding → code-matt-pocock 🍖 (customizations kept)", "coding → code-matt-pocock 🍖（自定义内容保留）"));
			if (r.added.length) parts.push(t(`added ${r.added.join(", ")} 🥔`, `新增 ${r.added.join("、")} 🥔`));
			ctx.ui?.notify(
				t(
					`pi-scenes presets migrated automatically: ${parts.join("; ")}. Active state and skill paths were synced — run /reload once to apply fully`,
					`pi-scenes 预设已自动迁移：${parts.join("；")}。激活状态与技能路径已同步，执行 /reload 一次即完全生效`,
				),
				"info",
			);
		} catch { /* 预设迁移失败不阻断启动 */ }
	}

	/** ≤0.6 遗留全局场景的一次性迁移提示（不自动改配置，只提醒一次） */
	function notifyLegacyMigration(ctx: any): void {
		try {
			const user = core.loadUserState();
			// version 缺省 = 0.6.x 写入的全局场景；v0.7 起 --global 切换会写 version:2
			if (user.active && user.version !== 2 && !user.migrateNotified) {
				core.saveUserState({ ...user, migrateNotified: true });
				ctx.ui?.notify(
					t(
						`Global scene "${user.active}" detected (pi-scenes ≤0.6 mode, every directory).\nSince v0.7 scenes are project-scoped by default: /scene migrate converts it to this project, or /scene off turns it off.`,
						`检测到全局场景「${user.active}」（pi-scenes ≤0.6 模式，所有目录生效）。\nv0.7 起场景默认项目级：/scene migrate 转为当前项目场景，或 /scene off 关闭。`,
					),
					"info",
				);
			}
		} catch { /* 迁移提示失败不阻断 */ }
	}

	// v0.14 历史线：本项目上次用的场景 → 非阻塞提示恢复（reload 不触发；与意图线共享每会话预算）
	function suggestFromHistory(ctx: any): void {
		const cfg = core.loadScenes();
		if (!core.suggestEnabled(cfg)) return;
		if (!core.suggestAllowed().ok) return;
		const ps = core.loadProjectState();
		const name = ps.lastScene;
		if (!name || !cfg.scenes?.[name]) return;
		if (ps.lastSceneAt && Date.now() - Date.parse(ps.lastSceneAt) > 30 * 86_400_000) return; // 30 天过期
		const icon = cfg.scenes[name]?.icon?.trim() || "◆";
		ctx.ui?.notify(
			t(
				`${icon} This project last used the "${name}" scene → /scene ${name} to restore (disable with /scene suggest off)`,
				`${icon} 上次此项目用的是「${name}」场景 → /scene ${name} 恢复（提示可用 /scene suggest off 关闭）`,
			),
			"info",
		);
		suggestSession.used = true;
		suggestSession.scene = name;
		core.recordSuggested(name);
	}

	// v0.8：场景化 prompt 模板 —— resources_discover 事件动态注入。
	// 每次 startup/reload pi 都会询问本扩展；按当前激活场景返回 promptPaths，
	// 切走后不再返回 → 模板自动消失，零 settings 写入、零残留。
	// 同名时用户手写模板（~/.pi/agent/prompts、项目 .pi/prompts）与包模板优先于场景模板。
	pi.on("resources_discover", async () => {
		try {
			const cfg = core.loadScenes();
			return { promptPaths: core.computeTarget(core.effectiveActive(), cfg).prompts };
		} catch {
			return {};
		}
	});

	pi.on("session_start", async (event, ctx) => {
		const reason = (event as any)?.reason ?? "startup";
		suggestSession.used = false;
		suggestSession.scene = null;
		runtimeToolMap = null; // 新会话/重载后工具注册表可能变化
		try {
			applyLangFromConfig(core.loadRawGlobal()); // v0.19.3 持久化语言（scenes.json > env）
		} catch { /* 语言应用失败不阻断启动 */ }
		try {
			const all = readAllSettingsPackages();
			core.beginSession(ctx.sessionManager?.getSessionFile?.() ?? null, [...all.project, ...all.user]);
		} catch { /* 会话记账失败不阻断切换 */ }
		updateSceneBadge(ctx);
		notifyLegacyMigration(ctx);
		migratePresetScenes(ctx);
		if (reason !== "reload") {
			try {
				suggestFromHistory(ctx);
			} catch { /* 历史场景提示失败不阻断 */ }
		}
	});

	// v0.14 意图线：首条非命令消息命中场景关键词 → 非阻塞提示（notify，不打断输入流）。
	// 每会话至多一次；已激活场景 / 冷却中 / 功能关闭 / 平手时不出手；始终放行输入。
	pi.on("input", async (event, ctx) => {
		try {
			const e = event as any;
			if (e?.source === "extension") return { action: "continue" };
			const text = String(e?.text ?? "");
			if (!text.trim() || text.trimStart().startsWith("/")) return { action: "continue" };
			if (suggestSession.used) return { action: "continue" };
			const cfg = core.loadScenes();
			if (!core.suggestEnabled(cfg)) return { action: "continue" };
			if (!core.suggestAllowed().ok) return { action: "continue" };
			const hit = core.matchScene(text, cfg);
			if (!hit) return { action: "continue" };
			const icon = cfg.scenes?.[hit.name]?.icon?.trim() || "◆";
			ctx.ui?.notify(
				t(
					`💡 This looks like "${icon} ${hit.name}" work → /scene ${hit.name} to enable the scene (disable with /scene suggest off)`,
					`💡 这条像「${icon} ${hit.name}」的活儿 → /scene ${hit.name} 启用场景（提示可用 /scene suggest off 关闭）`,
				),
				"info",
			);
			suggestSession.used = true;
			suggestSession.scene = hit.name;
			core.recordSuggested(hit.name);
		} catch { /* 意图提示失败不阻断输入 */ }
		return { action: "continue" };
	});

	pi.on("tool_call", async (event) => {
		try {
			const name = (event as any).toolName as string;
			const pkg = getRuntimeToolMap().get(name) ?? getToolMap().tools.get(name);
			if (pkg) core.recordToolUse(name, new Map([[name, pkg]]));
		} catch { /* 用量记账失败不阻断 */ }
	});

	pi.on("session_shutdown", async (event, ctx) => {
		const reason = (event as any)?.reason ?? "quit";
		if (reason === "reload") return;
		try {
			core.settleSuggested(suggestSession.scene, core.effectiveActive());
		} catch { /* 提示记账失败不阻断 */ }
		// v0.16：反思默认关；开启时 fire-and-forget，绝不阻塞退出
		void runReflection(ctx).catch(() => {});
		try {
			core.endSession(reason);
		} catch { /* 会话收尾记账失败不阻断 */ }
		try {
			maybeAutoEvolve(ctx, reason);
		} catch { /* 自动进化失败不阻断 */ }
	});
}
