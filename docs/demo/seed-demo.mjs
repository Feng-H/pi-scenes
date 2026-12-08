#!/usr/bin/env node
/**
 * seed-demo.mjs — prepare an offline, migration-silent scenes.json + agent settings
 * for the hero-demo recording (docs/demo/RECORDING.md).
 *
 *   node docs/demo/seed-demo.mjs <globalDir> <projectDir> <agentDir> <repoDir>
 *
 * v0.19.2+ 布局约定：录制时 PI_SCENES_DIR === PI_CODING_AGENT_DIR（与真实世界默认一致），
 * 因此把 globalDir 与 agentDir 指向同一目录即可消除「双 store」错位
 * （core 探测 $SIZES_DIR/npm|git，pi 装载 agent dir 的 npm|git——合一同目录后两者天然一致）。
 *
 * Why this exists (see Feng-H/pi-scenes#43):
 *   - On a fresh PI_SCENES_DIR, the session_start preset migration wrote a fake
 *     scenes.json containing only `code-poteto`, which broke `/scene init --minimal`
 *     → `/scene office`. Seeding a legal file keeps `migratePresets()` idempotent →
 *     silent boot. (Fixed in v0.19.3 — the seed keeps that guarantee for old versions.)
 *   - Seeded scenes: **code-matt-pocock（完整，含 mattpocock bundle）+ office（完整，含
 *     anthropics bundle 子集）**——分镜需要在两个场景间展示「换活儿换装备」的真实对比；
 *     code-poteto 仅保留条目（packages 置空，不上镜）以让启动迁移保持静默。
 *   - Pre-warm（网络操作，录制时在 Hide 段执行，不上镜）：npm 安装 pi-lens /
 *     pi-subagents / pi-docparser；git 浅克隆 mattpocock/skills + anthropics/skills
 *     到 agent npm|git store —— 切换/加载全程离线、秒级。见 RECORDING.md 的 Hide 块。
 *   - Assets (dirs / vendored files / schema) are deliberately NOT created here so the
 *     in-tape init has something to scaffold.
 *   - All `~/.pi/agent/scenes/...` paths are rewritten to absolute seed paths
 *     (expandHome maps `~` to the real HOME). The real ~/.pi/agent is never touched.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { makeCore } from "../../extensions/scenes.ts";

const [globalDir, projectDir, agentDir, repoDir] = process.argv.slice(2);
if (!globalDir || !projectDir || !agentDir || !repoDir) {
	console.error("usage: seed-demo.mjs <globalDir> <projectDir> <agentDir> <repoDir>");
	process.exit(1);
}

// Full scaffold in a throwaway dir → harvest the preset template (presetTemplate() isn't exported).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-seed-"));
const coreFull = makeCore(tmp, path.join(tmp, "proj"));
coreFull.scaffold({});
const full = JSON.parse(fs.readFileSync(path.join(tmp, "scenes.json"), "utf8"));

// Seed: curated coding + office scenes intact（分镜主角）；code-poteto 仅占位（packages 置空，不上镜）。
const potetoPlaceholder = (({ packages: _packages, ...rest }) => rest)(full.scenes["code-poteto"]);
let cfg = {
	$schema: "./scenes.schema.json",
	lang: getLangDefault(),
	common: { ...full.common, packages: [repoDir] },
	scenes: {
		"code-matt-pocock": full.scenes["code-matt-pocock"],
		office: full.scenes.office,
		"code-poteto": potetoPlaceholder,
	},
};

// 语言缺省跟随环境（与运行时优先级一致；env > en）
function getLangDefault() {
	return (process.env.PI_SCENES_LANG ?? "").trim().toLowerCase().startsWith("zh") ? "zh" : "en";
}

// Rewrite vendored `~/.pi/agent/scenes/...` skill/prompt paths to the seed dir
// (expandHome maps `~` to the real HOME — we must never read/write there).
const prefix = path.join(globalDir, "scenes") + "/";
let json = JSON.stringify(cfg, null, 2);
json = json.split('"~/.pi/agent/scenes/').join('"' + prefix);
fs.writeFileSync(path.join(globalDir, "scenes.json"), json);

// Fresh agent dir: load the local repo as the only package, keep the familiar look.
fs.mkdirSync(agentDir, { recursive: true });
fs.writeFileSync(
	path.join(agentDir, "settings.json"),
	JSON.stringify(
		{
			theme: "dark",
			defaultModel: "zai/glm-5.3-flash",
			defaultProvider: "magpie",
			enabledModels: ["magpie/**"],
			defaultThinkingLevel: "medium",
			packages: [repoDir],
		},
		null,
		2,
	),
);

console.log(`seeded ${path.join(globalDir, "scenes.json")} (code-matt-pocock + office intact, code-poteto placeholder, offline identities)`);
console.log(`agent dir: ${agentDir} (PI_SCENES_DIR === PI_CODING_AGENT_DIR)`);
