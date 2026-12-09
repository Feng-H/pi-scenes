/**
 * v0.19 i18n：PI_SCENES_LANG=zh 时输出中文（独立进程：node --test 每文件一进程，
 * env 在动态 import 之前设置）。
 *   node --test "test/*.test.mjs"
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-i18n-"));
process.env.PI_SCENES_DIR = dir;
process.env.PI_SCENES_PROJECT_DIR = path.join(dir, "proj");
process.env.PI_SCENES_LANG = "zh";

// ⚠️ 动态 import：env 必须在模块求值前生效（同 scenes-command.test.mjs 的隔离方式）
const mod = await import("../extensions/scenes.ts");
const scenesExtension = mod.default;
const makeCore = mod.makeCore;

function makeHarness() {
	const notes = [];
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const ctx = {
		ui: {
			notify: (m, l) => notes.push([m, l ?? "info"]),
			confirm: async () => false,
			select: async () => null,
		},
		reload: async () => {},
	};
	return { notes, ctx, handler: () => handler };
}

test("zh：doctor 输出中文标题", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: ["./nope"] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));

	const { notes, ctx, handler } = makeHarness();
	await handler()("doctor", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("场景体检")), JSON.stringify(notes));
});

test("zh：measure 输出中文标签", async () => {
	const { notes, ctx, handler } = makeHarness();
	await handler()("measure office", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("当前：")), JSON.stringify(notes));
	assert.ok(notes.some(([m]) => String(m).includes("差值")), JSON.stringify(notes));
});

test("zh：切换回执为中文", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: { coding: { packages: ["npm:pi-scenes"], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));

	const { notes, ctx, handler } = makeHarness();
	await handler()("coding", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("已切换到")), JSON.stringify(notes));
	assert.ok(notes.some(([m]) => String(m).includes("估算 tokens")), JSON.stringify(notes));
});

test("zh：scaffold 预设描述为中文", () => {
	const core = makeCore(dir, path.join(dir, "proj"));
	fs.rmSync(path.join(dir, "scenes.json"), { force: true });
	core.scaffold();
	const cfg = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
	assert.match(cfg.scenes.office.description, /办公/);
	assert.match(cfg.common.description, /通用层/);
});

test("v0.20.2 搜索面板中文标签", async () => {
	const rows = [
		{ name: "sales", description: "销售流程", source: "acme/presets", registry: "acme/registry", keywords: ["crm"], installed: false, spec: "acme/presets" },
	];
	let comp = null;
	const ctx = {
		mode: "tui",
		ui: {
			notify: () => {},
			custom: async (factory) => {
				comp = factory({ requestRender: () => {} }, { fg: (_c, s) => s }, { matches: () => false }, () => {});
			},
		},
	};
	await mod.showSearchTui(ctx, { query: null, rows, errors: [] }, { install: async () => {} });
	const out = comp.render(100).join("\n");
	assert.ok(out.includes("注册表：acme/registry"), out);
	assert.ok(out.includes("关键词：crm"), out);
	assert.ok(out.includes("输入以过滤"), out);
});
