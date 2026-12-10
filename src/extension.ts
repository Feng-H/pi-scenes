import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { ApplyResult, BudgetPayload, ModelBudgetContext, PackageEntry, Proposal, ScenesFile, ToolMeta } from "./types.ts";
import { applyLangFromConfig, displaySceneDescription, getLanguage, setLanguage, t } from "./i18n.ts";
import { canonical, extractText, listSkillChildren, packageIdentity, parseJsonLoose, readJson, signOf, spawnSafe, specOf } from "./util.ts";
import { applyProposals, computeProposals } from "./evolve.ts";
import { makeCore } from "./core.ts";
import { showSearchTui } from "./search-tui.ts";

// ── 扩展入口 ────────────────────────────────────────────────

const PICKER_OFF = t("∅  pristine pi-agent (scenes off)", "∅  原始 pi-agent（关闭场景）");
const PICKER_COMMON = t("◆  common layer only", "◆  仅通用层");
const PICKER_CANCEL = t("—— Cancel", "—— 取消");

/** v0.14 预置场景内置意图词表：strong 权重 2 / weak 权重 1；用户 scenes.json 可用 keywords 覆盖/叠加 */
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
				{ name: "search", args: "[query] [--json]", description: t("search community presets", "搜索社区预置") },
				{ name: "add", args: "<owner/repo>", description: t("install a scene from a repo", "从仓库安装场景") },
				{ name: "validate", args: "[registry|--all] [--remote] [--json]", description: t("validate a registry index", "校验注册表索引") },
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

	/**
	 * 执行切换。name=null 时按 mode：pristine（默认，v0.21）= 场景与通用层全卸、
	 * 仅留 pi-scenes 内核条目，回到原始 pi-agent；common = 旧「仅通用层」语义（off --common）。
	 */
	async function doSwitch(ctx: any, name: string | null, scope: "user" | "project", opts?: { mode?: "scene" | "common" | "pristine" }): Promise<void> {
		const cfg = core.loadScenes();
		const from = core.effectiveActive();
		const fromScope = core.effectiveScope();
		const mode = opts?.mode ?? (name ? "scene" : "pristine");
		const pristine = mode === "pristine";
		const wasPristine = core.effectivePristine();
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
			: `${pristine ? t("pristine pi-agent (kernel only)", "原始 pi-agent（仅内核）") : t("common layer only", "仅通用层")}${scopeLabel}`;

		const target = pristine
			? core.computeTarget(null, cfg, { pristine: true, kernel: core.findKernelEntry(cfg) })
			: core.computeTarget(name, cfg);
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
					? spawnSafe("npm", ["install", "--prefix", core.paths.projectDir, origSpec], { stdio: "inherit" })
					: spawnSafe("pi", ["install", specOf(m)], { stdio: "inherit" });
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
			r = core.applyToSettings(target, name, preInstallPackages, scope, { pristine });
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
			core.recordSwitch(from, name, scope, fromScope, { pristine }); // v0.18 切换历史 / undo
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
			const fromBudget = core.estimateBudget(cfg, from, { tools: runtimeToolsForBudget(), pristine: from === null && wasPristine });
			const toBudget = core.estimateBudget(cfg, name, pristine ? { pristine: true } : name === from ? { tools: runtimeToolsForBudget() } : undefined);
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
			["off", t("pristine pi-agent (scenes off; --common = common layer only)", "原始 pi-agent（关闭场景；--common = 仅通用层）")],
			["pristine", t("return to the original pi-agent (kernel only)", "回到原始 pi-agent（仅内核）")],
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
				// v0.21.2 首次运行：用户已主动安装扩展，init 不再弹窗确认——自动生成模板后继续执行本次命令
				// （如装完直接 /scene code-matt-pocock 一步切换）。scaffold 只建缺失文件、永不覆盖已有配置。
				try {
					const created = core.scaffold();
					if (created.length) {
						ctx.ui.notify(
							t(
								`No scenes.json found — scaffolded a template:\n${created.map((c) => `  · ${c}`).join("\n")}\nEdit it any time, then switch with /scene <name>`,
								`未找到 scenes.json——已自动生成模板：\n${created.map((c) => `  · ${c}`).join("\n")}\n可随时编辑，然后用 /scene <名> 切换`,
							),
							"info",
						);
					}
				} catch (err: any) {
					ctx.ui.notify(t(`Failed to scaffold template: ${err?.message ?? String(err)}`, `生成模板失败：${err?.message ?? String(err)}`), "error");
					return;
				}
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
						`Effective scene: ${payload.effectiveScene ? icon(payload.effectiveScene) : payload.mode === "pristine" ? "(none, pristine pi-agent — kernel only)" : "(none, common layer only)"}`,
						`生效场景：${payload.effectiveScene ? icon(payload.effectiveScene) : payload.mode === "pristine" ? "（无，原始 pi-agent——仅内核）" : "（无，仅通用层）"}`,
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
				if (!wantJson) ctx.ui.notify(t("Searching registries…", "正在搜索注册表…"), "info");
				const payload = await core.searchPayload(cfg, query, (globalThis as any).fetch?.bind(globalThis));
				if (wantJson) {
					emitJson(ctx, payload);
					return;
				}
				if (ctx?.mode === "tui" && typeof ctx?.ui?.custom === "function") {
					const ok = await showSearchTui(ctx, payload, {
						install: (spec) => core.addFromRepo(spec, { scope: scope === "user" ? "global" : "project" }),
					});
					if (ok) return;
				}
				const lines: string[] = [];
				const DEFAULT_REGISTRY = "Feng-H/pi-scenes-presets";
				for (const row of payload.rows.slice(0, 15)) {
					const icon = row.icon ? `${row.icon} ` : "";
					const builtIn = row.builtin
						? t(` (built-in → /scene ${row.name})`, `（内置 → /scene ${row.name}）`)
						: t(` → /scene add ${row.spec}`, ` → /scene add ${row.spec}`);
					const from = row.registry !== DEFAULT_REGISTRY ? t(` [from ${row.registry}]`, `（来自 ${row.registry}）`) : "";
					lines.push(`${icon}${row.name} — ${row.description ?? ""}${builtIn}${from}`);
				}
				if (payload.rows.length === 0 && payload.errors.length === 0) {
					lines.push(t("No matching presets", "没有匹配的预置场景"));
				}
				for (const e of payload.errors) lines.push(`⚠️ ${e}`);
				ctx.ui.notify(
					t(`Registry search${query ? `: "${query}"` : ""} — ${payload.rows.length} result(s)`, `注册表搜索${query ? `：“${query}”` : ""} — ${payload.rows.length} 条结果`),
					payload.errors.length && payload.rows.length === 0 ? "error" : "info",
				);
				if (lines.length) ctx.ui.notify(lines.join("\n"), payload.errors.length && payload.rows.length === 0 ? "error" : "info");
				return;
			}

			if (arg === "validate" || arg.startsWith("validate ")) {
				const remoteFlag = takeFlag(arg, "--remote");
				let rest = remoteFlag.rest.replace(/(?:^|\s)--all(?:\s|$)/g, " ").trim();
				rest = rest.replace(/^validate\s*/, "").trim();
				const cfg = core.loadScenes();
				const registries = rest ? [rest] : core.registryList(cfg);
				const payload = await core.validateRegistries(registries, {
					remote: remoteFlag.found,
					fetchImpl: (globalThis as any).fetch?.bind(globalThis),
				});
				if (wantJson) {
					emitJson(ctx, payload);
					return;
				}
				const lines: string[] = [];
				for (const r of payload.registries) {
					const head = r.ok ? "✅" : "❌";
					const issues = r.issues.length ? `, ${r.issues.length} ${t("issue(s)", "个问题")}` : "";
					lines.push(`${head} ${r.registry} — ${r.count} ${t("preset(s)", "个预置")}${issues}`);
					for (const i of r.issues) lines.push(`  ${i.level === "error" ? "✖" : "⚠"} ${i.code}: ${i.message}`);
				}
				ctx.ui.notify(lines.join("\n"), payload.ok ? "info" : "error");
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
				const undoMode = last.from ? "scene" : last.pristine ? "pristine" : "common";
				await doSwitch(ctx, last.from, last.fromScope ?? last.scope, { mode: undoMode });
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

			{
				const offTokens = arg.split(/\s+/).filter(Boolean);
				if (offTokens[0] === "off" || offTokens[0] === "none" || offTokens[0] === "pristine") {
					// v0.21：off 默认 pristine（场景+通用层全卸、仅留内核），回到原始 pi-agent；--common 回到旧「仅通用层」。无论 scope 都摘两层；资产锚点保留
					const commonOnly = offTokens.includes("--common");
					await doSwitch(ctx, null, scope, { mode: commonOnly ? "common" : "pristine" });
					return;
				}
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
			const isPristineNow = active === null && core.effectivePristine();
			const extra = [
				PICKER_OFF + (isPristineNow ? "  [当前]" : ""),
				PICKER_COMMON + (active === null && !isPristineNow ? "  [当前]" : ""),
				PICKER_CANCEL,
			];
			const choice = await ctx.ui.select(
				t(`Switch scene (writes ${core.paths.projectSettingsFile})`, `切换场景（写入 ${core.paths.projectSettingsFile}）`),
				[...items, ...extra],
			);
			if (!choice || choice === PICKER_CANCEL) return;
			if (choice.startsWith(PICKER_COMMON)) {
				if (active === null && !core.effectivePristine()) {
					ctx.ui.notify(t("Already on the common layer only", "当前已是仅通用层"), "info");
					return;
				}
				await doSwitch(ctx, null, "project", { mode: "common" });
				return;
			}
			if (choice.startsWith(PICKER_OFF)) {
				if (active === null && core.effectivePristine()) {
					ctx.ui.notify(t("Already a pristine pi-agent", "当前已是原始 pi-agent"), "info");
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
		const pristineNow = core.effectivePristine();
		try {
			// v0.21：纯净状态下应用提案只改配置、不退出纯净（目标仍为空集+内核），否则通用层会被悄悄写回
			const evolveTarget = pristineNow
				? core.computeTarget(null, next, { pristine: true, kernel: core.findKernelEntry(next) })
				: core.computeTarget(active, next);
			core.applyToSettings(evolveTarget, active, undefined, core.effectiveScope(), { pristine: pristineNow });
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
		const pristineNow = core.effectivePristine();
		try {
			// v0.21：同上——auto-evolve 在纯净状态下不退出纯净，只把提案落进配置层
			const evolveTarget = pristineNow
				? core.computeTarget(null, next, { pristine: true, kernel: core.findKernelEntry(next) })
				: core.computeTarget(active, next);
			core.applyToSettings(evolveTarget, active, undefined, core.effectiveScope(), { pristine: pristineNow });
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
			if (core.effectivePristine()) return { promptPaths: [] }; // v0.21 纯净模式：通用层模板也不返回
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
