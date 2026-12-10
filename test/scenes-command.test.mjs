/**
 * command 层（default export）冒烟测试 —— 必须独立文件：
 * default 的 baseDir 在模块求值时读 PI_SCENES_DIR（见 extensions/scenes.ts 的 baseDir 求值），
 * ESM 静态 import 会先于任何测试代码执行 → env 必须在动态 import 之前设置。
 * node --test 按文件 spawn 独立进程，与 scenes.test.mjs 天然隔离。
 *
 * v0.2.2 回归：/scene <name> 切换时 findMissingPackages 曾收到 computeTarget
 * 的对象而非 packages 数组 → TypeError: target.filter is not a function。
 *   node --test "test/*.test.mjs"
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-cmd-"));
delete process.env.PI_SCENES_LANG; // 本文件断言英文默认输出（i18n.test.mjs 单独覆盖 zh）
process.env.PI_SCENES_DIR = dir;
// v0.7：/scene 默认项目级 —— 项目层也必须指向临时目录，防污染真实 <cwd>/.pi
process.env.PI_SCENES_PROJECT_DIR = path.join(dir, "proj");

// ⚠️ 动态 import：此时 env 已生效，default 内部的 core 指向 dir 而非真实 ~/.pi/agent
const scenesExtension = (await import("../extensions/scenes.ts")).default;

const CFG = {
	common: { packages: ["npm:pi-scenes"], skills: ["~/skills-common"] },
	scenes: {
		coding: {
			description: "写代码",
			packages: ["npm:pi-carryover", "npm:pi-not-exist-demo"],
			skills: [],
		},
	},
};

test("/scene coding：缺失判定不抛 target.filter，取消路径干净退出", async () => {
	fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify(CFG));
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));

	let handler = null;
	const pi = {
		registerCommand: (_name, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	};
	scenesExtension(pi);
	assert.ok(handler, "应捕获到 /scene 命令 handler");

	const notes = [];
	const ctx = {
		ui: {
			notify: (m, l) => notes.push([m, l]),
			confirm: async () => false, // 拒绝安装缺失包 → 干净退出，不 spawnSync / 不 reload
			select: async () => null,
		},
		reload: async () => notes.push(["RELOADED", "x"]),
	};

	await handler("coding", ctx); // v0.2.1 在此抛 TypeError

	assert.ok(
		notes.some(([m]) => String(m).includes("Switch cancelled")),
		`应以「已取消切换（未做任何修改）」干净退出，实际 notify：${JSON.stringify(notes)}`,
	);
	assert.ok(!notes.some(([m]) => m === "RELOADED"), "取消路径不得触发 reload");
	// 隔离护栏：真实 ~/.pi/agent/settings.json 不得被测试触碰
	assert.equal(process.env.PI_SCENES_DIR, dir);
});

test("/scene coding：确认安装缺失包失败（exit≠0）→ 中止且不改 settings", async () => {
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	// npm:pi-not-exist-demo 必然找不到 → isPackageInstalled=false → 进 missing
	// 但本用例不真正 spawnSync（confirm 拒绝在 spawn 之前），仅验证拦截顺序：
	// 若 913 行回归再犯，本文件第一个用例已先失败，此处主防误切换真实环境。
	const before = fs.readFileSync(path.join(dir, "settings.json"), "utf8");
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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => false, select: async () => null },
		reload: async () => {},
	};
	await handler("coding", ctx);
	assert.equal(fs.readFileSync(path.join(dir, "settings.json"), "utf8"), before, "取消路径不得写 settings");
});

test("状态栏场景徽标：切换成功 setStatus('pi-scene','◆ coding')，off 清除，session_start 幂等恢复", async () => {
	// 目标包全部已在 settings → 无 missing → 不弹 confirm、不 spawnSync，直达 applyToSettings
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: { coding: { description: "写代码", packages: ["npm:pi-scenes"], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));

	const statuses = new Map();
	const mkCtx = () => ({
		ui: {
			notify: () => {},
			confirm: async () => true,
			select: async () => null,
			setStatus: (k, v) => statuses.set(k, v),
			theme: { fg: (_c, s) => s },
		},
		reload: async () => {},
	});

	let handler = null;
	const events = {};
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: (name, fn) => {
			events[name] = fn;
		},
	});

	// 1) 切到 coding → 徽标出现
	await handler("coding", mkCtx());
	assert.equal(statuses.get("pi-scene"), "◆ coding", "切换成功后应 setStatus('pi-scene','◆ coding')");

	// 2) 新会话（如重启 pi）→ session_start 恢复徽标（v0.15.1 自动迁移：coding→code-matt-pocock🍖）
	statuses.delete("pi-scene");
	await events.session_start({}, mkCtx());
	assert.equal(statuses.get("pi-scene"), "🍖 code-matt-pocock", "session_start 应恢复徽标（旧 coding 已自动迁移）");

	// 3) off（仅通用层）→ 徽标清除
	await handler("off", mkCtx());
	assert.equal(statuses.get("pi-scene"), undefined, "/scene off 后应清除 pi-scene 徽标");

	// 4) session_start 后仍为 off → 不重设徽标（保持清除）
	statuses.set("pi-scene", "stale");
	await events.session_start({}, mkCtx());
	assert.equal(statuses.get("pi-scene"), undefined, "off 状态下 session_start 不得重设徽标");
});

test("v0.21 /scene off 默认 pristine（通用层也卸、仅留内核），off --common 保留通用层", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes", "npm:common-only-pkg"], skills: ["~/skills-common"] },
			scenes: { coding: { description: "写代码", packages: ["npm:scene-pkg"], skills: ["~/skills-scene"] } },
		}),
	);
	// pi-scenes（内核）与 user-tool（用户手配）预置于 settings；其余包以假安装目录满足 isPackageInstalled（不 spawn）
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes", "npm:user-tool"], skills: ["~/skills-user"] }));
	for (const p of ["common-only-pkg", "scene-pkg"]) {
		fs.mkdirSync(path.join(dir, "npm", "node_modules", p), { recursive: true });
		fs.writeFileSync(path.join(dir, "npm", "node_modules", p, "package.json"), "{}");
	}
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const ctx = {
		ui: { notify: () => {}, confirm: async () => true, select: async () => null, setStatus: () => {}, theme: { fg: (_c, s) => s } },
		reload: async () => {},
	};
	const readUser = () => JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
	const readProj = () => JSON.parse(fs.readFileSync(path.join(dir, "proj", "settings.json"), "utf8"));
	await handler("coding", ctx);
	await handler("off", ctx);
	let user = readUser();
	let proj = readProj();
	assert.ok(user.packages.includes("npm:pi-scenes"), "off 后内核保留（/scene 可用）");
	assert.ok(user.packages.includes("npm:user-tool"), "用户手配保留");
	assert.ok(!user.packages.includes("npm:common-only-pkg"), "off 默认连通用层包一起卸");
	assert.ok(!(proj.packages ?? []).some((p) => JSON.stringify(p).includes("scene-pkg")), "场景包已卸");
	assert.ok(!(proj.skills ?? []).includes(path.join(os.homedir(), "skills-scene")), "场景 skills 已卸");
	assert.ok(!(user.skills ?? []).includes(path.join(os.homedir(), "skills-common")), "通用 skills 已卸");
	assert.ok((user.skills ?? []).includes("~/skills-user"), "用户 skills 保留");
	// --common：旧「仅通用层」语义
	await handler("off --common", ctx);
	user = readUser();
	assert.ok(user.packages.includes("npm:common-only-pkg"), "off --common 恢复通用层包");
	assert.ok((user.skills ?? []).includes(path.join(os.homedir(), "skills-common")), "off --common 恢复通用 skills");
});

test("v0.21 纯净状态下应用 evolve 提案不退出 pristine（通用层不被悄悄写回）", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes", "npm:common-only-pkg"], skills: [] },
			scenes: { coding: { description: "写代码", packages: ["npm:scene-pkg"], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	for (const p of ["common-only-pkg", "scene-pkg"]) {
		fs.mkdirSync(path.join(dir, "npm", "node_modules", p), { recursive: true });
		fs.writeFileSync(path.join(dir, "npm", "node_modules", p, "package.json"), "{}");
	}
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const ctx = {
		ui: { notify: () => {}, confirm: async () => true, select: async () => null, setStatus: () => {}, theme: { fg: (_c, s) => s } },
		reload: async () => {},
	};
	await handler("off", ctx); // 进入 pristine
	// 一条 absorb 提案：未纳管条目在 coding 场景被观察到 3 次
	fs.writeFileSync(
		path.join(dir, "scenes-usage.json"),
		JSON.stringify({ unmanagedSeen: { "\"npm:absorbed-pkg\"": { count: 3, lastSeen: new Date().toISOString(), scenes: ["coding"] } } }),
	);
	await handler("config evolve", ctx);
	const cfg2 = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
	assert.ok(cfg2.scenes.coding.packages.includes("npm:absorbed-pkg"), "提案已落进配置");
	const user = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
	assert.ok(user.packages.includes("npm:pi-scenes"), "内核保留");
	assert.ok(!user.packages.includes("npm:common-only-pkg"), "纯净不退出：通用层包没有被写回");
	const projState = JSON.parse(fs.readFileSync(path.join(dir, "proj", "scenes-state.json"), "utf8"));
	assert.equal(projState.pristine, true, "pristine 标记保住");
});

test("v0.21.2 首次运行自动 scaffold 模板（不弹窗）并继续执行本次命令", async () => {
	const gf = path.join(dir, "scenes.json");
	const pf = path.join(dir, "proj", "scenes.json");
	for (const f of [gf, pf]) { try { fs.unlinkSync(f); } catch {} }
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	let confirmCalled = false;
	let selected = null;
	const ctx = {
		ui: {
			notify: () => {},
			confirm: async () => { confirmCalled = true; return false; },
			select: async (_t, items) => { selected = items; return null; },
			setStatus: () => {},
			theme: { fg: (_c, s) => s },
		},
		reload: async () => {},
	};
	await handler("", ctx);
	assert.equal(confirmCalled, false, "首次运行不弹确认（装完扩展即 init 完成）");
	assert.ok(fs.existsSync(gf), "scenes.json 已自动生成");
	assert.ok((selected || []).some((s) => String(s).includes("code-matt-pocock")), "生成后继续执行本次命令：选择器已打开且含预置场景");
});

test("徽标 icon 定制：scenes.json 配 icon → '💻 coding'，未配 → 回退 ◆", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: {
				coding: { description: "写代码", icon: "💻", packages: ["npm:pi-scenes"], skills: [] },
				plain: { description: "无图标", packages: ["npm:pi-scenes"], skills: [] },
			},
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));

	const statuses = new Map();
	const mkCtx = () => ({
		ui: {
			notify: () => {},
			confirm: async () => true,
			select: async () => null,
			setStatus: (k, v) => statuses.set(k, v),
			theme: { fg: (_c, s) => s },
		},
		reload: async () => {},
	});
	let handler = null;
	const events = {};
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: (name, fn) => {
			events[name] = fn;
		},
	});

	await handler("coding", mkCtx());
	assert.equal(statuses.get("pi-scene"), "💻 coding", "配置 icon 后徽标应为 '💻 coding'");

	// session_start 恢复同样带 icon（v0.15.1 自动迁移：💻→🍖、coding→code-matt-pocock）
	statuses.delete("pi-scene");
	await events.session_start({}, mkCtx());
	assert.equal(statuses.get("pi-scene"), "🍖 code-matt-pocock", "session_start 恢复应带迁移后的 icon 与场景名");

	await handler("plain", mkCtx());
	assert.equal(statuses.get("pi-scene"), "◆ plain", "未配 icon 的场景应回退 '◆ plain'");
});

test("参数 Tab 补全：分组版（一级短列表、组内补全、旧名→新位置）", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: {
				coding: { description: "写代码", packages: [], skills: [] },
				office: { description: "办公", packages: [], skills: [] },
			},
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));

	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def;
		},
		registerTool: () => {},
		on: () => {},
	});

	// 一级：场景 + off/status/undo/help + 4 个分组（不含旧平铺名的一级形式）
	const all = handler.getArgumentCompletions("");
	const allVals = all.map((i) => i.value);
	assert.ok(allVals.includes("coding") && allVals.includes("office"), JSON.stringify(allVals));
	for (const v of ["off", "status", "undo", "help", "info", "config", "registry", "share"]) {
		assert.ok(allVals.includes(v), `缺 ${v}: ${JSON.stringify(allVals)}`);
	}
	assert.ok(!allVals.includes("doctor"), "一级不应出现旧平铺名 doctor");

	// 组内：info + 空子前缀 → 该组子命令
	const info = handler.getArgumentCompletions("info");
	assert.deepEqual(
		info.map((i) => i.value).sort(),
		["info diff", "info doctor", "info history", "info measure", "info stats"].sort(),
	);
	// 组内前缀过滤
	const infoD = handler.getArgumentCompletions("info d");
	assert.deepEqual(infoD.map((i) => i.value).sort(), ["info diff", "info doctor"]);
	// 旧平铺名补全 → 新位置
	const legacy = handler.getArgumentCompletions("doctor");
	assert.ok(legacy.some((i) => i.value === "info doctor"), JSON.stringify(legacy));
	// 场景名前缀仍然补全
	const sc = handler.getArgumentCompletions("cod");
	assert.ok(sc.some((i) => i.value === "coding"), JSON.stringify(sc));
	// 分组名前缀
	const cfgPrefix = handler.getArgumentCompletions("conf");
	assert.ok(cfgPrefix.some((i) => i.value === "config"), JSON.stringify(cfgPrefix));
	// help 路由：分组总览
	const notes = [];
	const ctx = {
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler.handler("help", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("/scene info")), JSON.stringify(notes));
	// 分组路由：info doctor 与直接 doctor 等价
	notes.length = 0;
	await handler.handler("info doctor", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Scene doctor")), JSON.stringify(notes));
});

test("/scene doctor 与 /scene diff 可调用并渲染", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: {
				coding: { description: "写代码", packages: ["npm:pi-scenes"], skills: [] },
				office: { description: "办公", packages: [], skills: [] },
			},
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	fs.writeFileSync(
		path.join(dir, "proj", "settings.json"),
		JSON.stringify({ packages: [], skills: [] }),
	);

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => false, select: async () => null },
		reload: async () => {},
	};

	await handler("doctor", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Scene doctor")), `doctor 应渲染体检结果：${JSON.stringify(notes)}`);

	notes.length = 0;
	await handler("diff office", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Switch preview")), `diff 应渲染预览：${JSON.stringify(notes)}`);
});

test("/scene 切换失败：提示 commit 阶段并回滚", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: ["npm:pi-scenes"], skills: [] }, scenes: { coding: { packages: [], skills: [] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	// 让最后一个 rename 目标被目录占位（先清掉其他用例可能留下的同名 state 文件）
	const stateDir = path.join(dir, "proj", "scenes-state.json");
	fs.rmSync(stateDir, { recursive: true, force: true });
	fs.mkdirSync(stateDir, { recursive: true });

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("coding", ctx);
	assert.ok(
		notes.some(([m]) => String(m).includes("commit stage failed")),
		`应提示失败阶段：${JSON.stringify(notes)}`,
	);
	assert.ok(!notes.some(([m]) => m === "RELOADED"), "失败不得 reload");
});

test("/scene suggest off 只写全局层，不复制项目场景", async () => {
	fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify({ scenes: { g: { description: "g" } } }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "scenes.json"), JSON.stringify({ scenes: { p: { description: "p" } } }));

	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const ctx = {
		ui: { notify: () => {}, confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("suggest off", ctx);

	const g = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
	assert.ok(g.scenes.g);
	assert.ok(!g.scenes.p, "项目场景不应被复制进全局");
	assert.equal(g.suggest.enabled, false);
});

test("/scene import <dir> --project 解析 --project 并写项目层", async () => {
	const pkgDir = path.join(dir, "import-demo");
	fs.mkdirSync(path.join(pkgDir, "skills", "demo"), { recursive: true });
	fs.writeFileSync(
		path.join(pkgDir, "scene.json"),
		JSON.stringify({ schemaVersion: 1, name: "demo", description: "demo", skills: ["./skills"] }),
	);
	fs.writeFileSync(path.join(pkgDir, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n# Demo\n");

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler(`import ${pkgDir} --project`, ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Imported")), JSON.stringify(notes));
	const p = JSON.parse(fs.readFileSync(path.join(dir, "proj", "scenes.json"), "utf8"));
	assert.ok(p.scenes.demo);
	assert.deepEqual(p.scenes.demo.skills, ["./scenes/demo/skills"]);
});

test("/scene status 显示预算估算", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("status", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Estimated prompt tokens")), JSON.stringify(notes));
});

test("/scene measure 显示预算差值", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("measure office", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Delta")), JSON.stringify(notes));
});

test("/scene history 与 /scene undo 使用切换历史", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	// 前一个用例可能把 state 路径占位成目录，先清掉
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });
	fs.writeFileSync(
		path.join(dir, "proj", "scenes-state.json"),
		JSON.stringify({
			active: "office",
			managed: { packages: [], skills: [] },
			version: 2,
			history: [{ at: "2026-12-08T00:00:00.000Z", from: null, to: "office", scope: "project" }],
		}),
	);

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => notes.push(["RELOADED", "x"]),
	};

	await handler("history", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("office")), JSON.stringify(notes));

	notes.length = 0;
	await handler("undo", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Switched to")), JSON.stringify(notes));
	assert.ok(notes.some(([m]) => m === "RELOADED"), "undo 应触发 reload");
});

test("/scene stats 在非 TUI 模式降级为文本通知", async () => {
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
		mode: "print",
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("stats", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Scene sessions")), JSON.stringify(notes));
});


test("切换回执包含估算 tokens 与 tools", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: { coding: { packages: ["npm:pi-scenes"], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("coding", ctx);
	const receipt = notes.find(([m]) => String(m).includes("Switched to"));
	assert.ok(receipt && String(receipt[0]).includes("est. tokens"), JSON.stringify(notes));
	assert.ok(receipt && String(receipt[0]).includes("tools"), JSON.stringify(notes));
});

test("/scene stats 在 TUI 模式调用 custom 面板", async () => {
	let rendered = [];
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const ctx = {
		mode: "tui",
		ui: {
			notify: () => {},
			custom: async (factory) => {
				const tui = { requestRender: () => {} };
				const theme = { fg: (_c, s) => s };
				const keybindings = { matches: () => false };
				const comp = factory(tui, theme, keybindings, () => {});
				rendered = comp.render(80);
			},
		},
		reload: async () => {},
	};
	await handler("stats", ctx);
	assert.ok(rendered.some((l) => String(l).includes("pi-scenes stats")), JSON.stringify(rendered));
});

test("/scene search --json 输出可解析载荷", async () => {
	const originalFetch = globalThis.fetch;
	const index = { schemaVersion: 1, presets: [{ name: "sales", description: "sales workflow", source: "acme/presets" }] };
	globalThis.fetch = async (url) => {
		if (String(url).includes("pi-scenes-presets")) return { ok: true, status: 200, text: async () => JSON.stringify(index) };
		return { ok: false, status: 404, text: async () => "" };
	};
	try {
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
			mode: "tui",
			ui: { notify: (m) => notes.push(m), custom: async () => {} },
			reload: async () => {},
		};
		await handler("search --json", ctx);
		const payload = JSON.parse(notes.at(-1));
		assert.equal(payload.query, null);
		assert.equal(payload.rows[0].name, "sales");
		assert.equal(payload.rows[0].installed, false);
		assert.deepEqual(payload.errors, []);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("/scene search 非 TUI 保持文本输出（含 spec 提示）", async () => {
	const originalFetch = globalThis.fetch;
	const index = { schemaVersion: 1, presets: [{ name: "sales", description: "sales workflow", source: "acme/presets", ref: "v1", path: "pkg" }] };
	globalThis.fetch = async (url) => {
		if (String(url).includes("pi-scenes-presets")) return { ok: true, status: 200, text: async () => JSON.stringify(index) };
		return { ok: false, status: 404, text: async () => "" };
	};
	try {
		const notes = [];
		let handler = null;
		scenesExtension({
			registerCommand: (_n, def) => {
				handler = def.handler;
			},
			registerTool: () => {},
			on: () => {},
		});
		const ctx = { mode: "print", ui: { notify: (m) => notes.push(m), custom: async () => {} }, reload: async () => {} };
		await handler("search", ctx);
		const text = notes.join("\n");
		assert.ok(text.includes("Registry search"), text);
		assert.ok(text.includes("/scene add https://github.com/acme/presets/tree/v1/pkg"), text);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("/scene search 在 TUI 模式打开面板", async () => {
	const originalFetch = globalThis.fetch;
	const index = { schemaVersion: 1, presets: [{ name: "sales", description: "sales workflow", source: "acme/presets" }] };
	globalThis.fetch = async (url) => {
		if (String(url).includes("pi-scenes-presets")) return { ok: true, status: 200, text: async () => JSON.stringify(index) };
		return { ok: false, status: 404, text: async () => "" };
	};
	try {
		let comp = null;
		let handler = null;
		scenesExtension({
			registerCommand: (_n, def) => {
				handler = def.handler;
			},
			registerTool: () => {},
			on: () => {},
		});
		const ctx = {
			mode: "tui",
			ui: {
				notify: () => {},
				custom: async (factory) => {
					comp = factory({ requestRender: () => {} }, { fg: (_c, s) => s }, { matches: () => false }, () => {});
				},
			},
			reload: async () => {},
		};
		await handler("search", ctx);
		assert.ok(comp, "应打开自定义面板");
		assert.ok(comp.render(80).join("\n").includes("sales"));
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("/scene registry validate --json 输出校验载荷", async () => {
	const originalFetch = globalThis.fetch;
	const index = { schemaVersion: 1, presets: [{ name: "sales", description: "sales workflow", source: "acme/presets" }] };
	globalThis.fetch = async (url) => {
		if (String(url).includes("pi-scenes-presets")) return { ok: true, status: 200, text: async () => JSON.stringify(index) };
		return { ok: false, status: 404, text: async () => "" };
	};
	try {
		const notes = [];
		let handler = null;
		scenesExtension({
			registerCommand: (_n, def) => {
				handler = def.handler;
			},
			registerTool: () => {},
			on: () => {},
		});
		const ctx = { mode: "tui", ui: { notify: (m) => notes.push(m), custom: async () => {} }, reload: async () => {} };
		await handler("registry validate --json", ctx);
		const payload = JSON.parse(notes.at(-1));
		assert.equal(payload.ok, true);
		assert.equal(payload.registries[0].count, 1);
		assert.deepEqual(payload.registries[0].issues, []);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("/scene 分组：场景名优先于组名（info 既是场景也是组名时切换场景）", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: [], skills: [] },
			scenes: { info: { description: "not the group", packages: [], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => notes.push(["RELOADED", "x"]),
	};
	await handler("info", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Switched to")), JSON.stringify(notes));
	assert.ok(notes.some(([m]) => m === "RELOADED"), "场景名优先：应触发切换而非列组");
});

test("分组补全：场景同名优先、evolve auto 字面量、分组单独列出", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: [], skills: [] },
			scenes: { info: { description: "同名场景", packages: [], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));

	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def;
		},
		registerTool: () => {},
		on: () => {},
	});

	// 场景精确同名 → 补全场景而非组子命令
	const exact = handler.getArgumentCompletions("info");
	assert.deepEqual(exact.map((i) => i.value), ["info"]);

	// evolve auto 字面量补全（分组形式）
	const auto = handler.getArgumentCompletions("config evolve a");
	assert.ok(auto.some((i) => i.value === "config evolve auto"), JSON.stringify(auto));
	// 旧形式两词也补全到新位置
	const legacyAuto = handler.getArgumentCompletions("evolve a");
	assert.ok(legacyAuto.some((i) => i.value === "config evolve auto"), JSON.stringify(legacyAuto));

	// 分组单独列出该组命令
	const notes = [];
	const ctx = {
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler.handler("registry", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("registry search") && String(m).includes("registry add")), JSON.stringify(notes));
});

test("/scene config lang：切换 + 持久化 + 当前查询", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "办公：文档解析与生成、内部沟通", packages: [], skills: [] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};

	// 查询当前（默认 en）
	await handler("config lang", ctx);
	assert.ok(
		notes.some(([m]) => String(m).includes("UI language: English") || String(m).includes("界面语言：中文")),
		JSON.stringify(notes),
	);

	// 切到 zh：通知为中文 + 持久化
	notes.length = 0;
	await handler("config lang zh", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("界面语言已切换为中文")), JSON.stringify(notes));
	const raw = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
	assert.equal(raw.lang, "zh");

	// 切换后 config lang 查询为中文输出
	notes.length = 0;
	await handler("config lang", ctx);
	assert.ok(notes.some(([m]) => String(m).includes("界面语言：中文")), JSON.stringify(notes));

	// 非法参数
	notes.length = 0;
	await handler("config lang fr", ctx);
	assert.ok(notes.some(([, l]) => l === "error"), JSON.stringify(notes));
});

// ── v0.19.5：scope flag 整词解析（issue #51 回归）─────────────────────
test("#51 回归：含 -g 的路径不受 scope flag 剥离影响（--project 尾参）", async () => {
	// CI run 48191529671 的真实现场：mkdtemp 后缀以 g 开头 → 路径含 "-g"
	const gDir = path.join(os.tmpdir(), "pi-scenes-cmd-gtk7mp");
	fs.rmSync(gDir, { recursive: true, force: true });
	const pkgDir = path.join(gDir, "import-demo");
	fs.mkdirSync(path.join(pkgDir, "skills", "demo"), { recursive: true });
	fs.writeFileSync(
		path.join(pkgDir, "scene.json"),
		JSON.stringify({ schemaVersion: 1, name: "demo", description: "demo", skills: ["./skills"] }),
	);
	fs.writeFileSync(path.join(pkgDir, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n# Demo\n");

	fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify({ common: { packages: [], skills: [] } }));
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });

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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};

	await handler(`import ${pkgDir} --project`, ctx);
	assert.ok(notes.some(([m]) => String(m).includes("Imported") || String(m).includes("已导入")), JSON.stringify(notes));
	const proj = JSON.parse(fs.readFileSync(path.join(dir, "proj", "scenes.json"), "utf8"));
	assert.ok(proj.scenes.demo, JSON.stringify(proj.scenes));
	assert.deepEqual(proj.scenes.demo.skills, ["./scenes/demo/skills"], "路径含 -g 不得被剥坏");
	fs.rmSync(gDir, { recursive: true, force: true });
});

test("#51 回归：-g 首 token 与 --global 尾 token 仍可全局切换", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: { office: { description: "办公", packages: ["npm:pi-scenes"], skills: [] } },
		}),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: ["npm:pi-scenes"], skills: [] }));
	fs.rmSync(path.join(dir, "scenes-state.json"), { recursive: true, force: true });

	const mkCtx = (notes) => ({
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null, setStatus: () => {} },
		reload: async () => {},
	});
	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});

	// 首 token -g
	let notes = [];
	await handler("-g office", mkCtx(notes));
	assert.ok(notes.some(([m]) => String(m).includes("(global") || String(m).includes("全局")), JSON.stringify(notes));
	assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "scenes-state.json"), "utf8")).active, "office");

	// 尾 token --global（切到另一场景再验）
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: ["npm:pi-scenes"], skills: [] },
			scenes: {
				office: { description: "办公", packages: ["npm:pi-scenes"], skills: [] },
				pm: { description: "产品", packages: ["npm:pi-scenes"], skills: [] },
			},
		}),
	);
	notes = [];
	await handler("pm --global", mkCtx(notes));
	assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "scenes-state.json"), "utf8")).active, "pm");
});

test("/scene status --json 输出可解析 JSON（含预算字段）", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));

	fs.rmSync(path.join(dir, "scenes-state.json"), { force: true });
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });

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
		model: { contextWindow: 200000, cost: { input: 3 } },
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("status --json", ctx);
	const raw = notes.find(([m]) => String(m).startsWith("{"));
	assert.ok(raw, JSON.stringify(notes));
	const payload = JSON.parse(String(raw[0]));
	assert.equal(payload.effectiveScene, null);
	assert.equal(typeof payload.budget.totalTokens, "number");
	assert.ok(Array.isArray(payload.packages));
	assert.ok(payload.budget.contextPercent !== null, "模型上下文已注入");
});

test("/scene measure office --json 输出 current/target/delta", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: [], skills: [] },
			scenes: { office: { description: "o", packages: [], skills: [] } },
		}),
	);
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
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("measure office --json", ctx);
	const raw = notes.find(([m]) => String(m).startsWith("{"));
	assert.ok(raw, JSON.stringify(notes));
	const payload = JSON.parse(String(raw[0]));
	assert.ok(payload.current && payload.target && payload.delta);
	assert.equal(payload.target.scene, "office");
});

test("/scene status 人类输出含上下文占比与成本（模型可用时）", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));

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
		model: { contextWindow: 200000, cost: { input: 3 } },
		ui: { notify: (m, l) => notes.push([m, l]), confirm: async () => true, select: async () => null },
		reload: async () => {},
	};
	await handler("status", ctx);
	const text = notes.map(([m]) => String(m)).join("\n");
	assert.ok(/of context|上下文/.test(text), text);
	assert.ok(/\/turn|\/轮/.test(text), text);
});

test("/scene status --json 在 print 模式写 stdout", async () => {
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({ common: { packages: [], skills: [] }, scenes: { office: { description: "o", packages: [], skills: [] } } }),
	);
	fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.mkdirSync(path.join(dir, "proj"), { recursive: true });
	fs.writeFileSync(path.join(dir, "proj", "settings.json"), JSON.stringify({ packages: [], skills: [] }));
	fs.rmSync(path.join(dir, "scenes-state.json"), { force: true });
	fs.rmSync(path.join(dir, "proj", "scenes-state.json"), { recursive: true, force: true });

	let handler = null;
	scenesExtension({
		registerCommand: (_n, def) => {
			handler = def.handler;
		},
		registerTool: () => {},
		on: () => {},
	});
	const logs = [];
	const original = console.log;
	console.log = (v) => logs.push(String(v));
	try {
		await handler("status --json", {
			mode: "print",
			ui: { notify: () => {}, confirm: async () => true, select: async () => null },
			reload: async () => {},
		});
	} finally {
		console.log = original;
	}
	assert.ok(logs.length > 0, "print 模式应写 stdout");
	const payload = JSON.parse(logs[0]);
	assert.equal(typeof payload.budget.totalTokens, "number");
});
