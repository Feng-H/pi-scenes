import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import type { PackageEntry, ScenesFile } from "./types.ts";

// ── 跨平台子进程 ────────────────────────────────────────────
// Windows 的 pi / npm 是 .cmd shim，CreateProcess 不做 PATHEXT 解析，
// 直接 spawnSync("pi") 会 ENOENT。这类命令交给 cmd.exe /d /s /c。

const WIN_SHIM_COMMANDS = new Set(["pi", "npm", "npx", "pnpm", "yarn"]);
const CMD_QUOTE_RE = /[\s"&|<>^()]/;

/** 按 cmd.exe 规则给单个参数加引号（空参数 → ""）
 *  CRT 规则：引号前与末尾的反斜杠要成对，否则末尾 `\` 会把闭引号吃掉。
 *  已知局限：cmd 对 `%VAR%` 即使在引号内也会展开，没有可移植的转义；
 *  现有调用点只传包 spec / 路径，不会出现 `%`。 */
function quoteWindowsArg(arg: string): string {
	if (arg === "") return '""';
	if (!CMD_QUOTE_RE.test(arg)) return arg;
	const escaped = arg
		.replace(/(\\*)"/g, (_m, bs: string) => `${bs}${bs}\\"`)
		.replace(/(\\+)$/, (_m, bs: string) => `${bs}${bs}`);
	return `"${escaped}"`;
}

/** 纯函数：决定一条命令在当前平台该怎么 spawn（可注入 platform 以便在 macOS 上测 win32） */
export function resolveSpawn(
	cmd: string,
	args: string[],
	platform: NodeJS.Platform = process.platform,
	comspec: string = process.env.ComSpec ?? "cmd.exe",
): { file: string; args: string[]; windowsVerbatimArguments?: boolean } {
	if (platform !== "win32") return { file: cmd, args };
	const base = cmd.toLowerCase();
	const needsShell = WIN_SHIM_COMMANDS.has(base) || base.endsWith(".cmd") || base.endsWith(".bat");
	if (!needsShell) return { file: cmd, args };
	const line = [cmd, ...args].map(quoteWindowsArg).join(" ");
	return { file: comspec, args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
}

/** spawnSync 的跨平台入口：POSIX 行为与直接调用完全一致 */
export function spawnSafe(cmd: string, args: string[], opts?: Parameters<typeof spawnSync>[2]) {
	const r = resolveSpawn(cmd, args);
	return spawnSync(r.file, r.args, {
		...opts,
		...(r.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
	});
}

// ── 工具函数 ────────────────────────────────────────────────

export function expandHome(p: string): string {
	if (p === "~") return os.homedir();
	if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
	return p;
}

/** 稳定字符串化（key 排序），用于 object 条目的相等性判断 */
export function canonical(v: unknown): string {
	if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
	if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
	const obj = v as Record<string, unknown>;
	const keys = Object.keys(obj).sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
}

export function sameEntry(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	return canonical(a) === canonical(b);
}

export function removeFrom<T>(arr: T[] | undefined, targets: T[]): T[] {
	if (!arr) return [];
	return arr.filter((item) => !targets.some((t) => sameEntry(item, t)));
}

export function specOf(e: PackageEntry): string {
	return typeof e === "string" ? e : e.source;
}

export function signOf(n: number): string {
	return n >= 0 ? "+" : "-";
}

export const ENV_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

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
export function shortLabel(k: string): string {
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
export function parseNpmSpec(spec: string): { name: string; version?: string } | null {
	const rest = spec.startsWith("npm:") ? spec.slice(4) : spec;
	if (!rest) return null;
	const m = rest.match(/^(@[^/]+\/[^@]+|[^@]+)(?:@(.+))?$/);
	if (!m) return null;
	return { name: m[1], version: m[2] };
}

/** git 目录 → 稳定身份 host/owner/repo（统一分隔符，去掉 .git 后缀） */
export function gitIdentity(gitDir: string): string {
	return gitDir.replace(/\\/g, "/").replace(/\.git$/, "");
}

/** 包描述：类别 + 跨来源包名 + 来源身份（不含版本/ref） */
export interface PackageDescription {
	kind: "npm" | "git" | "local";
	name: string;
	identity: string;
}

export function describePackage(entry: PackageEntry): PackageDescription | null {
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
export function packageIdentity(entry: PackageEntry): string[] {
	const d = describePackage(entry);
	return d ? [d.identity] : [];
}

/** 包名（跨来源可比）：npm scope/name、git 仓库名、本地目录名 */
export function packageNameOf(entry: PackageEntry): string | null {
	return describePackage(entry)?.name ?? null;
}

/**
 * 🧪 v0.19.1 实验特性：把场景包（非 common）的 npm 条目重映射到项目本地
 * node_modules 绝对路径（install: "project" 场景专用）。common 与非 npm 条目原样保留。
 * 返回 specs：本地路径 → 原始 npm spec（安装命令仍用 npm spec + --prefix）。
 */
export function remapProjectPackages(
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
export function sameResource(a: PackageEntry, b: PackageEntry): boolean {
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
export function dedupeByIdentity(entries: PackageEntry[]): PackageEntry[] {
	const out: PackageEntry[] = [];
	for (const e of entries) if (!out.some((x) => sameResource(x, e))) out.push(e);
	return out;
}

/** 生效配置里的全部包（common ∪ 所有场景，按身份去重） */
export function allPackages(cfg: ScenesFile): PackageEntry[] {
	return dedupeByIdentity([
		...(cfg.common?.packages ?? []),
		...Object.values(cfg.scenes ?? {}).flatMap((d) => d.packages ?? []),
	]);
}

export function skillNameOf(file: string): string {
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
export function listSkillChildren(skillPaths: string[]): { id: string; label: string }[] {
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

export function extractText(resp: unknown): string {
	const r = resp as any;
	const c = r?.choices?.[0]?.message?.content ?? r?.content ?? r?.text ?? "";
	if (typeof c === "string") return c;
	if (Array.isArray(c)) return c.filter((x: any) => x?.type === "text").map((x: any) => x.text).join("");
	return "";
}

export function parseJsonLoose(text: string): any | null {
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
export function collectJsFiles(root: string, out: string[], budget: { n: number }): void {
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

export function readJson<T>(file: string, fallback: T): T {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as T;
	} catch {
		return fallback;
	}
}

/** 原子写 JSON（tmp + rename），避免写一半被读到 */
export function writeJson(file: string, data: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	fs.renameSync(tmp, file);
}

export type StagedWrite = { file: string; tmp: string; original?: Buffer; existedBefore: boolean };

export function fileBytesIfRegular(file: string): Buffer | undefined {
	try {
		return fs.statSync(file).isFile() ? fs.readFileSync(file) : undefined;
	} catch {
		return undefined;
	}
}

/** 把 JSON 写到同目录临时文件，等待统一提交 */
export function stageJson(file: string, data: unknown): StagedWrite {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
	fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	return { file, tmp, original: fileBytesIfRegular(file), existedBefore: fs.existsSync(file) };
}

/** 多文件提交：全部 rename 成功才算成功；任一失败回滚已提交文件并清理临时文件 */
export function commitStaged(staged: StagedWrite[]): void {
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
export function specLocation(spec: string): { kind: "npm" | "git" | "local"; npmName?: string; gitDir?: string; localPath?: string } {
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
	if (path.isAbsolute(spec) || /^\.\.?[\\/]/.test(spec)) {
		return { kind: "local", localPath: spec };
	}
	// 裸名视为 npm 包（settings 示例支持 "pi-skills" 这种写法）
	const parsed = parseNpmSpec(spec);
	return { kind: "npm", npmName: parsed?.name ?? spec };
}

/**
 * pi-scenes 内核条目识别（pristine 模式的唯一保留项）：
 * npm 包名 `pi-scenes`、官方 git 仓库 `github.com/Feng-H/pi-scenes`，
 * 或本地开发检出（路径基名为 pi-scenes）。pristine 卸载场景与通用层后
 * 仍保留它，所以 `/scene` 命令在纯净 pi-agent 里可用、能随时切回。
 */
export function isKernelPackage(entry: PackageEntry): boolean {
	const loc = specLocation(specOf(entry));
	if (loc.kind === "npm") return loc.npmName === "pi-scenes";
	if (loc.kind === "git") return loc.gitDir?.split(path.sep).join("/").toLowerCase() === "github.com/feng-h/pi-scenes";
	return path.basename(loc.localPath ?? "") === "pi-scenes";
}