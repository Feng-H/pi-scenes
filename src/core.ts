import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { ApplyResult, BudgetContextInfo, BudgetItem, BudgetPayload, CorePaths, DiagnosisFinding, ImportReport, LockDrift, LockEntry, LockFile, MeasurePayload, ModelBudgetContext, PackageEntry, PackageWeight, RegistryEntry, SceneBudget, SceneDef, SceneDiff, SceneExportReport, SceneImportReport, ScenePackage, SceneSession, SceneState, SceneStatusPayload, ScenesFile, RegistryIssue, RegistryValidation, SearchPayload, SearchResult, SearchRow, SwitchRecord, ValidatePayload, ToolMeta, UsageFile } from "./types.ts";
import { t } from "./i18n.ts";
import type { StagedWrite } from "./util.ts";
import { ENV_PATTERN, allPackages, canonical, collectJsFiles, commitStaged, dedupeByIdentity, describePackage, expandEnvPlaceholders, expandHome, gitIdentity, globMatchPath, isKernelPackage, listSkillChildren, packageIdentity, packageNameOf, readJson, remapProjectPackages, removeFrom, sameEntry, sameResource, shortLabel, spawnSafe, specLocation, specOf, stageJson, writeJson } from "./util.ts";
import { PRESET_CODE_POTETO, PRESET_KEYWORDS } from "./presets.ts";
import { denormalizeScenePaths, mergeScenes } from "./scenes-config.ts";

