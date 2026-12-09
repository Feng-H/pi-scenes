/**
 * v0.20.2 交互式搜索面板：渲染 / 键位 / 安装注入。
 * 纯状态机测试，不联网；install 通过 deps 注入。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { filterSearchRows, showSearchTui } from "../extensions/scenes.ts";

const ROWS = [
	{
		name: "sales",
		description: "sales workflow with crm",
		source: "acme/presets",
		ref: "v1",
		path: "pkg",
		registry: "Feng-H/pi-scenes-presets",
		keywords: ["crm", "hubspot"],
		installed: false,
		spec: "https://github.com/acme/presets/tree/v1/pkg",
	},
	{
		name: "research",
		description: "deep research",
		source: "acme/research",
		registry: "acme/registry",
		installed: true,
		spec: "acme/research",
	},
];

function harness() {
	const state = { comp: null, closed: false, installs: [], notes: [] };
	const ctx = {
		mode: "tui",
		ui: {
			notify: (m) => state.notes.push(m),
			custom: async (factory) => {
				const tui = { requestRender: () => {} };
				const theme = { fg: (_c, s) => s };
				const kb = {
					matches: (data, action) =>
						({ "tui.select.up": "UP", "tui.select.down": "DOWN", "tui.select.confirm": "ENTER", "tui.select.cancel": "ESC" })[action] === data,
				};
				state.comp = factory(tui, theme, kb, () => {
					state.closed = true;
				});
			},
		},
	};
	const deps = {
		install: async (spec, row) => {
			state.installs.push({ spec, name: row.name });
		},
	};
	return { ctx, state, deps };
}

const plain = (lines) => lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));

test("search-tui：80 列渲染列表 + 选中项预览", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	const out = plain(state.comp.render(80));
	assert.ok(out[0].includes("pi-scenes search"), out[0]);
	assert.ok(out.some((l) => l.includes("sales")), out.join("\n"));
	assert.ok(out.some((l) => l.includes("research")), out.join("\n"));
	assert.ok(out.some((l) => l.includes("sales workflow with crm")), out.join("\n"));
	assert.ok(out.some((l) => l.includes("https://github.com/acme/presets/tree/v1/pkg")), out.join("\n"));
	assert.ok(out.some((l) => l.includes("crm, hubspot")), out.join("\n"));
});

test("search-tui：40 列不超宽，降级为单栏", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	const out = plain(state.comp.render(40));
	for (const line of out) assert.ok(line.length <= 40, `${line.length}: ${line}`);
	assert.ok(!out.some((l) => l.includes(" │ ")), "窄屏不应有分栏");
	assert.ok(out.some((l) => l.includes("sales workflow with crm")), "窄屏预览仍可读");
});

test("search-tui：已安装标记 + 注册表错误可见", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: ["registry unreachable: acme/registry"] }, deps);
	const out = plain(state.comp.render(100)).join("\n");
	assert.ok(out.includes("research ✓"), out);
	assert.ok(out.includes("registry unreachable"), out);
});

test("search-tui：Esc 关闭且不安装", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	state.comp.handleInput("ESC");
	assert.equal(state.closed, true);
	assert.deepEqual(state.installs, []);
});

test("search-tui：Enter 两次安装一次，spec 含 ref/path", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	state.comp.handleInput("ENTER");
	assert.deepEqual(state.installs, [], "第一次 Enter 只进入确认态");
	state.comp.handleInput("ENTER");
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(state.installs, [{ spec: "https://github.com/acme/presets/tree/v1/pkg", name: "sales" }]);
	assert.equal(state.closed, false, "安装后面板保持打开");
});

test("search-tui：Enter 后 Esc 取消确认，不安装", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	state.comp.handleInput("ENTER");
	state.comp.handleInput("ESC");
	assert.equal(state.closed, false, "第一次 Esc 只取消确认态");
	assert.deepEqual(state.installs, []);
	state.comp.handleInput("ESC");
	assert.equal(state.closed, true);
});

test("search-tui：输入过滤 + 退格恢复", async () => {
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows: ROWS, errors: [] }, deps);
	for (const ch of "hubspot") state.comp.handleInput(ch);
	let out = plain(state.comp.render(80)).join("\n");
	assert.ok(out.includes("sales"), out);
	assert.ok(!out.includes("research"), out);
	for (let i = 0; i < "hubspot".length; i++) state.comp.handleInput("\x7f");
	out = plain(state.comp.render(80)).join("\n");
	assert.ok(out.includes("research"), out);
});

test("search-tui：filterSearchRows 大小写不敏感，覆盖 name/description/keywords", () => {
	assert.deepEqual(filterSearchRows(ROWS, "CRM").map((r) => r.name), ["sales"]);
	assert.deepEqual(filterSearchRows(ROWS, "deep").map((r) => r.name), ["research"]);
	assert.deepEqual(filterSearchRows(ROWS, "RESEARCH").map((r) => r.name), ["research"]);
	assert.equal(filterSearchRows(ROWS, "").length, 2);
});

test("search-tui：长列表滚动，选中项始终可见", async () => {
	const rows = Array.from({ length: 12 }, (_, i) => ({
		name: `r${String(i + 1).padStart(2, "0")}`,
		description: `row ${i + 1}`,
		source: "acme/x",
		registry: "acme/x",
		installed: false,
		spec: "acme/x",
	}));
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows, errors: [] }, deps);
	for (let i = 0; i < 11; i++) state.comp.handleInput("DOWN");
	const out = plain(state.comp.render(80));
	const marker = out.find((l) => l.trimStart().startsWith("› "));
	assert.ok(marker && marker.includes("r12"), out.join("\n"));
});

test("search-tui：builtin 行不安装，只提示内置命令", async () => {
	const rows = [{ name: "office", description: "docs", source: "Feng-H/pi-scenes", registry: "Feng-H/pi-scenes-presets", builtin: true, installed: false, spec: "Feng-H/pi-scenes" }];
	const { ctx, state, deps } = harness();
	await showSearchTui(ctx, { query: null, rows, errors: [] }, deps);
	state.comp.handleInput("ENTER");
	state.comp.handleInput("ENTER");
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(state.installs, []);
	assert.ok(plain(state.comp.render(80)).join("\n").includes("/scene office"), plain(state.comp.render(80)).join("\n"));
});
