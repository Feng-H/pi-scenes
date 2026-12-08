#!/usr/bin/env node
/**
 * Preset health check (v0.16).
 *
 * Offline verification that every shipped preset is structurally resolvable:
 * - scaffold produces the expected scene set
 * - every scene resolves (no extends cycle) and has an icon + description
 * - doctor reports no error-level findings (missing packages are expected offline)
 * - every vendored skill has SKILL.md with name/description frontmatter
 * - every vendored prompt template is non-empty
 * - a mock Claude plugin imports (plugin.json + skills + commands + .mcp.json)
 *
 * `--online` additionally verifies upstream resolvability:
 * - every npm package exists (`npm view`)
 * - every git repository is reachable (`git ls-remote`)
 * - every git skill glob matches at least one path (shallow, blobless clone)
 *
 * Run: node scripts/preset-health.mjs [--online]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeCore } from "../extensions/scenes.ts";

const online = process.argv.includes("--online");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-health-"));
// 让模板里的 ~/.pi/agent/... 落到临时 home，而不是维护者真实目录
process.env.HOME = home;
const baseDir = path.join(home, ".pi", "agent");
const projectDir = path.join(home, "project", ".pi");
const core = makeCore(baseDir, projectDir);

const failures = [];
const notes = [];

function specOf(entry) {
	return typeof entry === "string" ? entry : entry?.source;
}

function npmName(spec) {
	const rest = spec.slice(4);
	const m = rest.match(/^(@[^/]+\/[^@]+|[^@]+)(?:@(.+))?$/);
	return m ? m[1] : rest;
}

function gitUrl(spec) {
	let rest = spec.slice(4);
	if (rest.startsWith("https://")) return rest;
	if (rest.startsWith("git@")) {
		const m = rest.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
		return m ? `https://${m[1]}/${m[2]}` : null;
	}
	return `https://${rest.split("@")[0].replace(/\.git$/, "")}`;
}

function globToRegExp(glob) {
	let re = "";
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === "*") {
			if (glob[i + 1] === "*") {
				re += ".*";
				i++;
				if (glob[i + 1] === "/") i++;
			} else {
				re += "[^/]*";
			}
		} else if ("\\^$+.()|{}[]".includes(c)) {
			re += `\\${c}`;
		} else {
			re += c;
		}
	}
	return new RegExp(`^${re}$`);
}

function globMatches(pattern, files) {
	const rx = globToRegExp(pattern);
	return files.some((f) => rx.test(f) || f.startsWith(`${pattern}/`));
}

try {
	core.scaffold();
} catch (err) {
	failures.push(`scaffold failed: ${err?.message ?? String(err)}`);
}

const cfg = core.loadScenes();
const sceneNames = Object.keys(cfg.scenes ?? {});
if (sceneNames.length < 9) failures.push(`expected >= 9 preset scenes, got ${sceneNames.length}`);

for (const name of sceneNames) {
	const def = cfg.scenes[name] ?? {};
	if (!def.description) failures.push(`${name}: missing description`);
	if (!def.icon) failures.push(`${name}: missing icon`);
	try {
		core.resolveScene(name, cfg);
	} catch (err) {
		failures.push(`${name}: invalid extends chain (${err?.message ?? String(err)})`);
	}
	for (const e of def.packages ?? []) {
		if (!specOf(e)) failures.push(`${name}: package entry without source`);
	}
}

// 离线环境：missing-package 是预期内的，其余 error 才是失败
for (const f of core.diagnose(cfg)) {
	if (f.code === "missing-package") continue;
	if (f.severity === "error") failures.push(`${f.code}: ${f.message}`);
	else notes.push(`${f.code}: ${f.message}`);
}

// vendored assets
const skillsRoot = path.join(root, "assets", "scene-skills");
const promptsRoot = path.join(root, "assets", "scene-prompts");

if (fs.existsSync(skillsRoot)) {
	for (const scene of fs.readdirSync(skillsRoot)) {
		const dir = path.join(skillsRoot, scene);
		if (!fs.statSync(dir).isDirectory()) continue;
		for (const skill of fs.readdirSync(dir)) {
			const sk = path.join(dir, skill, "SKILL.md");
			if (!fs.existsSync(sk)) {
				failures.push(`asset ${scene}/${skill}: missing SKILL.md`);
				continue;
			}
			const head = fs.readFileSync(sk, "utf8").slice(0, 2000);
			if (!/^---[\s\S]*?name:\s*\S+/m.test(head)) failures.push(`asset ${scene}/${skill}: SKILL.md missing name frontmatter`);
			if (!/^---[\s\S]*?description:\s*\S+/m.test(head)) {
				failures.push(`asset ${scene}/${skill}: SKILL.md missing description frontmatter`);
			}
		}
	}
}

if (fs.existsSync(promptsRoot)) {
	for (const scene of fs.readdirSync(promptsRoot)) {
		const dir = path.join(promptsRoot, scene);
		if (!fs.statSync(dir).isDirectory()) continue;
		for (const f of fs.readdirSync(dir)) {
			if (!f.endsWith(".md")) continue;
			if (!fs.readFileSync(path.join(dir, f), "utf8").trim()) failures.push(`prompt ${scene}/${f}: empty`);
		}
	}
}

// Claude plugin import round-trip (offline)
try {
	const pluginDir = path.join(home, "mock-plugin");
	fs.mkdirSync(path.join(pluginDir, ".claude-plugin"), { recursive: true });
	fs.mkdirSync(path.join(pluginDir, "skills", "x"), { recursive: true });
	fs.mkdirSync(path.join(pluginDir, "commands"), { recursive: true });
	fs.writeFileSync(
		path.join(pluginDir, ".claude-plugin", "plugin.json"),
		JSON.stringify({ name: "health-mock", description: "health check" }),
	);
	fs.writeFileSync(path.join(pluginDir, "skills", "x", "SKILL.md"), "---\nname: x\ndescription: x\n---\n# X\n");
	fs.writeFileSync(path.join(pluginDir, "commands", "y.md"), "# Y\n");
	fs.writeFileSync(path.join(pluginDir, ".mcp.json"), JSON.stringify({ mcpServers: { m: { command: "m" } } }));
	const r = core.importClaudePlugin(pluginDir, { sceneName: "health-mock" });
	if (r.skillsCount !== 1 || r.promptsCount !== 1 || r.mcpServersCount !== 1) {
		failures.push(`plugin import parse: unexpected report ${JSON.stringify(r)}`);
	}
} catch (err) {
	failures.push(`plugin import parse failed: ${err?.message ?? String(err)}`);
}

if (online) {
	for (const name of sceneNames) {
		for (const e of cfg.scenes[name]?.packages ?? []) {
			const spec = specOf(e);
			if (!spec) continue;
			if (spec.startsWith("npm:")) {
				const pkg = npmName(spec);
				const r = spawnSync("npm", ["view", pkg, "version"], { encoding: "utf8", timeout: 30_000 });
				if (r.status !== 0) failures.push(`${name}: npm package not found: ${pkg}`);
			} else if (spec.startsWith("git:")) {
				const url = gitUrl(spec);
				if (!url) {
					failures.push(`${name}: cannot derive git url from ${spec}`);
					continue;
				}
				const r = spawnSync("git", ["ls-remote", "--exit-code", url, "HEAD"], { encoding: "utf8", timeout: 30_000 });
				if (r.status !== 0) failures.push(`${name}: git repo not reachable: ${url}`);
			}
		}
	}

	// git 技能白名单：blobless clone + ls-tree，验证每个 glob 至少命中一个路径
	const clones = path.join(home, "clones");
	for (const name of sceneNames) {
		for (const e of cfg.scenes[name]?.packages ?? []) {
			if (typeof e !== "object" || !e || !Array.isArray(e.skills) || e.skills.length === 0) continue;
			const spec = specOf(e);
			if (!spec?.startsWith("git:")) continue;
			const url = gitUrl(spec);
			if (!url) continue;
			const dir = path.join(clones, `${name}-${path.basename(url)}`);
			fs.rmSync(dir, { recursive: true, force: true });
			const clone = spawnSync(
				"git",
				["clone", "--depth", "1", "--filter=blob:none", "--no-checkout", url, dir],
				{ encoding: "utf8", timeout: 120_000 },
			);
			if (clone.status !== 0) {
				failures.push(`${name}: clone failed for ${url}`);
				continue;
			}
			const ls = spawnSync("git", ["-C", dir, "ls-tree", "-r", "--name-only", "HEAD"], {
				encoding: "utf8",
				timeout: 60_000,
			});
			if (ls.status !== 0) {
				failures.push(`${name}: git ls-tree failed for ${url}`);
				continue;
			}
			const files = ls.stdout.split("\n").filter(Boolean);
			for (const pattern of e.skills) {
				if (!globMatches(pattern, files)) failures.push(`${name}: skill glob matched nothing: ${pattern}`);
			}
		}
	}
}

console.log(
	`preset health${online ? " (online)" : ""}: ${sceneNames.length} scenes, ${failures.length} failure(s), ${notes.length} note(s)`,
);
for (const n of notes) console.log(`  note: ${n}`);
for (const f of failures) console.log(`  FAIL: ${f}`);
process.exit(failures.length ? 1 : 0);