// ── 核心（纯逻辑，可单测；所有路径由 baseDir 注入） ──────────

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
			pristine: s.pristine === true,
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

	/**
	 * v0.21 纯净模式是否生效：任一层 state 标记 pristine 即生效
	 * （applyToSettings 在 pristine 与普通切换时双层同步写入该标记）。
	 */
	function effectivePristine(): boolean {
		return Boolean(loadProjectState().pristine || loadUserState().pristine);
	}

	/**
	 * 找到 pi-scenes 内核条目（pristine 后唯一保留的包）：依次查通用层声明、
	 * 两层 managed 账本、两层 settings 现存条目。找不到返回 null
	 * （如通过本地 extensions 目录加载、settings 里没有包条目时）。
	 */
	function findKernelEntry(cfg?: ScenesFile): PackageEntry | null {
		const conf = cfg ?? loadScenes();
		const userSettings = readJson<Record<string, unknown>>(paths.settingsFile, {});
		const projSettings = readJson<Record<string, unknown>>(paths.projectSettingsFile, {});
		const candidates: PackageEntry[] = [
			...(conf.common?.packages ?? []),
			...(loadUserState().managed.packages ?? []),
			...(loadProjectState().managed.packages ?? []),
			...((Array.isArray(userSettings.packages) ? userSettings.packages : []) as PackageEntry[]),
			...((Array.isArray(projSettings.packages) ? projSettings.packages : []) as PackageEntry[]),
		];
		return candidates.find((e) => isKernelPackage(e)) ?? null;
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
			const def: SceneDef | undefined = cfg.scenes?.[cur];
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

	/**
	 * 生效集合 = 通用层 ∪ 场景链（skills 展开 ~，去重；拆分 common/scene 归属供双层落点）。
	 * pristine（v0.21）：场景与通用层全卸，目标只剩 pi-scenes 内核条目（kernel，
	 * 缺省 null = 什么都不加载），skills/prompts/MCP 全空 —— 回到原始 pi-agent。
	 */
	function computeTarget(
		active: string | null,
		cfg: ScenesFile,
		opts?: { pristine?: boolean; kernel?: PackageEntry | null },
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
		if (opts?.pristine) {
			const kernel = opts.kernel ?? null;
			const pkgs = kernel ? [kernel] : [];
			return { packages: pkgs, commonPackages: pkgs, scenePackages: [], skills: [], commonSkills: [], sceneSkills: [], prompts: [], mcpServers: {} };
		}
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
			commonPackages?: PackageEntry[];
			commonSkills?: string[];
			sceneSkills?: string[];
			mcpServers?: Record<string, unknown>;
		},
		active: string | null,
		preInstallPackages: PackageEntry[] | undefined,
		scope: "user" | "project" = "user",
		opts?: { pristine?: boolean },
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
					? ({ ...(raw as Record<string, unknown>), autoload: false } as PackageEntry)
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
			pristine: Boolean(opts?.pristine),
		};
		const projStateDoc = {
			...rawProjState,
			active: useProject ? active : null,
			managed: { packages: newProjManagedPkgs, skills: newProjManagedSkills, mcpServers: newProjManagedMcps },
			version: 2,
			pristine: Boolean(opts?.pristine),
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
				const r = spawnSafe("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" });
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

	/** 注册表条目 → addFromRepo 可解析的规格（#ref 或 /tree/<ref>/<path>） */
	function repoSpecOf(entry: { source: string; ref?: string; path?: string }): string {
		const isUrl = /^https?:\/\//i.test(entry.source);
		const base = entry.source.replace(/\.git$/i, "");
		const repoUrl = isUrl ? base : `https://github.com/${base}`;
		if (entry.path) return `${repoUrl}/tree/${entry.ref || "main"}/${entry.path.replace(/^\/+/, "")}`;
		if (entry.ref) return isUrl ? `${repoUrl}/tree/${entry.ref}` : `${base}#${entry.ref}`;
		return entry.source;
	}

	/** v0.20.2 搜索载荷：文本 / TUI / --json 共用的唯一数据源 */
	async function searchPayload(cfg: ScenesFile, query: string | null, fetchImpl?: FetchImpl): Promise<SearchPayload> {
		const { results, errors } = await searchRegistry(cfg, query, fetchImpl);
		const installed = new Set(Object.keys(cfg.scenes ?? {}));
		const rows: SearchRow[] = results.map(({ entry, registry }) => ({
			name: entry.name,
			description: entry.description,
			icon: entry.icon,
			keywords: entry.keywords,
			registry,
			source: entry.source,
			ref: entry.ref,
			path: entry.path,
			builtin: entry.builtin,
			installed: installed.has(entry.name),
			spec: repoSpecOf(entry),
		}));
		return { query: query ?? null, rows, errors };
	}

	const REGISTRY_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
	const REGISTRY_SOURCE_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

	/** v0.20.2 注册表条目规则（纯函数）：schema / 命名 / 重复 / 来源 / ref / path */
	function validateRegistryIndex(presets: unknown): RegistryIssue[] {
		if (!Array.isArray(presets)) {
			return [{ level: "error", code: "presets-not-array", message: t("index.presets must be an array", "index.presets 必须是数组") }];
		}
		const issues: RegistryIssue[] = [];
		const seen = new Map<string, number>();
		const known = new Set(["name", "description", "source", "ref", "path", "keywords", "icon", "builtin"]);
		presets.forEach((raw, index) => {
			if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
				issues.push({ level: "error", code: "entry-not-object", message: t(`#${index}: entry must be an object`, `#${index}：条目必须是对象`), index });
				return;
			}
			const p = raw as Record<string, unknown>;
			const name = typeof p.name === "string" ? p.name.trim() : "";
			if (!name) issues.push({ level: "error", code: "name-missing", message: t(`#${index}: name is required`, `#${index}：缺少 name`), index });
			else if (!REGISTRY_NAME_RE.test(name)) issues.push({ level: "error", code: "name-pattern", message: t(`#${index}: name "${name}" must match ${REGISTRY_NAME_RE}`, `#${index}：name「${name}」不符合 ${REGISTRY_NAME_RE}`), index, name });
			else if (seen.has(name)) issues.push({ level: "error", code: "name-duplicate", message: t(`#${index}: duplicate name "${name}" (first at #${seen.get(name)})`, `#${index}：name「${name}」重复（首次出现在 #${seen.get(name)}）`), index, name });
			else seen.set(name, index);

			const description = typeof p.description === "string" ? p.description.trim() : "";
			if (!description) issues.push({ level: "error", code: "description-missing", message: t(`#${index}: description is required`, `#${index}：缺少 description`), index, name });
			else if (description.length > 160) issues.push({ level: "error", code: "description-too-long", message: t(`#${index}: description is ${description.length} chars (max 160)`, `#${index}：description ${description.length} 字符（上限 160）`), index, name });
			else if (description.length > 100) issues.push({ level: "warning", code: "description-long", message: t(`#${index}: description is ${description.length} chars (recommended ≤100)`, `#${index}：description ${description.length} 字符（建议 ≤100）`), index, name });

			const source = typeof p.source === "string" ? p.source.trim() : "";
			if (!source) issues.push({ level: "error", code: "source-missing", message: t(`#${index}: source is required`, `#${index}：缺少 source`), index, name });
			else if (/\s/.test(source)) issues.push({ level: "error", code: "source-whitespace", message: t(`#${index}: source contains whitespace`, `#${index}：source 含空白字符`), index, name });
			else if (!/^https?:\/\/\S+$/.test(source) && !REGISTRY_SOURCE_RE.test(source)) issues.push({ level: "error", code: "source-shape", message: t(`#${index}: source "${source}" must be owner/repo or https://…`, `#${index}：source「${source}」必须是 owner/repo 或 https://…`), index, name });

			for (const key of ["ref", "path"] as const) {
				const value = p[key];
				if (value === undefined) continue;
				if (typeof value !== "string") issues.push({ level: "error", code: `${key}-type`, message: t(`#${index}: ${key} must be a string`, `#${index}：${key} 必须是字符串`), index, name });
				else if (value.startsWith("/") || value.split("/").includes("..")) issues.push({ level: "error", code: `${key}-shape`, message: t(`#${index}: ${key} must be relative and stay inside the repo`, `#${index}：${key} 必须是仓库内相对路径`), index, name });
			}
			if (p.keywords !== undefined) {
				const kw = p.keywords;
				if (!Array.isArray(kw) || kw.some((k) => typeof k !== "string")) issues.push({ level: "error", code: "keywords-type", message: t(`#${index}: keywords must be a string array`, `#${index}：keywords 必须是字符串数组`), index, name });
			}
			for (const key of Object.keys(p)) {
				if (!known.has(key)) issues.push({ level: "warning", code: "unknown-key", message: t(`#${index}: unknown key "${key}"`, `#${index}：未知字段「${key}」`), index, name });
			}
		});
		return issues;
	}

	/** v0.20.2 校验一个或多个注册表；remote 时用 git ls-remote 探测来源可达性 */
	async function validateRegistries(
		registries: string[],
		opts?: { remote?: boolean; fetchImpl?: FetchImpl; lsRemote?: (url: string) => boolean },
	): Promise<ValidatePayload> {
		const f = opts?.fetchImpl ?? defaultFetch();
		const lsRemote =
			opts?.lsRemote ??
			((url: string) => spawnSafe("git", ["ls-remote", "--exit-code", url, "HEAD"], { encoding: "utf8", timeout: 30_000 }).status === 0);
		const out: RegistryValidation[] = [];
		const seen = new Map<string, string>();
		for (const registry of registries) {
			let count = 0;
			const issues: RegistryIssue[] = [];
			try {
				const presets = await fetchRawIndex(registry, f);
				count = presets.length;
				issues.push(...validateRegistryIndex(presets));
				for (const p of presets) {
					if (!p?.name) continue;
					if (seen.has(p.name) && seen.get(p.name) !== registry) issues.push({ level: "warning", code: "name-cross-registry", message: t(`"${p.name}" already defined in ${seen.get(p.name)}`, `「${p.name}」已在 ${seen.get(p.name)} 中定义`), name: p.name });
					else seen.set(p.name, registry);
				}
				if (opts?.remote) {
					const sources = [...new Set(presets.map((p) => p?.source).filter((s): s is string => typeof s === "string" && s.length > 0))];
					for (const source of sources) {
						const url = /^https?:\/\//.test(source) ? source : `https://github.com/${source}`;
						if (!lsRemote(url)) issues.push({ level: "error", code: "source-unreachable", message: t(`source unreachable: ${source}`, `来源不可达：${source}`) });
					}
				}
			} catch (err: any) {
				issues.push({ level: "error", code: "registry-unreachable", message: err?.message ?? String(err) });
			}
			out.push({ registry, ok: !issues.some((i) => i.level === "error"), count, issues });
		}
		return { ok: out.every((r) => r.ok), registries: out };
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
		const clone = opts?.cloneImpl ?? ((url: string, ref: string, dst: string) => spawnSafe("git", ["clone", "--depth", "1", "--branch", ref, url, dst], { encoding: "utf8" }).status === 0);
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
		opts?: { tools?: ToolMeta[]; pristine?: boolean },
	): SceneBudget {
		const target = computeTarget(scene, cfg, opts?.pristine ? { pristine: true, kernel: findKernelEntry(cfg) } : undefined);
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
		const pristine = !safeActive && effectivePristine();
		const mode: SceneStatusPayload["mode"] = safeActive ? "scene" : pristine ? "pristine" : "common";
		const target = pristine
			? computeTarget(null, cfg, { pristine: true, kernel: findKernelEntry(cfg) })
			: computeTarget(safeActive, cfg);
		const budget = estimateBudget(cfg, safeActive, { tools: opts?.tools, pristine });
		return {
			projectSceneFile: fs.existsSync(paths.projectScenesFile) ? paths.projectScenesFile : null,
			projectScene: proj.active,
			globalScene: user.active,
			effectiveScene: active,
			mode,
			pristine,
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
		const a = estimateBudget(cfg, safe(current), { tools: opts?.tools, pristine: current == null && effectivePristine() });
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
		opts?: { pristine?: boolean },
	): void {
		if (from === to) return;
		const st = scope === "project" ? loadProjectState() : loadUserState();
		const history = [
			... (st.history ?? []),
			{ at: new Date().toISOString(), from, to, scope, fromScope: fromScope ?? scope, ...(opts?.pristine ? { pristine: true } : {}) },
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
		effectivePristine,
		findKernelEntry,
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
		searchPayload,
		validateRegistryIndex,
		validateRegistries,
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
