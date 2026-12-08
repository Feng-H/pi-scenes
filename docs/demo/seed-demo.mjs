#!/usr/bin/env node
/**
 * seed-demo.mjs — prepare an offline, migration-silent scenes.json + agent settings
 * for the hero-demo recording (docs/demo/RECORDING.md).
 *
 *   node docs/demo/seed-demo.mjs <globalDir> <projectDir> <agentDir> <repoDir>
 *
 * Why this exists (see Feng-H/pi-scenes#43):
 *   - On a fresh PI_SCENES_DIR, the session_start preset migration writes a fake
 *     scenes.json containing only `code-poteto`, which breaks `/scene init --minimal`
 *     → `/scene office`. Seeding a legal file (common + office + code-poteto) makes
 *     `migratePresets()` idempotent → silent boot.
 *   - `common.packages` points at the local repo (same identity the fresh agent dir
 *     loads), so switching never pulls npm packages mid-recording. `office` drops its
 *     packages too (offline recording); the est.-tokens receipt still works off the
 *     assets that `/scene init --minimal` scaffolds on camera.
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

// Minimal seed: common + office (+ code-poteto so the migration is a no-op).
// office drops its packages (npm:pi-docparser, anthropics/skills) for offline recording.
const office = (({ packages, ...rest }) => rest)(full.scenes.office);
let cfg = {
	$schema: "./scenes.schema.json",
	common: { ...full.common, packages: [repoDir] },
	scenes: {
		office,
		"code-poteto": full.scenes["code-poteto"],
	},
};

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

console.log(`seeded ${path.join(globalDir, "scenes.json")} (common + office + code-poteto, offline identities)`);
