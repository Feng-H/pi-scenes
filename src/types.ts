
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
	/** v0.21 纯净模式：场景与通用层全卸，仅保留 pi-scenes 内核条目（`/scene off` 默认）。
	 *  普通切换写入时清零。prompts 动态注入在纯净模式下不返回任何场景/通用模板。 */
	pristine?: boolean;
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

/** v0.20.2 搜索行：注册表条目 + 派生状态（文本/TUI/--json 共用） */
export interface SearchRow {
	name: string;
	description?: string;
	icon?: string;
	keywords?: string[];
	registry: string;
	source: string;
	ref?: string;
	path?: string;
	builtin?: boolean;
	installed: boolean;
	/** 可直接交给 addFromRepo 的规格（#ref 或 /tree/<ref>/<path> 形式） */
	spec: string;
}

export interface SearchPayload {
	query: string | null;
	rows: SearchRow[];
	errors: string[];
}

/** v0.20.2 注册表校验 */
export interface RegistryIssue {
	level: "error" | "warning";
	code: string;
	message: string;
	index?: number;
	name?: string;
}

export interface RegistryValidation {
	registry: string;
	ok: boolean;
	count: number;
	issues: RegistryIssue[];
}

export interface ValidatePayload {
	ok: boolean;
	registries: RegistryValidation[];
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
	/** v0.21 运行模式：scene（有激活场景）| common（仅通用层，`off --common`）| pristine（纯净 pi-agent，仅内核） */
	mode: "scene" | "common" | "pristine";
	pristine: boolean;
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
	/** v0.21：`to` 是纯净模式（off 的默认目标），undo 回滚到该记录时恢复 pristine */
	pristine?: boolean;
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
