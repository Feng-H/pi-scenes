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
 *
 * Run: node scripts/preset-health.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeCore } from "../extensions/scenes.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-health-"));
// 让模板里的 ~/.pi/agent/... 落到临时 home，而不是维护者真实目录
process.env.HOME = home;
const baseDir = path.join(home, ".pi", "agent");
const projectDir = path.join(home, "project", ".pi");
const core = makeCore(baseDir, projectDir);

const failures = [];
const notes = [];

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
		const spec = typeof e === "string" ? e : e?.source;
		if (!spec) failures.push(`${name}: package entry without source`);
	}
}

// 离线环境：missing-package 是预期内的，其余 error 才是失败
for (const f of core.diagnose(cfg)) {
	if (f.code === "missing-package") continue;
	if (f.severity === "error") failures.push(`${f.code}: ${f.message}`);
	else notes.push(`${f.code}: ${f.message}`);
}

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

console.log(
	`preset health: ${sceneNames.length} scenes, ${failures.length} failure(s), ${notes.length} note(s)`,
);
for (const n of notes) console.log(`  note: ${n}`);
for (const f of failures) console.log(`  FAIL: ${f}`);
process.exit(failures.length ? 1 : 0);
