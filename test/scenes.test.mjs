/**
 * 核心逻辑冒烟测试（不依赖 TUI / 真实 ~/.pi）：
 *   node --test "test/*.test.mjs"
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { makeCore, computeProposals, applyProposals } from "../extensions/scenes.ts";

const PI_SCENES_ZH = (process.env.PI_SCENES_LANG ?? "").trim().toLowerCase().startsWith("zh");

function tmpBase() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-test-"));
	// v0.7：项目层也指向临时目录（否则默认 <cwd>/.pi 会污染仓库）
	return { dir, core: makeCore(dir, path.join(dir, "proj")) };
}

function writeSettings(core, obj) {
	fs.writeFileSync(core.paths.settingsFile, JSON.stringify(obj, null, 2));
}

function readSettings(core) {
	return JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
}

const CFG = {
	common: {
		packages: ["npm:pi-scenes"],
		skills: ["~/skills-common"],
	},
	scenes: {
		coding: {
			description: "写代码",
			packages: ["npm:pi-carryover", { source: "npm:pi-docparser", skills: ["doc"] }],
			skills: ["~/.pi/agent/scenes/coding/skills"],
		},
		office: {
			description: "办公",
			packages: ["npm:pi-docparser"],
			skills: [],
		},
		// 前向兼容：子场景 extends 主场景
		"coding-debug": {
			extends: "coding",
			description: "调试 = coding 超集",
			packages: ["npm:pi-ask"],
			skills: ["~/skills-debug"],
		},
	},
};

test("scaffold 生成模板与目录（含预设场景）", () => {
	const { core } = tmpBase();
	const created = core.scaffold();
	assert.ok(created.some((c) => c.endsWith("scenes.json")));
	for (const s of ["common", "code-matt-pocock", "code-poteto", "office", "pm", "research", "writing", "data", "learning", "productivity"]) {
		assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, s, "skills")), s);
	}
	// 预设包均为真实 spec
	const cfg = core.loadScenes();
	assert.deepEqual(cfg.common.packages, ["npm:pi-scenes", "npm:pi-carryover"]);
	assert.ok(cfg.scenes.pm.packages.includes("npm:@juicesharp/rpiv-todo"));
	assert.ok(cfg.scenes.research.packages.includes("npm:pi-subagents"));
	assert.ok(cfg.scenes["code-matt-pocock"].packages.includes("npm:pi-lens"));
	assert.ok(cfg.scenes["code-poteto"].packages.includes("npm:pi-lens"));
	assert.ok(
		cfg.scenes["code-poteto"].packages.some((p) => typeof p === "object" && p.source === "git:github.com/backnotprop/pstack"),
	);
	assert.ok(cfg.scenes.office.packages.includes("npm:pi-docparser"));
	assert.ok(cfg.scenes.writing.packages.includes("npm:pi-web-access"));
	assert.ok(cfg.scenes.data.packages.includes("npm:pi-mcp-adapter"));
	// 二次 scaffold 不覆盖
	assert.equal(core.scaffold().length, 0);
});

test("computeTarget：通用层 ∪ 场景，~ 展开，去重", () => {
	const { core } = tmpBase();
	const t = core.computeTarget("coding", CFG);
	assert.deepEqual(t.packages, ["npm:pi-scenes", "npm:pi-carryover", { source: "npm:pi-docparser", skills: ["doc"] }]);
	assert.deepEqual(t.skills, [path.join(os.homedir(), "skills-common"), expand("~/"), ].slice(0, 1).concat([path.join(os.homedir(), ".pi/agent/scenes/coding/skills")]));
	// off → 仅通用层
	const t2 = core.computeTarget(null, CFG);
	assert.deepEqual(t2.packages, ["npm:pi-scenes"]);
});

function expand(p) {
	return p === "~" ? os.homedir() : p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

test("resolveScene：extends 链 union + 环检测", () => {
	// 错误文案随 PI_SCENES_LANG 变化（英文 cycle / 中文 环）——断言双语任一命中
	const cycleRe = PI_SCENES_ZH ? /环/ : /cycle/;
	const notFoundRe = PI_SCENES_ZH ? /不存在/ : /Scene not found/;
	const { core } = tmpBase();
	const m = core.resolveScene("coding-debug", CFG);
	// 沿链合并：子场景自身在前，父场景在后（union 顺序无功能影响）
	assert.deepEqual(m.packages, ["npm:pi-ask", "npm:pi-carryover", { source: "npm:pi-docparser", skills: ["doc"] }]);
	const cyclic = { scenes: { a: { extends: "b" }, b: { extends: "a" } } };
	assert.throws(() => core.resolveScene("a", cyclic), cycleRe);
	assert.throws(() => core.resolveScene("nope", CFG), notFoundRe);
});

test("切换：注入 managed、保留用户条目、切走精确摘除", () => {
	const { core } = tmpBase();
	writeSettings(core, {
		theme: "dark",
		packages: ["npm:pi-anywhere"], // 用户手工配置
	});

	// → coding
	let r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined);
	let s = readSettings(core);
	assert.equal(s.theme, "dark"); // 其他键不动
	assert.deepEqual(s.packages, ["npm:pi-anywhere", "npm:pi-scenes", "npm:pi-carryover", { source: "npm:pi-docparser", skills: ["doc"] }]);
	assert.deepEqual(s.skills, [path.join(os.homedir(), "skills-common"), path.join(os.homedir(), ".pi/agent/scenes/coding/skills")]);
	assert.equal(r.addedPackages.length, 3);
	assert.equal(core.loadState().active, "coding");
	assert.equal(core.loadState().managed.packages.length, 3);

	// → office：摘掉 coding 独有，保留通用与用户条目
	r = core.applyToSettings(core.computeTarget("office", CFG), "office", undefined);
	s = readSettings(core);
	assert.deepEqual(s.packages, ["npm:pi-anywhere", "npm:pi-scenes", "npm:pi-docparser"]);
	// coding 的 skill 目录被摘除
	assert.ok(!s.skills.includes(path.join(os.homedir(), ".pi/agent/scenes/coding/skills")));
	// removed 计 3：carryover、object-form docparser，外加通用层 pi-scenes（摘了又加回，报告忠实）
	assert.equal(r.removedPackages.length, 3);
	assert.equal(r.addedPackages.length, 2); // pi-scenes 重加 + pi-docparser 新入

	// → off：仅通用层
	core.applyToSettings(core.computeTarget(null, CFG), null, undefined);
	s = readSettings(core);
	assert.deepEqual(s.packages, ["npm:pi-anywhere", "npm:pi-scenes"]);
	assert.equal(core.loadState().active, null);
});

test("borrowed：目标条目用户已手配 → 不纳管，切走保留", () => {
	const { core } = tmpBase();
	writeSettings(core, { packages: ["npm:pi-docparser"] }); // office 场景也用它

	const r = core.applyToSettings(core.computeTarget("office", CFG), "office", undefined);
	assert.deepEqual(r.borrowedPackages, ["npm:pi-docparser"]);
	assert.ok(!core.loadState().managed.packages.some((p) => p === "npm:pi-docparser"));

	// 切到 coding（不含裸 pi-docparser）→ 用户的手配保留
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined);
	const s = readSettings(core);
	assert.ok(s.packages.includes("npm:pi-docparser"));
});

test("preInstall 快照：pi install 期间写入的条目归 managed", () => {
	const { core } = tmpBase();
	writeSettings(core, { packages: [] });

	// 模拟：切换前快照为空，但 pi install 已把 npm:pi-scenes 写进 settings
	writeSettings(core, { packages: ["npm:pi-scenes"] });
	const r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", []);
	assert.ok(r.borrowedPackages.length === 0);
	assert.ok(core.loadState().managed.packages.includes("npm:pi-scenes"));

	// 切走后 carryover 等被摘除；pi-scenes 在通用层目标里，被保留
	core.applyToSettings(core.computeTarget(null, CFG), null, undefined);
	assert.deepEqual(readSettings(core).packages, ["npm:pi-scenes"]);
});

test("isPackageInstalled：npm/git/本地 三类探测", () => {
	const { dir, core } = tmpBase();
	// npm
	const nm = path.join(core.paths.npmDir, "node_modules", "pi-docparser");
	fs.mkdirSync(nm, { recursive: true });
	fs.writeFileSync(path.join(nm, "package.json"), "{}");
	assert.ok(core.isPackageInstalled("npm:pi-docparser"));
	assert.ok(!core.isPackageInstalled("npm:pi-other"));
	// git
	const gd = path.join(core.paths.gitRoot, "github.com", "Feng-H", "pi-carryover");
	fs.mkdirSync(gd, { recursive: true });
	assert.ok(core.isPackageInstalled("git:github.com/Feng-H/pi-carryover@v1.0.3"));
	// 本地
	const local = path.join(dir, "my-ext");
	fs.mkdirSync(local);
	assert.ok(core.isPackageInstalled(local));
});

test("settings 备份文件生成", () => {
	const { core } = tmpBase();
	writeSettings(core, { packages: ["npm:pi-anywhere"] });
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined);
	assert.ok(fs.existsSync(`${core.paths.settingsFile}.scenes-bak`));
});

// ── v0.2：用量记账 / 归因 / 进化 ───────────────────────

function writeScenes(core, cfg) {
	fs.writeFileSync(core.paths.scenesFile, JSON.stringify(cfg, null, 2));
}

test("buildToolMap：扫描 npm 安装目录归因工具与命令", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "pi-fake", "extensions");
	fs.mkdirSync(pkgDir, { recursive: true });
	fs.writeFileSync(
		path.join(pkgDir, "index.ts"),
		`pi.registerTool({ name: "fake_tool", async execute() {} });
pi.registerCommand("fake-cmd", { handler() {} });
`,
	);
	const { tools, commands } = core.buildToolMap();
	assert.equal(tools.get("fake_tool"), "pi-fake");
	assert.equal(commands.get("fake-cmd"), "pi-fake");
	// 子目录递归 + 无关目录跳过
	const sub = path.join(core.paths.npmDir, "node_modules", "pi-deep", "src", "nested");
	fs.mkdirSync(sub, { recursive: true });
	fs.writeFileSync(path.join(sub, "deep.ts"), `pi.registerTool({
	name: "deep_tool",
});`);
	assert.equal(core.buildToolMap().tools.get("deep_tool"), "pi-deep");
});

test("session 记账：begin/record/end 与 unmanaged 观察、streak 结算", () => {
	const { core } = tmpBase();
	writeScenes(core, CFG);
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined);

	// 手工条目 npm:pi-anywhere 在 settings 但不在任何场景定义 → unmanaged
	core.beginSession("s1.json", ["npm:pi-anywhere"]);
	let usage = core.loadUsage();
	assert.equal(usage.perScene["coding"].sessions, 1);
	assert.equal(usage.unmanagedSeen[JSON.stringify("npm:pi-anywhere")].count, 1);

	// 工具调用归因：some_tool 属于 pi-carryover，在 coding target 中
	const key = JSON.stringify("npm:pi-carryover");
	assert.ok(core.recordToolUse("some_tool", new Map([["some_tool", "pi-carryover"]]))) ;
	usage = core.loadUsage();
	assert.equal(usage.perResource[key].toolCalls, 1);
	assert.ok(usage._current.seen.includes(key));

	core.endSession("new"); // 非 reload → 结算：seen 重置 streak
	usage = core.loadUsage();
	assert.equal(usage.perResource[key].absentStreak, 0);
	assert.equal(usage.perResource[key].sessionsSeen, 1);

	// 第二个会话不使用 → streak 1；同文件重复 begin 不计数
	core.beginSession("s2.json", []);
	core.beginSession("s2.json", []); // 幂等
	core.endSession("quit");
	usage = core.loadUsage();
	assert.equal(usage.perScene["coding"].sessions, 2);
	assert.equal(usage.perResource[key].absentStreak, 1);
	assert.equal(usage._current, undefined);
});

test("反思记账：skill 子项有用 → 父目录条目 seen 重置 streak", () => {
	const { core } = tmpBase();
	writeScenes(core, CFG);
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined);
	core.beginSession("s1.json", []);
	core.endSession("quit"); // coding skills 条目 streak 1
	let usage = core.loadUsage();
	const parent = path.join(os.homedir(), ".pi/agent/scenes/coding/skills");
	assert.equal(usage.perResource[parent].absentStreak, 1);

	core.beginSession("s2.json", []);
	core.recordReflection([path.join(parent, "wecom")], [path.join(parent, "dead")]);
	core.endSession("quit");
	usage = core.loadUsage();
	assert.equal(usage.perResource[parent].absentStreak, 0); // 反思「用到」重置
	assert.equal(usage.perResource[path.join(parent, "wecom")].reflections.useful, 1);
	assert.equal(usage.perResource[path.join(parent, "dead")].reflections.unused, 1);
});

test("computeProposals：吸收 / 淘汰 / 保护规则", () => {
	const cfg = {
		common: { packages: ["npm:pi-anywhere"] },
		scenes: {
			coding: { packages: ["npm:pi-hot", "npm:pi-cold", "npm:pi-quiet"], skills: ["~/skills-dead"] },
		},
	};
	const usage = {
		perScene: {},
		perResource: {
			[JSON.stringify("npm:pi-hot")]: { toolCalls: 50, absentStreak: 0 },
			[JSON.stringify("npm:pi-cold")]: { toolCalls: 9, absentStreak: 20 },
			[JSON.stringify("npm:pi-quiet")]: { absentStreak: 25 },
			[JSON.stringify("npm:pi-anywhere")]: { absentStreak: 99 },
			[expand("~/skills-dead")]: { reflections: { useful: 0, unused: 6 } },
		},
		unmanagedSeen: {
			[JSON.stringify("npm:pi-foo")]: { count: 3, lastSeen: "x", scenes: ["coding"] },
		},
	};
	const hasTools = new Set([JSON.stringify("npm:pi-hot"), JSON.stringify("npm:pi-cold")]);
	const ps = computeProposals(cfg, usage, { hasTools });
	assert.ok(ps.some((p) => p.kind === "absorb" && p.scene === "coding" && p.entry === "npm:pi-foo"));
	assert.ok(ps.some((p) => p.kind === "retire" && p.label === "npm:pi-cold")); // 有信号且连续 20 未用
	assert.ok(!ps.some((p) => p.label === "npm:pi-quiet")); // 无工具信号 → 保护（command-only）
	assert.ok(!ps.some((p) => p.label === "npm:pi-anywhere")); // common 层永不淘汰
	assert.ok(!ps.some((p) => p.label === "npm:pi-hot")); // 在用不淘汰
	assert.ok(ps.some((p) => p.kind === "retire" && p.skillPath === "~/skills-dead")); // skill 反思淘汰
	// patience 配置覆盖：30 → pi-cold(20) 不再触发
	const ps2 = computeProposals({ ...cfg, evolve: { patience: 30 } }, usage, { hasTools });
	assert.ok(!ps2.some((p) => p.label === "npm:pi-cold"));
	// 未达吸收阈值（count 1 < 2）不提案
	const ps3 = computeProposals(cfg, { ...usage, unmanagedSeen: { [JSON.stringify("npm:pi-bar")]: { count: 1, lastSeen: "x", scenes: ["coding"] } } }, { hasTools });
	assert.ok(!ps3.some((p) => p.entry === "npm:pi-bar"));
});

test("同包异写法：identity 去重 + borrowed 防重复注入 + 冲突检测", () => {
	const { core } = tmpBase();
	writeSettings(core, { packages: [] });

	// 1) common 写 @版本、场景写裸名 → target 只保留首个（common 优先）
	const cfg = {
		common: { packages: ["npm:pi-carryover@1.0.3"] },
		scenes: { coding: { packages: ["npm:pi-carryover", "npm:pi-lens"] } },
	};
	const t = core.computeTarget("coding", cfg);
	assert.equal(t.packages.filter((p) => String(p).includes("carryover")).length, 1);
	assert.equal(t.packages[0], "npm:pi-carryover@1.0.3"); // keep-first：common 优先

	// 2) 用户手动 pin 了版本、common 预设裸名 → 裸名按 borrowed 处理，不重复注入
	const cfg2 = { common: { packages: ["npm:pi-carryover"] }, scenes: { coding: { packages: [] } } };
	writeSettings(core, { packages: ["npm:pi-carryover@1.0.3"] }); // 用户手动 pin
	const r = core.applyToSettings(core.computeTarget("coding", cfg2), "coding", undefined);
	assert.deepEqual(r.borrowedPackages, ["npm:pi-carryover"]);
	const s = readSettings(core);
	assert.equal(s.packages.filter((p) => String(p).includes("carryover")).length, 1); // 仍只有用户的 @1.0.3

	// 3) 冲突检测：异写法报、同写法跨层不报
	const col = core.findSpecCollisions(cfg);
	assert.equal(col.length, 1);
	assert.equal(col[0].id, "pi-carryover");
	assert.ok(col[0].entries.some((e) => e.where === "common" && e.spec === "npm:pi-carryover@1.0.3"));
	assert.equal(core.findSpecCollisions({ common: { packages: ["npm:pi-x"] }, scenes: { c: { packages: ["npm:pi-x"] } } }).length, 0);
});

test("切换缺失判定：settings 已手配本地路径写法 → 同包 npm 写法不算缺失（防 pi install 重复写入致启动冲突）", () => {
	const { core } = tmpBase();
	const local = "/Users/dev/pidev/pi-carryover"; // 本地路径写法，无需真实存在
	writeSettings(core, { packages: [local] });
	// npm 目录未装 pi-carryover，但 settings 已有同身份本地写法 → 不应触发 pi install（切换时会按 borrowed 借用）
	const missing = core.findMissingPackages(["npm:pi-carryover", "npm:pi-notexist"], [local]);
	assert.deepEqual(missing, ["npm:pi-notexist"]);
});

test("settings 异写法并存检测：双写法（会导致 pi 启动工具冲突退出）必须被检出", () => {
	const { core } = tmpBase();
	const local = "/Users/dev/pidev/pi-carryover";
	const d = core.findSettingsDuplicates([local, "npm:pi-carryover", "npm:pi-lens"]);
	assert.equal(d.length, 1);
	assert.equal(d[0].id, "pi-carryover");
	assert.ok(d[0].entries.includes(local) && d[0].entries.includes("npm:pi-carryover"));
	assert.equal(core.findSettingsDuplicates([local, "npm:pi-lens"]).length, 0);
	// git 写法与 npm 写法同身份也能检出
	assert.equal(core.findSettingsDuplicates(["git:github.com/Feng-H/pi-carryover", "npm:pi-carryover"]).length, 1);
});

test("applyProposals：生成新配置且不动原对象", () => {
	const cfg = { scenes: { coding: { packages: ["npm:pi-cold"], skills: ["~/skills-dead"] } } };
	const next = applyProposals(cfg, [
		{ kind: "absorb", scene: "coding", entry: "npm:pi-foo", reason: "" },
		{ kind: "retire", scene: "coding", key: JSON.stringify("npm:pi-cold"), label: "npm:pi-cold", reason: "" },
		{ kind: "retire", scene: "coding", key: "x", label: "~/skills-dead", skillPath: "~/skills-dead", reason: "" },
	]);
	assert.deepEqual(next.scenes.coding.packages, ["npm:pi-foo"]);
	assert.deepEqual(next.scenes.coding.skills, []);
	assert.deepEqual(cfg.scenes.coding.packages, ["npm:pi-cold"]); // 原 cfg 未被改
	assert.deepEqual(cfg.scenes.coding.skills, ["~/skills-dead"]);
});

test("v0.6.0 对象形态条目：pi install 写入裸 spec 后，场景声明对象形态替换之（skills 过滤不丢）", () => {
	const { core } = tmpBase();
	const OBJ = {
		source: "git:github.com/anthropics/skills",
		skills: ["skills/docx", "skills/pptx", "skills/xlsx", "skills/pdf"],
	};
	const cfg = {
		common: { packages: [], skills: [] },
		scenes: {
			office: { packages: [OBJ], skills: [] },
		},
	};
	// 模拟：pi install git:github.com/anthropics/skills 已把裸字符串写进 settings
	writeSettings(core, { packages: ["git:github.com/anthropics/skills"] });
	const r = core.applyToSettings(core.computeTarget("office", cfg), "office", []);

	// 对象形态替换裸 spec：settings 里只剩对象条目，且被纳管
	const pkgs = readSettings(core).packages;
	assert.equal(pkgs.length, 1);
	assert.deepEqual(pkgs[0], OBJ);
	assert.ok(r.addedPackages.some((p) => typeof p === "object" && p.source === OBJ.source));
	assert.equal(r.borrowedPackages.length, 0);
	assert.ok(core.loadState().managed.packages.some((p) => typeof p === "object"));

	// 切走后对象条目被精确摘除
	core.applyToSettings(core.computeTarget(null, cfg), null, undefined);
	assert.deepEqual(readSettings(core).packages, []);
});

test("v0.6.0 对象形态条目：裸 spec 为 pi install 本次产物时替换，重复切换同场景幂等", () => {
	const { core } = tmpBase();
	const OBJ = { source: "git:github.com/anthropics/skills", skills: ["skills/docx"] };
	const cfg = {
		common: { packages: [], skills: [] },
		scenes: { coding: { packages: [OBJ], skills: [] } },
	};
	writeSettings(core, { packages: ["git:github.com/anthropics/skills"] });
	core.applyToSettings(core.computeTarget("coding", cfg), "coding", []);
	core.applyToSettings(core.computeTarget("coding", cfg), "coding", undefined); // 再切一次同场景：幂等
	assert.deepEqual(readSettings(core).packages, [OBJ]);
});

test("v0.6.0 scaffold：预置技能从 assets/scene-skills 复制到 research/writing 场景目录", () => {
	const { core } = tmpBase();
	const created = core.scaffold();
	// research / writing 各预置 2/1 个技能；code-matt-pocock 等场景目录存在但无预置
	assert.ok(
		fs.existsSync(path.join(core.paths.scenesRoot, "research", "skills", "arxiv-research", "SKILL.md")),
		"arxiv-research 预置",
	);
	assert.ok(
		fs.existsSync(path.join(core.paths.scenesRoot, "research", "skills", "openalex-paper-search", "SKILL.md")),
		"openalex-paper-search 预置",
	);
	assert.ok(
		fs.existsSync(path.join(core.paths.scenesRoot, "writing", "skills", "humanizer", "SKILL.md")),
		"humanizer 预置",
	);
	assert.ok(created.some((c) => c.includes("arxiv-research")));
	// 幂等：重复 scaffold 不重复复制、不覆盖
	fs.rmSync(path.join(core.paths.scenesRoot, "research", "skills", "arxiv-research", "SKILL.md"));
	core.scaffold();
	assert.ok(!fs.existsSync(path.join(core.paths.scenesRoot, "research", "skills", "arxiv-research", "SKILL.md")));
});

test("v0.15 模板预设：code-matt-pocock = pi-lens + pi-subagents + mattpocock/skills 对象形态；code-poteto = pstack 白名单；office/pm 各有新增", () => {
	const { core } = tmpBase();
	core.scaffold();
	const cfg = core.loadScenes();
	const mattSpecs = cfg.scenes["code-matt-pocock"].packages.map((p) => (typeof p === "string" ? p : p.source));
	assert.ok(mattSpecs.includes("npm:pi-lens"));
	assert.ok(mattSpecs.includes("npm:pi-subagents"));
	assert.ok(mattSpecs.includes("git:github.com/mattpocock/skills"));
	assert.ok(!mattSpecs.includes("npm:pi-simplify"), "v0.13.1 移除 pi-simplify（职责被 Matt 的 code-review 覆盖）");
	assert.ok(!mattSpecs.includes("npm:pi-git-worktree"), "v0.13.1 移除 pi-git-worktree");
	assert.ok(!mattSpecs.includes("git:github.com/anthropics/skills"), "v0.13.1 移除 anthropics/skills 三技能");
	assert.ok(!mattSpecs.includes("git:github.com/openclaw/agent-skills"), "v0.8.1 移除 openclaw（项目专用库，非通用）");
	// 对象形态带 skills glob 白名单（含 grilling 依赖）
	const mp = cfg.scenes["code-matt-pocock"].packages.find(
		(p) => typeof p === "object" && p.source === "git:github.com/mattpocock/skills",
	);
	assert.ok(Array.isArray(mp.skills) && mp.skills.includes("skills/engineering/**"));
	assert.ok(mp.skills.includes("skills/productivity/grilling/**"), "grill-with-docs 硬依赖 grilling");
	// code-poteto：pstack 对象形态 + 主入口/原则/组合依赖白名单成组
	const ps = cfg.scenes["code-poteto"].packages.find(
		(p) => typeof p === "object" && p.source === "git:github.com/backnotprop/pstack",
	);
	assert.ok(Array.isArray(ps.skills) && ps.skills.includes("skills/poteto-mode/**"), "主入口 poteto-mode");
	assert.ok(ps.skills.includes("skills/principle-*/**"), "poteto-mode 硬依赖全部 principle-*");
	for (const dep of ["skills/arena/**", "skills/how/**", "skills/why/**", "skills/unslop/**"]) {
		assert.ok(ps.skills.includes(dep), `组合技能依赖齐全：${dep}`);
	}
	assert.ok(!ps.skills.includes("skills/setup-pstack/**"), "Cursor 模型选择器不适用 pi，不入白名单");
	const officeSpecs = cfg.scenes.office.packages.map((p) => (typeof p === "string" ? p : p.source));
	assert.ok(officeSpecs.includes("git:github.com/anthropics/skills"));
	assert.ok(cfg.scenes.pm.packages.includes("npm:@juicesharp/rpiv-ask-user-question"));
});

// ── v0.7 双层模型：资产层（user）与激活层（project）分离 ──────────

function tmpDual() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-scenes-dual-"));
	const projDir = path.join(dir, "proj-pi");
	return { dir, projDir, core: makeCore(dir, projDir) };
}

const DUAL_CFG = {
	common: {
		packages: ["npm:pi-scenes"],
		skills: ["~/skills-common"],
	},
	scenes: {
		coding: {
			description: "写代码",
			packages: ["npm:pi-carryover", { source: "git:github.com/anthropics/skills", skills: ["skills/docx"] }],
			// 场景 skills 指向全局 scenesRoot 下（与真实模板同构），测试用 makeCore 的 baseDir
		skills: ["<ROOT>/scenes/coding/skills"],
		},
		office: {
			description: "办公",
			packages: [{ source: "git:github.com/anthropics/skills", skills: ["skills/pptx"] }],
		skills: ["<ROOT>/scenes/office/skills"],
		},
	},
};

// 把 <ROOT> 占位符替换为各测试自己的 baseDir（scenesRoot 依赖 baseDir）。
// 用 path.join 重建，避免 Windows 上出现 "C:\\.../scenes" 这种混合分隔符。
function dualCfg(dir) {
	const fix = (v) => {
		if (typeof v === "string") {
			const at = v.indexOf("<ROOT>");
			if (at < 0) return v;
			return path.join(dir, ...v.slice(at + "<ROOT>".length).split("/").filter(Boolean));
		}
		if (Array.isArray(v)) return v.map(fix);
		if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
		return v;
	};
	return fix(DUAL_CFG);
}

test("v0.9 项目级切换：场景包(含裸 npm)→项目 delta + 全局零暴露锚点；common 留全局", () => {
	const { core, dir, projDir } = tmpDual();
	const CFG = dualCfg(dir);
	// 预置全局 scaffold 目录（vendor 源）
	fs.mkdirSync(path.join(dir, "scenes", "coding", "skills", "my-skill"), { recursive: true });
	fs.writeFileSync(path.join(dir, "scenes", "coding", "skills", "my-skill", "SKILL.md"), "name: my-skill\ndescription: t\n");

	const r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");

	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));

	// 全局层：common npm 在；场景裸 npm 不在（空间隔离）；两个零暴露锚点
	assert.ok(user.packages.includes("npm:pi-scenes"), "common npm 在全局层");
	assert.ok(!user.packages.includes("npm:pi-carryover"), "场景裸 npm 不落全局层（v0.9 空间隔离）");
	const anchors = user.packages.filter((p) => typeof p === "object" && p.autoload === false);
	assert.equal(anchors.length, 2, "全局层有 2 个零暴露锚点（carryover + anthropics）");
	assert.ok(anchors.every((a) => Array.isArray(a.skills) && a.skills.length === 0), "锚点零暴露");
	assert.ok(!user.packages.some((p) => typeof p === "object" && Array.isArray(p.skills) && p.skills.length > 0), "全局层无白名单条目");

	// 项目层：裸 npm → 通用 delta（** 通配全启用 + autoload:false）；git → 白名单 delta
	const npmDelta = proj.packages.find((p) => typeof p === "object" && p.source === "npm:pi-carryover");
	assert.ok(npmDelta && npmDelta.autoload === false, "npm 落项目层 delta");
	assert.deepEqual(npmDelta.skills, ["**"], "通用 delta ** 通配");
	assert.deepEqual(npmDelta.extensions, ["**"], "extensions 也启用（扩展工具可用）");
	const gitDelta = proj.packages.find((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills");
	assert.ok(gitDelta && gitDelta.autoload === false && gitDelta.skills.includes("skills/docx"), "git delta 白名单保留");

	// skills：common 留全局；场景目录映射为项目相对路径 + vendor 复制
	assert.ok(user.skills.includes("/Users/xxx-not-real") === false, "sanity");
	assert.ok(user.skills.some((s) => s.endsWith("skills-common")), "common skills 在全局层");
	assert.ok(proj.skills.includes("scenes/coding/skills"), "场景 skills 映射为项目相对路径");
	assert.ok(fs.existsSync(path.join(projDir, "scenes", "coding", "skills", "my-skill", "SKILL.md")), "vendor 复制到项目目录");

	// 状态双轨
	assert.equal(core.loadProjectState().active, "coding");
	assert.equal(core.loadUserState().active, null);
	assert.equal(core.loadUserState().anchors.length, 2);
	assert.ok(r.addedPackages.length >= 3);
});

test("v0.7 两层互斥：project 切换摘净 --global 遗留；--global 切换替换锚点", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);

	// 先 --global 切 coding（白名单条目直接进全局层）
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "user");
	let user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	assert.ok(user.packages.some((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills" && !("autoload" in p)), "全局模式写白名单条目（无 autoload）");

	// 再 project 切 office：全局层旧 managed 摘净、锚点重建，项目层换 delta
	core.applyToSettings(core.computeTarget("office", CFG), "office", undefined, "project");
	user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(!user.packages.some((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills" && Array.isArray(p.skills) && p.skills.length > 0), "全局层白名单被摘");
	assert.ok(user.packages.some((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills" && p.autoload === false), "全局层留零暴露锚点");
	assert.ok(user.packages.includes("npm:pi-carryover") === false, "旧场景 npm 随 managed 摘除");
	const delta = proj.packages.find((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills");
	assert.ok(delta && delta.skills.includes("skills/pptx"), "项目层 delta 换为 office 白名单");

	// 再 --global 切 coding：锚点被白名单条目替换（用户层不双条目）
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "user");
	user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const anthEntries = user.packages.filter((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills");
	assert.equal(anthEntries.length, 1, "全局层同包只有一条");
	assert.ok(anthEntries[0].skills.includes("skills/docx") && !("autoload" in anthEntries[0]), "锚点被白名单替换");
	assert.equal(core.loadUserState().anchors.length, 0, "锚点清单同步清空");
});

test("v0.7 off：摘两层 managed，锚点保留（下次切换秒切）", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");
	core.applyToSettings(core.computeTarget(null, CFG), null, undefined, "project");

	let user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(!user.packages.includes("npm:pi-carryover"), "场景 npm 摘除");
	assert.ok(user.packages.some((p) => typeof p === "object" && p.autoload === false), "锚点保留");
	assert.deepEqual(proj.packages.filter((p) => typeof p === "object"), [], "项目层 delta 摘净");
	assert.equal(core.loadProjectState().active, null);
	assert.equal(core.loadUserState().active, null);

	// 再切同场景：锚点已在不重复写
	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");
	user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	assert.equal(user.packages.filter((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills").length, 1, "锚点不重复");
	assert.equal(user.packages.filter((p) => typeof p === "object" && p.source === "npm:pi-carryover").length, 1, "npm 锚点不重复");
	assert.equal(core.loadUserState().anchors.length, 2);
});

test("v0.21 pristine：off 默认纯净——场景与通用层全卸，仅留 pi-scenes 内核，用户条目不动", () => {
	const { core, dir } = tmpBase();
	const cfg = {
		common: {
			packages: ["npm:pi-scenes", "npm:common-tool"],
			skills: [path.join(dir, "common-skills")],
			prompts: [path.join(dir, "common-prompts")],
			mcpServers: { commonDb: { command: "x" } },
		},
		scenes: {
			office: {
				packages: ["npm:scene-tool"],
				skills: [path.join(dir, "office-skills")],
				prompts: [path.join(dir, "office-prompts")],
				mcpServers: { officeDb: { command: "y" } },
			},
		},
	};
	writeSettings(core, { packages: ["npm:user-tool"], skills: [path.join(dir, "user-skills")], mcpServers: { userDb: { command: "z" } } });
	core.applyToSettings(core.computeTarget("office", cfg), "office", undefined, "project");
	// pristine 目标：仅内核，skills/prompts/MCP 全空
	const kernel = core.findKernelEntry(cfg);
	assert.equal(kernel, "npm:pi-scenes");
	const pt = core.computeTarget(null, cfg, { pristine: true, kernel });
	assert.deepEqual(pt.packages, ["npm:pi-scenes"]);
	assert.deepEqual(pt.skills, []);
	assert.deepEqual(pt.prompts, []);
	assert.deepEqual(pt.mcpServers, {});
	core.applyToSettings(pt, null, undefined, "project", { pristine: true });
	const user = readSettings(core);
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(user.packages.includes("npm:pi-scenes"), "内核条目保留（/scene 仍可用）");
	assert.ok(user.packages.includes("npm:user-tool"), "用户手配条目保留");
	assert.ok(!user.packages.includes("npm:common-tool"), "通用层包已卸");
	assert.ok(!user.packages.includes("npm:scene-tool"), "场景包裸条目已卸（锚点零暴露形态除外）");
	assert.deepEqual(proj.packages ?? [], [], "项目层场景 delta 摘净");
	assert.deepEqual(user.skills, [path.join(dir, "user-skills")], "通用/场景 skills 全卸，用户 skills 保留");
	assert.deepEqual(Object.keys(user.mcpServers ?? {}), ["userDb"], "场景与通用 MCP 全卸，用户 MCP 保留");
	assert.equal(core.effectivePristine(), true);
	const payload = core.statusPayload(cfg, null);
	assert.equal(payload.mode, "pristine");
	assert.deepEqual(payload.packages, ["npm:pi-scenes"]);
	// 切回场景：pristine 清零，通用层随场景回来
	core.applyToSettings(core.computeTarget("office", cfg), "office", undefined, "project");
	assert.equal(core.effectivePristine(), false);
	assert.ok(readSettings(core).packages.includes("npm:common-tool"));
	// 旧语义 computeTarget(null) 仍为仅通用层（off --common 的落点不变）
	assert.deepEqual(core.computeTarget(null, cfg).packages, ["npm:pi-scenes", "npm:common-tool"]);
});

// ── v0.9：场景包空间隔离（裸 npm 也落项目层 delta）────────────

test("v0.9 迁移自愈：v0.7 遗留的全局 managed 裸串 → 项目重激活后摘除并转项目 delta", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);
	// 模拟 v0.7 状态：场景裸 npm 在全局层且属 managed
	writeSettings(core, { packages: ["npm:pi-scenes", "npm:pi-carryover"] });
	fs.writeFileSync(
		core.paths.stateFile,
		JSON.stringify({ active: null, managed: { packages: ["npm:pi-carryover"], skills: [] }, anchors: [], version: 2 }),
	);

	core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");
	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(!user.packages.includes("npm:pi-carryover"), "全局层裸串被摘（managed 摘旧）");
	assert.ok(user.packages.some((p) => typeof p === "object" && p.source === "npm:pi-carryover" && p.autoload === false), "零暴露锚点就位");
	assert.ok(proj.packages.some((p) => typeof p === "object" && p.source === "npm:pi-carryover" && p.skills.includes("**")), "项目 delta 就位");
});

test("v0.9 borrowed：用户手配的全局同包 → 借用，不落项目 delta、不加锚点", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);
	writeSettings(core, { packages: ["npm:pi-scenes", "npm:pi-carryover"] }); // 用户自己手配（非 managed）

	const r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");
	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(r.borrowedPackages.includes("npm:pi-carryover"), "借用而非纳管");
	assert.ok(user.packages.includes("npm:pi-carryover"), "用户手配保留全局");
	assert.ok(!proj.packages.some((p) => typeof p === "object" && p.source === "npm:pi-carryover"), "不落项目 delta");
	assert.ok(!core.loadUserState().anchors.some((a) => a.source === "npm:pi-carryover"), "不加锚点");
	assert.ok(core.loadUserState().anchors.some((a) => a.source === "git:github.com/anthropics/skills"), "anthropics 仍正常锚点");
});

test("v0.9 preInstall：pi install 刚写入的裸串 → 摘为锚点 + 项目 delta（不泄漏全局）", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);
	writeSettings(core, { packages: ["npm:pi-scenes", "npm:pi-carryover"] }); // 模拟 pi install 已写入

	const r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", ["npm:pi-scenes"], "project");
	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(!user.packages.includes("npm:pi-carryover"), "刚写入的裸串被摘");
	assert.ok(user.packages.some((p) => typeof p === "object" && p.source === "npm:pi-carryover" && p.autoload === false), "换为零暴露锚点");
	assert.ok(proj.packages.some((p) => typeof p === "object" && p.source === "npm:pi-carryover" && p.skills.includes("**")), "项目层 delta");
	assert.ok(!r.borrowedPackages.includes("npm:pi-carryover"), "非借用");
});

test("v0.11.1 锚点误判修复：旧版未入账的零暴露锚点 → 归一化补账，不视为用户手配", () => {
	const { core, dir } = tmpDual();
	const CFG = dualCfg(dir);
	// 模拟真实存量状态：全局层已有 anthropic 零暴露锚点形态，但 state anchors 账本为空（旧版遗留）
	writeSettings(core, { packages: [{ source: "git:github.com/anthropics/skills", autoload: false, skills: [] }] });

	const r = core.applyToSettings(core.computeTarget("coding", CFG), "coding", undefined, "project");
	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(!r.borrowedPackages.some((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills"), "锚点形态不算借用");
	assert.ok(proj.packages.some((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills" && p.skills.includes("skills/docx")), "项目 delta 正常落地");
	assert.equal(user.packages.filter((p) => typeof p === "object" && p.source === "git:github.com/anthropics/skills").length, 1, "全局层唯一锚点形态");
	assert.ok(core.loadUserState().anchors.some((a) => a.source === "git:github.com/anthropics/skills"), "anchors 账本补录");
});

// ── v0.8：场景化 prompt 模板 ──────────────────────────────

test("v0.8 computeTarget：prompts 通用层 ∪ 场景，~ 展开，去重", () => {
	const { core } = tmpBase();
	const cfg = {
		common: { packages: [], skills: [], prompts: ["~/prompts-common", "/abs/tpl.md"] },
		scenes: {
			coding: { prompts: ["~/prompts-common", "~/.pi/agent/scenes/coding/prompts"] },
			"coding-debug": { extends: "coding", prompts: ["~/prompts-debug"] },
		},
	};
	const t = core.computeTarget("coding", cfg);
	assert.deepEqual(t.prompts, [
		path.join(os.homedir(), "prompts-common"),
		"/abs/tpl.md",
		path.join(os.homedir(), ".pi/agent/scenes/coding/prompts"),
	]);
	// extends 链 union：子场景含父场景 prompts
	const t2 = core.computeTarget("coding-debug", cfg);
	assert.ok(t2.prompts.includes(path.join(os.homedir(), "prompts-debug")));
	assert.ok(t2.prompts.includes(path.join(os.homedir(), ".pi/agent/scenes/coding/prompts")));
	// 仅通用层
	const t0 = core.computeTarget(null, cfg);
	assert.deepEqual(t0.prompts, [path.join(os.homedir(), "prompts-common"), "/abs/tpl.md"]);
});

test("v0.8 resolveScene：prompts 沿 extends 链 union", () => {
	const { core } = tmpBase();
	const cfg = {
		scenes: {
			base: { prompts: ["~/a"] },
			child: { extends: "base", prompts: ["~/b"] },
		},
	};
	// 既有语义：从子场景沿 extends 向上合并，子场景条目在前
	assert.deepEqual(core.resolveScene("child", cfg).prompts, ["~/b", "~/a"]);
});

test("v0.8 scaffold：模板 scenes.json 含 prompts 字段 + prompts 目录骨架 + 预置模板复制", () => {
	const { core } = tmpBase();
	core.scaffold();
	// 1) scenes.json 每个场景（含 common）声明 prompts 目录
	const cfg = core.loadScenes();
	const all = ["common", ...Object.keys(cfg.scenes)];
	for (const s of all) {
		const def = s === "common" ? cfg.common : cfg.scenes[s];
		assert.ok(Array.isArray(def.prompts) && def.prompts.length > 0, `${s} prompts`);
	}
	// 2) prompts 目录骨架
	for (const s of ["common", "code-matt-pocock", "code-poteto", "office", "pm", "research", "writing", "data", "learning"]) {
		assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, s, "prompts")), `${s}/prompts`);
	}
	// 3) 预置模板从包内 assets/scene-prompts 复制（幂等，不覆盖已有）
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "code-matt-pocock", "prompts", "pre-commit.md")));
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "research", "prompts", "deep-dive.md")));
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "learning", "prompts", "feynman.md")));
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "learning", "skills", "eli5", "SKILL.md")), "eli5 预置技能");
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "learning", "prompts", "socratic.md")));
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "learning", "prompts", "flashcards.md")));
	// 幂等：用户改过的文件不被 scaffold 覆盖
	const mine = path.join(core.paths.scenesRoot, "code-matt-pocock", "prompts", "pre-commit.md");
	fs.writeFileSync(mine, "用户自定义内容");
	core.scaffold();
	assert.equal(fs.readFileSync(mine, "utf8"), "用户自定义内容");
});

test("v0.8 resources_discover 语义：prompts 不写 settings，切走零残留", () => {
	const { core } = tmpBase();
	const cfg = core.loadScenes() || {};
	cfg.scenes = { coding: { packages: ["npm:pi-lens"], prompts: ["~/my-templates"] } };
	core.saveScenes(cfg);
	// 模拟切换到 coding：settings 只会写 packages/skills
	core.applyToSettings(core.computeTarget("coding", cfg), "coding", undefined, "project");
	const proj = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	const user = JSON.parse(fs.readFileSync(core.paths.settingsFile, "utf8"));
	assert.equal(proj.prompts, undefined, "prompts 绝不写入项目 settings");
	assert.equal(user.prompts, undefined, "prompts 绝不写入全局 settings");
	assert.ok(Array.isArray(user.packages) && user.packages.some((e) => e === "npm:pi-lens" || e?.source === "npm:pi-lens"), "包条目正常落 settings（仅 prompts 走动态注入）");
	// 动态注入源 = computeTarget(active).prompts（切走后 effectiveActive 变化 → 路径自动消失）
	const active = core.computeTarget(core.effectiveActive(), core.loadScenes());
	assert.deepEqual(active.prompts, [path.join(os.homedir(), "my-templates")]);
});

// ── v0.10：vendored 资产指纹与安全更新 ─────────────────────

function makeFakeAssets(root, version) {
	// 构造包内 assets：skills/<scene>/<skill>/SKILL.md + prompts/<scene>/tpl.md
	const skills = path.join(root, "scene-skills", "learning", "eli5");
	fs.mkdirSync(skills, { recursive: true });
	fs.writeFileSync(path.join(skills, "SKILL.md"), `# eli5 v${version}\nanalogy-first\n`);
	const prompts = path.join(root, "scene-prompts", "coding");
	fs.mkdirSync(prompts, { recursive: true });
	fs.writeFileSync(path.join(prompts, "pre-commit.md"), `---\ndescription: v${version}\n---\nstep list v${version}\n`);
	return { skills: path.join(root, "scene-skills"), prompts: path.join(root, "scene-prompts") };
}

test("v0.10 syncVendoredAssets：首次全 added + manifest 基线", () => {
	const { core } = tmpBase();
	const roots = makeFakeAssets(path.join(core.paths.baseDir, "fake-pkg"), "1");
	const r = core.syncVendoredAssets(roots);
	assert.deepEqual(r.added.sort(), ["coding/prompts/pre-commit.md", "learning/skills/eli5"]);
	assert.equal(r.updated.length, 0);
	const m = JSON.parse(fs.readFileSync(core.paths.assetsManifest, "utf8"));
	assert.ok(m.files["learning/skills/eli5"], "manifest 记录 skill 目录指纹");
});

test("v0.10 用户未改 + 包升级 → updated 覆盖跟随新版", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.baseDir, "fake-pkg");
	makeFakeAssets(pkgDir, "1");
	core.syncVendoredAssets({ skills: path.join(pkgDir, "scene-skills"), prompts: path.join(pkgDir, "scene-prompts") });
	// 包升级到 v2
	const roots = makeFakeAssets(pkgDir, "2");
	const r = core.syncVendoredAssets(roots);
	assert.deepEqual(r.updated.sort(), ["coding/prompts/pre-commit.md", "learning/skills/eli5"]);
	assert.ok(fs.readFileSync(path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md"), "utf8").includes("v2"), "落盘已是新版");
});

test("v0.10 用户改过 → conflict 保留用户版，再跑稳定不重复报告", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.baseDir, "fake-pkg");
	const roots = makeFakeAssets(pkgDir, "1");
	core.syncVendoredAssets(roots);
	const mine = path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md");
	fs.writeFileSync(mine, "用户自定义流程");
	const r2 = core.syncVendoredAssets(roots);
	assert.deepEqual(r2.conflicts, ["coding/prompts/pre-commit.md"]);
	assert.equal(fs.readFileSync(mine, "utf8"), "用户自定义流程", "用户版保留");
	// 稳定性：再跑一次仍是同一 conflict（不覆盖、不误报 updated）
	const r3 = core.syncVendoredAssets(roots);
	assert.deepEqual(r3.conflicts, ["coding/prompts/pre-commit.md"]);
	assert.equal(r3.updated.length, 0);
});

test("v0.10 用户改过 + 包也升级 → 仍保留用户版（改动态优先）", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.baseDir, "fake-pkg");
	makeFakeAssets(pkgDir, "1");
	core.syncVendoredAssets({ skills: path.join(pkgDir, "scene-skills"), prompts: path.join(pkgDir, "scene-prompts") });
	fs.writeFileSync(path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md"), "用户自定义流程");
	const roots2 = makeFakeAssets(pkgDir, "2"); // 包升级
	const r = core.syncVendoredAssets(roots2);
	assert.deepEqual(r.conflicts, ["coding/prompts/pre-commit.md"]);
	assert.ok(r.updated.includes("learning/skills/eli5"), "未改的 skill 正常更新");
});

test("v0.10 包内删除预设 → removed 仅提示，本地保留", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.baseDir, "fake-pkg");
	makeFakeAssets(pkgDir, "1");
	core.syncVendoredAssets({ skills: path.join(pkgDir, "scene-skills"), prompts: path.join(pkgDir, "scene-prompts") });
	// 模拟包 v2 删掉了 eli5
	fs.rmSync(path.join(pkgDir, "scene-skills"), { recursive: true });
	const r = core.syncVendoredAssets({ skills: path.join(pkgDir, "scene-skills"), prompts: path.join(pkgDir, "scene-prompts") });
	assert.deepEqual(r.removed, ["learning/skills/eli5"]);
	assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, "learning", "skills", "eli5", "SKILL.md")), "本地未删");
});

test("v0.10 无 manifest 首跑（存量落盘）→ 一致补录基线，不一致保守冲突", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.baseDir, "fake-pkg");
	const roots = makeFakeAssets(pkgDir, "1");
	// 模拟 v0.9 时代落盘：无 manifest，pre-commit 被用户改过，eli5 原样
	fs.mkdirSync(path.join(core.paths.scenesRoot, "learning", "skills", "eli5"), { recursive: true });
	fs.writeFileSync(path.join(core.paths.scenesRoot, "learning", "skills", "eli5", "SKILL.md"), "# eli5 v1\nanalogy-first\n");
	fs.mkdirSync(path.join(core.paths.scenesRoot, "coding", "prompts"), { recursive: true });
	fs.writeFileSync(path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md"), "用户旧版流程");
	const r = core.syncVendoredAssets(roots);
	assert.deepEqual(r.baselineRepaired, ["learning/skills/eli5"]);
	assert.deepEqual(r.conflicts, ["coding/prompts/pre-commit.md"]);
	assert.equal(fs.readFileSync(path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md"), "utf8"), "用户旧版流程");
});

test("v0.10 scaffold 内建同步：产出 manifest 且预置落盘", () => {
	const { core } = tmpBase();
	core.scaffold();
	assert.ok(fs.existsSync(core.paths.assetsManifest), "manifest 生成");
	const m = JSON.parse(fs.readFileSync(core.paths.assetsManifest, "utf8"));
	assert.ok(m.files["code-matt-pocock/prompts/pre-commit.md"]);
	assert.ok(m.files["learning/skills/eli5"]);
});

// ── v0.14 场景意图提示（/scene suggest）──────────────────

test("v0.14 matchScene：强词 2 / 弱词 1，best ≥ 2 且严格高于次名才出手，平手不出手", () => {
	const { core } = tmpBase();
	core.scaffold();
	const cfg = core.loadScenes();
	// 强词命中：重构（code-matt-pocock strong）
	assert.equal(core.matchScene("帮我重构这个模块", cfg)?.name, "code-matt-pocock");
	// 两个弱词叠加 = 2：代码 + 测试
	assert.equal(core.matchScene("看一下这段代码的测试", cfg)?.name, "code-matt-pocock");
	// 单个弱词 = 1 → 不出手
	assert.equal(core.matchScene("帮我看下这个函数", cfg), null);
	// 无命中
	assert.equal(core.matchScene("你好", cfg), null);
	// 平手：竞品调研 → pm(竞品 weak=1) vs research(调研 strong=2)? research 胜出；换成严格平手用自定义场景
	const tie = { scenes: { a: { keywords: ["方案"] }, b: { keywords: ["方案"] } } };
	assert.equal(core.matchScene("这个方案怎么样", tie), null);
	// 大小写不敏感（拉丁词）
	assert.equal(core.matchScene("fix this BUG please", cfg)?.name, "code-matt-pocock");
});

test("v0.14 matchScene：用户 keywords 权重 2 覆盖预置；未知场景无内置词表", () => {
	const { core } = tmpBase();
	const cfg = {
		scenes: {
			coding: { keywords: ["稿子"] },
			legal: { keywords: ["合同", "条款"] },
		},
	};
	// 用户给 coding 声明「稿子」（权重 2）→ 即便预置词表没有也命中 coding
	assert.equal(core.matchScene("帮我改下这篇稿子", cfg)?.name, "coding");
	// legal 无预置词表，纯靠用户 keywords
	assert.equal(core.matchScene("审查一下这份合同的条款", cfg)?.name, "legal");
});

test("v0.14 suggestAllowed：已激活场景不出手；ignoreStreak ≥ 3 冷却静默", () => {
	const { core } = tmpBase();
	core.scaffold();
	assert.deepEqual(core.suggestAllowed(), { ok: true });
	// 模拟激活 code-matt-pocock（doSwitch = applyToSettings + recordSceneUse）
	core.applyToSettings(core.computeTarget("code-matt-pocock", core.loadScenes()), "code-matt-pocock", undefined, "project");
	core.recordSceneUse("code-matt-pocock");
	assert.deepEqual(core.suggestAllowed(), { ok: false, why: "active" });
	// 回到仅通用层（手工把 active 置空模拟 off；off 不清 lastScene）
	const ps = core.loadProjectState();
	core.saveProjectState({ ...ps, active: null });
	assert.equal(core.loadProjectState().lastScene, "code-matt-pocock", "off 不清除 lastScene");
	assert.deepEqual(core.suggestAllowed(), { ok: true });
	// 忽略 ×3 → 冷却
	core.settleSuggested("code-matt-pocock", null);
	core.settleSuggested("code-matt-pocock", null);
	core.settleSuggested("code-matt-pocock", null);
	assert.deepEqual(core.suggestAllowed(), { ok: false, why: "muted" });
	// 用户再次切换 → recordSceneUse 重置冷却 + 刷新 lastScene
	core.recordSceneUse("research");
	const after = core.loadProjectState();
	assert.equal(after.lastScene, "research");
	assert.equal(after.suggest?.ignoreStreak, 0);
});

test("v0.14 settleSuggested：切到建议场景 → 清零；忽略 → +1；未提示过 → no-op", () => {
	const { core } = tmpBase();
	core.scaffold();
	core.settleSuggested(null, null); // 未提示过：不产生 suggest 字段
	assert.equal(core.loadProjectState().suggest, undefined);
	core.recordSuggested("code-matt-pocock");
	assert.ok(core.loadProjectState().suggest?.lastSuggestedAt);
	core.settleSuggested("code-matt-pocock", "code-matt-pocock");
	assert.equal(core.loadProjectState().suggest?.ignoreStreak, 0);
	core.settleSuggested("code-matt-pocock", null);
	assert.equal(core.loadProjectState().suggest?.ignoreStreak, 1);
});

test("v0.14 suggestEnabled：缺省开，suggest.enabled=false 关", () => {
	const { core } = tmpBase();
	core.scaffold();
	assert.equal(core.suggestEnabled(core.loadScenes()), true);
	fs.writeFileSync(
		path.join(core.paths.scenesFile),
		JSON.stringify({ ...core.loadScenes(), suggest: { enabled: false } }),
	);
	assert.equal(core.suggestEnabled(core.loadScenes()), false);
});

// ── v0.19.3 全新安装守卫 + v0.15.1 升级自动迁移（upgrade-presets migration）──────────

test("v0.19.3 migratePresets：全新安装（无 scenes.json）零动作不落盘", () => {
	const { core } = tmpBase();
	assert.equal(core.migratePresets(), null, "缺失 scenes.json 时迁移必须是 no-op");
	assert.ok(!fs.existsSync(core.paths.scenesFile), "迁移不应创建 scenes.json");
	// 守卫不影响升级路径：已有文件时迁移照常（补 code-poteto）
	fs.writeFileSync(core.paths.scenesFile, JSON.stringify({ common: { packages: [] }, scenes: {} }));
	const r = core.migratePresets();
	assert.ok(r, "已有 scenes.json 时应照常迁移");
	assert.deepEqual(r.added, ["code-poteto"]);
});

test("v0.15.1 migratePresets：coding 改名保留自定义 + 补 code-poteto + 幂等", () => {
	const { core } = tmpBase();
	// 模拟老用户 scenes.json：coding 场景（用户自定义过的 packages + 旧路径 + 旧 icon）
	core.saveScenes({
		common: { packages: ["npm:pi-scenes"], skills: [] },
		scenes: {
			coding: {
				description: "老用户自定义描述",
				icon: "💻",
				packages: ["npm:pi-lens", "npm:pi-simplify"],
				skills: ["~/.pi/agent/scenes/coding/skills"],
				prompts: ["~/.pi/agent/scenes/coding/prompts"],
			},
		},
	});
	const r1 = core.migratePresets();
	assert.ok(r1, "应报告变更");
	assert.ok(r1.renamed, "应报告改名");
	assert.deepEqual(r1.added, ["code-poteto"]);
	core.saveScenes(r1.cfg);
	const cfg = core.loadScenes();
	assert.equal(cfg.scenes.coding, undefined, "旧 coding 应消失");
	const matt = cfg.scenes["code-matt-pocock"];
	assert.equal(matt.icon, "🍖", "旧 icon 💻 应同步为新 🍖");
	assert.equal(matt.description, "老用户自定义描述", "用户自定义字段保留");
	assert.deepEqual(matt.packages, ["npm:pi-lens", "npm:pi-simplify"], "用户自定义 packages 保留");
	assert.deepEqual(matt.skills, ["~/.pi/agent/scenes/code-matt-pocock/skills"], "skills 路径应同步");
	assert.deepEqual(matt.prompts, ["~/.pi/agent/scenes/code-matt-pocock/prompts"], "prompts 路径应同步");
	assert.equal(cfg.scenes["code-poteto"].icon, "🥔");
	assert.ok(
		cfg.scenes["code-poteto"].packages.some((p) => typeof p === "object" && p.source === "git:github.com/backnotprop/pstack"),
		"应注入 pstack 预置",
	);
	// 幂等：第二次无变更
	assert.equal(core.migratePresets(), null, "迁移应幂等");
});

test("v0.15.1 migratePresets：已有 code-matt-pocock 时不覆盖 coding；落盘工件跟随迁移", () => {
	const { core } = tmpBase();
	const fs2 = await_import_fs();
	// 用户已自己建了 code-matt-pocock + 还留着旧 coding → 不动两者，只补 poteto
	core.saveScenes({
		common: { packages: [], skills: [] },
		scenes: {
			coding: { icon: "💻", packages: [], skills: [] },
			"code-matt-pocock": { icon: "🥩", packages: [], skills: [] },
		},
	});
	const r = core.migratePresets();
	assert.ok(r);
	assert.equal(r.renamed, false, "已有 code-matt-pocock 时不应改名（避免覆盖用户已建场景）");
	assert.deepEqual(r.added, ["code-poteto"]);
	const cfg = core.loadScenes();
	assert.ok(cfg.scenes.coding, "旧 coding 保留（用户自己处理）");
	assert.equal(cfg.scenes["code-matt-pocock"].icon, "🥩", "用户已有场景不被覆盖");

	// 落盘工件迁移：目录 mv + manifest key + 两层 state + 项目 settings
	fs2.mkdirSync(path.join(core.paths.scenesRoot, "coding", "prompts"), { recursive: true });
	fs2.writeFileSync(path.join(core.paths.scenesRoot, "coding", "prompts", "pre-commit.md"), "x");
	fs2.mkdirSync(path.join(core.paths.projectScenesRoot, "coding", "skills"), { recursive: true });
	fs2.writeFileSync(core.paths.assetsManifest, JSON.stringify({ files: { "coding/prompts/pre-commit.md": "abc" } }));
	core.saveUserState({ active: "coding", managed: { packages: [], skills: [] }, version: 2 });
	core.saveProjectState({
		active: "coding",
		managed: { packages: [], skills: ["scenes/coding/skills"] },
		version: 2,
	});
	writeSettings(core, { packages: [], skills: ["scenes/coding/skills"] });

	const r2 = core.migratePresets();
	assert.ok(r2, "工件在盘上有旧痕迹 → 应报告变更");
	core.saveScenes(r2.cfg); // 写入由入口层负责（同生产路径）
	assert.ok(fs2.existsSync(path.join(core.paths.scenesRoot, "code-matt-pocock", "prompts", "pre-commit.md")), "全局目录应 mv");
	assert.ok(!fs2.existsSync(path.join(core.paths.scenesRoot, "coding")), "旧全局目录应消失");
	assert.ok(fs2.existsSync(path.join(core.paths.projectScenesRoot, "code-matt-pocock")), "项目目录应 mv");
	const m = JSON.parse(fs2.readFileSync(core.paths.assetsManifest, "utf8"));
	assert.ok(m.files["code-matt-pocock/prompts/pre-commit.md"], "manifest key 应跟随");
	assert.equal(core.loadUserState().active, "code-matt-pocock", "全局 state active 应跟随");
	assert.equal(core.loadProjectState().active, "code-matt-pocock", "项目 state active 应跟随");
	assert.deepEqual(core.loadProjectState().managed.skills, ["scenes/code-matt-pocock/skills"], "项目 managed 路径应跟随");
	assert.deepEqual(readSettings(core).skills, ["scenes/code-matt-pocock/skills"], "项目 settings 引用应跟随");
	// 幂等：目录/state 均已新命名，二次迁移无变更
	assert.equal(core.migratePresets(), null, "工件迁移后应幂等");
});

function await_import_fs() {
	// node --test 顶层已 import fs；此 helper 只为可读性包裹
	return fs;
}

// ── v0.16 T1：包身份解析（host/owner/repo、scope/name、绝对路径）──────────
test("v0.16 identity：不同 git 仓库即使 basename 相同也不冲突", () => {
	const { core } = tmpBase();
	const dups = core.findSettingsDuplicates([
		"git:github.com/anthropics/skills",
		"git:github.com/mattpocock/skills",
	]);
	assert.deepEqual(dups, [], "anthropics/skills 与 mattpocock/skills 是两个包");
});

test("v0.16 identity：同一 git 仓库不同 ref 视为同一包", () => {
	const { core } = tmpBase();
	const dups = core.findSettingsDuplicates([
		"git:github.com/mattpocock/skills@bbadaa6",
		"git:github.com/mattpocock/skills",
	]);
	assert.equal(dups.length, 1, "同仓库不同 ref 是同一身份的两种写法");
});

test("v0.16 identity：scoped npm 带版本 → 身份为 scope/name，已装裸包满足探测", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "@juicesharp", "rpiv-todo");
	fs.mkdirSync(pkgDir, { recursive: true });
	fs.writeFileSync(path.join(pkgDir, "package.json"), "{}");

	assert.equal(core.isPackageInstalled("npm:@juicesharp/rpiv-todo@1.2.3"), true, "版本 pin 不影响已装探测");
	assert.deepEqual(core.findMissingPackages(["npm:@juicesharp/rpiv-todo@1.2.3"], []), [], "已装即不缺");
	assert.deepEqual(
		core.findMissingPackages(["npm:@juicesharp/rpiv-todo@1.2.3"], ["npm:@juicesharp/rpiv-todo"]),
		[],
		"settings 已手配裸名 → 不算缺失",
	);
	const dups = core.findSettingsDuplicates(["npm:@juicesharp/rpiv-todo@1.2.3", "npm:@juicesharp/rpiv-todo"]);
	assert.equal(dups.length, 1, "同 scoped 包不同写法应被识别为同一身份");
});

test("v0.16 identity：不同 scoped / 普通 npm 包不误判", () => {
	const { core } = tmpBase();
	assert.deepEqual(core.findSettingsDuplicates(["npm:@a/x", "npm:@b/x"]), []);
	assert.deepEqual(core.findSettingsDuplicates(["npm:foo", "npm:bar"]), []);
});

test("v0.16 identity：本地路径按绝对路径识别，同名目录不冲突", () => {
	const { core } = tmpBase();
	const a = path.join(core.paths.baseDir, "a", "pi-x");
	const b = path.join(core.paths.baseDir, "b", "pi-x");
	fs.mkdirSync(a, { recursive: true });
	fs.mkdirSync(b, { recursive: true });
	assert.deepEqual(core.findSettingsDuplicates([a, b]), [], "两个不同本地路径是不同包");
});

// ── v0.16 T2：状态保留（off 不清历史、未知字段不被覆盖）──────────────────
test("v0.16 T2：/scene off 保留 lastScene（历史线仍可用）", () => {
	const { core } = tmpBase();
	core.saveScenes({ common: { packages: [] }, scenes: { office: { packages: ["npm:foo"] } } });
	core.applyToSettings(core.computeTarget("office", core.loadScenes()), "office", undefined, "project");
	core.recordSceneUse("office");
	assert.equal(core.loadProjectState().lastScene, "office");

	core.applyToSettings(core.computeTarget(null, core.loadScenes()), null, undefined, "project");
	assert.equal(core.loadProjectState().lastScene, "office", "off 只清 active，不清 lastScene");
});

test("v0.16 T2：切换写 state 时保留未知字段", () => {
	const { core } = tmpBase();
	core.saveProjectState({
		active: null,
		managed: { packages: [], skills: [] },
		version: 2,
		migrateNotified: true,
		suggest: { ignoreStreak: 2, lastSuggestedAt: "2026-01-01T00:00:00.000Z" },
	});
	core.saveUserState({ active: null, managed: { packages: [], skills: [] }, version: 2, migrateNotified: true });

	core.applyToSettings(core.computeTarget(null, core.loadScenes()), null, undefined, "project");

	const p = core.loadProjectState();
	assert.equal(p.migrateNotified, true, "项目层 migrateNotified 保留");
	assert.equal(p.suggest.ignoreStreak, 2, "项目层冷却计数保留");
	assert.equal(p.suggest.lastSuggestedAt, "2026-01-01T00:00:00.000Z", "项目层时间戳保留");
	assert.equal(core.loadUserState().migrateNotified, true, "全局层 migrateNotified 保留");
});

// ── v0.16 T3：切换事务性（失败回滚 + 错误日志）──────────────────────────
test("v0.16 T3：后续写入失败 → 已写文件全部回滚，错误落日志", () => {
	const { core } = tmpBase();
	core.saveScenes({ common: { packages: [] }, scenes: { office: { packages: ["npm:foo"] } } });
	writeSettings(core, { packages: ["npm:keep"], skills: ["keep"] });
	fs.mkdirSync(path.dirname(core.paths.projectSettingsFile), { recursive: true });
	fs.writeFileSync(core.paths.projectSettingsFile, JSON.stringify({ packages: [], skills: [] }));
	const beforeUser = fs.readFileSync(core.paths.settingsFile, "utf8");
	const beforeProj = fs.readFileSync(core.paths.projectSettingsFile, "utf8");

	// 最后一个 rename 目标被目录占位 → 提交阶段失败
	fs.mkdirSync(core.paths.projectStateFile, { recursive: true });

	assert.throws(() =>
		core.applyToSettings(core.computeTarget("office", core.loadScenes()), "office", undefined, "project"),
	);

	assert.equal(fs.readFileSync(core.paths.settingsFile, "utf8"), beforeUser, "全局 settings 应回滚");
	assert.equal(fs.readFileSync(core.paths.projectSettingsFile, "utf8"), beforeProj, "项目 settings 应回滚");
	assert.ok(fs.existsSync(core.paths.errorLog), "错误日志应生成");
	assert.match(fs.readFileSync(core.paths.errorLog, "utf8"), /commit|scenes-state/, "日志应标明失败阶段");
});

// ── v0.16 T5：运行时工具归因 + 反思 opt-in ─────────────────────────────
test("v0.16 T5：工具来源路径归因到包身份（npm/scoped/git/local）", () => {
	const { core } = tmpBase();
	const nm = path.join(core.paths.npmDir, "node_modules");

	const lens = path.join(nm, "pi-lens", "dist", "index.js");
	fs.mkdirSync(path.dirname(lens), { recursive: true });
	fs.writeFileSync(lens, "");
	assert.equal(core.toolSourcePackage(lens), "pi-lens");

	const scoped = path.join(nm, "@scope", "pkg", "index.js");
	fs.mkdirSync(path.dirname(scoped), { recursive: true });
	fs.writeFileSync(scoped, "");
	assert.equal(core.toolSourcePackage(scoped), "@scope/pkg");

	const gitFile = path.join(core.paths.gitRoot, "github.com", "mattpocock", "skills", "skills", "x", "index.ts");
	fs.mkdirSync(path.dirname(gitFile), { recursive: true });
	fs.writeFileSync(gitFile, "");
	const cfg = { scenes: { coding: { packages: ["git:github.com/mattpocock/skills"] } } };
	assert.equal(core.toolSourcePackage(gitFile, cfg), "github.com/mattpocock/skills");

	const localRoot = path.join(core.paths.baseDir, "pi-local");
	fs.mkdirSync(localRoot, { recursive: true });
	fs.writeFileSync(path.join(localRoot, "index.js"), "");
	const cfgLocal = { scenes: { c: { packages: [localRoot] } } };
	assert.equal(core.toolSourcePackage(path.join(localRoot, "index.js"), cfgLocal), localRoot);

	assert.equal(core.toolSourcePackage(path.join(core.paths.baseDir, "unknown", "x.js"), {}), null);
});

test("v0.16 T5：反思默认关闭，evolve.reflection=true 才开启", () => {
	const { core } = tmpBase();
	assert.equal(core.reflectionEnabled({}), false);
	assert.equal(core.reflectionEnabled({ evolve: {} }), false);
	assert.equal(core.reflectionEnabled({ evolve: { reflection: true } }), true);
});

// ── v0.16 T4：doctor 体检 + diff 预览 ──────────────────────────────────
test("v0.16 T4：doctor 对合法配置零告警", () => {
	const { core } = tmpBase();
	const skillDir = path.join(core.paths.scenesRoot, "office", "skills");
	const promptDir = path.join(core.paths.scenesRoot, "office", "prompts");
	fs.mkdirSync(skillDir, { recursive: true });
	fs.mkdirSync(promptDir, { recursive: true });
	const cfg = {
		common: { packages: [], skills: [], prompts: [] },
		scenes: { office: { packages: [], skills: [skillDir], prompts: [promptDir] } },
	};
	assert.deepEqual(core.diagnose(cfg), []);
});

test("v0.16 T4：doctor 检出 MCP 明文密钥", () => {
	const { core } = tmpBase();
	const cfg = {
		common: {
			packages: [],
			skills: [],
			mcpServers: { db: { command: "db-mcp", env: { DB_PASSWORD: "hunter2" } } },
		},
		scenes: {},
	};
	const findings = core.diagnose(cfg);
	assert.ok(findings.some((f) => f.code === "plaintext-mcp-secret"), "应检出明文密码");
});

test("v0.16 T4：doctor 检出跨层同包双写法", () => {
	const { core } = tmpBase();
	writeSettings(core, { packages: ["npm:pi-lens"], skills: [] });
	fs.mkdirSync(path.dirname(core.paths.projectSettingsFile), { recursive: true });
	fs.writeFileSync(core.paths.projectSettingsFile, JSON.stringify({ packages: ["npm:pi-lens"], skills: [] }));
	const findings = core.diagnose({ common: { packages: [] }, scenes: {} });
	assert.ok(findings.some((f) => f.code === "duplicate-cross-layer"));
});

test("v0.16 T4：diff 列出增删的包 / skill / prompt / MCP，并标记共享扩展", () => {
	const { core } = tmpBase();
	const cfg = {
		common: { packages: ["npm:pi-carryover"], skills: [], prompts: [], mcpServers: {} },
		scenes: {
			a: { packages: ["npm:a"], skills: ["/s/a"], prompts: ["/p/a"], mcpServers: { x: {} } },
			b: { packages: ["npm:b"], skills: ["/s/b"], prompts: ["/p/b"], mcpServers: { y: {} } },
		},
	};
	const d = core.diffTarget("a", "b", cfg);
	assert.deepEqual(d.added.packages, ["npm:b"]);
	assert.deepEqual(d.removed.packages, ["npm:a"]);
	assert.deepEqual(d.added.skills, ["/s/b"]);
	assert.deepEqual(d.removed.skills, ["/s/a"]);
	assert.deepEqual(d.added.prompts, ["/p/b"]);
	assert.deepEqual(d.removed.prompts, ["/p/a"]);
	assert.deepEqual(d.added.mcpServers, ["y"]);
	assert.deepEqual(d.removed.mcpServers, ["x"]);
	assert.equal(d.sharedPackages.length, 1, "场景包标记为共享全局安装");
});

test("v0.16 T2：state 未知字段（非白名单）也保留", () => {
	const { core } = tmpBase();
	fs.mkdirSync(path.dirname(core.paths.projectStateFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectStateFile,
		JSON.stringify({ active: null, managed: { packages: [], skills: [] }, version: 2, customField: { a: 1 } }),
	);
	fs.writeFileSync(
		core.paths.stateFile,
		JSON.stringify({ active: null, managed: { packages: [], skills: [] }, version: 2, customUser: true }),
	);
	core.applyToSettings(core.computeTarget(null, core.loadScenes()), null, undefined, "project");
	const p = JSON.parse(fs.readFileSync(core.paths.projectStateFile, "utf8"));
	const u = JSON.parse(fs.readFileSync(core.paths.stateFile, "utf8"));
	assert.deepEqual(p.customField, { a: 1 }, "项目层未知字段保留");
	assert.equal(u.customUser, true, "全局层未知字段保留");
});

test("v0.16 T4：doctor 在激活场景继承环时不崩溃并报告", () => {
	const { core } = tmpBase();
	core.saveScenes({ scenes: { a: { extends: "b", packages: [] }, b: { extends: "a", packages: [] } } });
	core.saveProjectState({ active: "a", managed: { packages: [], skills: [] }, version: 2 });
	const findings = core.diagnose(core.loadScenes());
	assert.ok(findings.some((f) => f.code === "invalid-extends"), JSON.stringify(findings));
});

// ── v0.17 T1：项目 overlay ─────────────────────────────────────────────
test("v0.17 overlay：项目覆盖标量、数组替换、mcp 合并、全局字段保留", () => {
	const { core } = tmpBase();
	core.saveScenes({
		common: { packages: [], skills: [] },
		scenes: {
			office: {
				description: "global",
				icon: "G",
				packages: ["npm:g"],
				skills: ["~/gs"],
				prompts: ["~/gp"],
				mcpServers: { a: { command: "a" } },
			},
			base: { description: "base", packages: ["npm:base"] },
		},
	});
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({
			scenes: {
				office: { description: "project", packages: ["npm:p"], mcpServers: { b: { command: "b" } } },
				child: { extends: "base", description: "child" },
			},
		}),
	);

	const cfg = core.loadScenes();
	assert.equal(cfg.scenes.office.description, "project", "项目标量覆盖");
	assert.equal(cfg.scenes.office.icon, "G", "项目未设置的字段保留全局");
	assert.deepEqual(cfg.scenes.office.packages, ["npm:p"], "packages 有则替换");
	assert.deepEqual(cfg.scenes.office.skills, ["~/gs"], "skills 未设置则保留全局");
	assert.deepEqual(cfg.scenes.office.prompts, ["~/gp"], "prompts 未设置则保留全局");
	assert.deepEqual(Object.keys(cfg.scenes.office.mcpServers).sort(), ["a", "b"], "mcp 按 key 合并");
	assert.equal(cfg.scenes.child.extends, "base", "项目场景可继承全局场景");
});

test("v0.17 overlay：common 加法合并（数组 union + 身份去重）", () => {
	const { core } = tmpBase();
	core.saveScenes({
		common: { packages: ["npm:a"], skills: ["~/g1"], prompts: ["~/p1"] },
		scenes: {},
	});
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({ common: { packages: ["npm:b", "npm:a"], skills: ["~/g2"], prompts: ["~/p1"] } }),
	);
	const cfg = core.loadScenes();
	assert.deepEqual(cfg.common.packages, ["npm:a", "npm:b"]);
	assert.deepEqual(cfg.common.skills, ["~/g1", "~/g2"]);
	assert.deepEqual(cfg.common.prompts, ["~/p1"]);
});

test("v0.17 overlay：项目场景相对路径解析到 <cwd>/.pi", () => {
	const { core } = tmpBase();
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({
			scenes: { office: { skills: ["./scenes/office/skills"], prompts: ["scenes/office/prompts"] } },
		}),
	);
	const cfg = core.loadScenes();
	assert.equal(cfg.scenes.office.skills[0], path.join(core.paths.projectDir, "scenes/office/skills"));
	assert.equal(cfg.scenes.office.prompts[0], path.join(core.paths.projectDir, "scenes/office/prompts"));
});

test("v0.17 overlay：写回按场景所在层（project/both→项目，global→全局）", () => {
	const { core } = tmpBase();
	core.saveScenes({ scenes: { globalOnly: { description: "g" }, both: { description: "g" } } });
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({ scenes: { projectOnly: { description: "p" }, both: { description: "p" } } }),
	);

	core.persistScene("projectOnly", { description: "p2" });
	core.persistScene("globalOnly", { description: "g2" });
	core.persistScene("both", { description: "p3" });

	const p = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	const g = JSON.parse(fs.readFileSync(core.paths.scenesFile, "utf8"));
	assert.equal(p.scenes.projectOnly.description, "p2");
	assert.equal(g.scenes.globalOnly.description, "g2");
	assert.equal(p.scenes.both.description, "p3", "both 写项目层");
	assert.equal(g.scenes.both.description, "g", "both 不改全局");
});

test("v0.17 overlay：项目场景目录映射为 settings 相对路径，并写回 ./scenes/...", () => {
	const { core } = tmpBase();
	const skillDir = path.join(core.paths.projectScenesRoot, "office", "skills");
	fs.mkdirSync(skillDir, { recursive: true });
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({ scenes: { office: { skills: ["./scenes/office/skills"] } } }),
	);

	const target = core.computeTarget("office", core.loadScenes());
	core.applyToSettings(target, "office", undefined, "project");
	const settings = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(settings.skills.includes("scenes/office/skills"), JSON.stringify(settings.skills));

	core.persistScene("office", { skills: [skillDir] });
	const p = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.deepEqual(p.scenes.office.skills, ["./scenes/office/skills"], "写回项目层用相对路径");
});

// ── v0.17 T2：export / import ──────────────────────────────────────────
function officeFixture(core) {
	const skillDir = path.join(core.paths.scenesRoot, "office", "skills");
	fs.mkdirSync(path.join(skillDir, "demo"), { recursive: true });
	fs.writeFileSync(path.join(skillDir, "demo", "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n# Demo\n");
	const promptDir = path.join(core.paths.scenesRoot, "office", "prompts");
	fs.mkdirSync(promptDir, { recursive: true });
	fs.writeFileSync(path.join(promptDir, "hello.md"), "# Hello\n");
	core.saveScenes({
		scenes: {
			office: {
				description: "office",
				icon: "O",
				packages: ["npm:pi-docparser"],
				skills: [skillDir],
				prompts: [promptDir],
				mcpServers: { db: { command: "db" } },
				keywords: ["doc"],
			},
		},
	});
	return { skillDir, promptDir };
}

test("v0.17 export json：场景包字段完整", () => {
	const { core } = tmpBase();
	officeFixture(core);
	const out = path.join(core.paths.baseDir, "office.scene.json");
	const r = core.exportScene("office", "json", out);
	assert.equal(r.files, 1);
	const pkg = JSON.parse(fs.readFileSync(out, "utf8"));
	assert.equal(pkg.schemaVersion, 1);
	assert.equal(pkg.name, "office");
	assert.deepEqual(pkg.packages, ["npm:pi-docparser"]);
	assert.deepEqual(pkg.mcpServers, { db: { command: "db" } });
	assert.deepEqual(pkg.keywords, ["doc"]);
});

test("v0.17 export dir：自包含 skills/prompts + 路径重写", () => {
	const { core } = tmpBase();
	officeFixture(core);
	const out = path.join(core.paths.baseDir, "office.scene");
	core.exportScene("office", "dir", out);
	assert.ok(fs.existsSync(path.join(out, "scene.json")));
	assert.ok(fs.existsSync(path.join(out, "skills", "demo", "SKILL.md")));
	assert.ok(fs.existsSync(path.join(out, "prompts", "hello.md")));
	const pkg = JSON.parse(fs.readFileSync(path.join(out, "scene.json"), "utf8"));
	assert.deepEqual(pkg.skills, ["./skills"]);
	assert.deepEqual(pkg.prompts, ["./prompts"]);
});

test("v0.17 export claude：plugin.json + skills + commands + .mcp.json", () => {
	const { core } = tmpBase();
	officeFixture(core);
	const out = path.join(core.paths.baseDir, "office.claude");
	core.exportScene("office", "claude", out);
	assert.ok(fs.existsSync(path.join(out, ".claude-plugin", "plugin.json")));
	assert.ok(fs.existsSync(path.join(out, "skills", "demo", "SKILL.md")));
	assert.ok(fs.existsSync(path.join(out, "commands", "hello.md")));
	assert.ok(fs.existsSync(path.join(out, ".mcp.json")));
	const plugin = JSON.parse(fs.readFileSync(path.join(out, ".claude-plugin", "plugin.json"), "utf8"));
	assert.equal(plugin.name, "office");
});

test("v0.17 import dir：默认项目层 + 相对路径 + 往返等价", async () => {
	const { core } = tmpBase();
	officeFixture(core);
	const out = path.join(core.paths.baseDir, "office.scene");
	core.exportScene("office", "dir", out);

	const r = await core.importScene(out, { scope: "project" });
	assert.equal(r.sceneName, "office");
	assert.equal(r.scope, "project");
	const proj = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.deepEqual(proj.scenes.office.skills, ["./scenes/office/skills"]);
	assert.deepEqual(proj.scenes.office.prompts, ["./scenes/office/prompts"]);
	assert.ok(fs.existsSync(path.join(core.paths.projectScenesRoot, "office", "skills", "demo", "SKILL.md")));

	const rt = core.sceneToPackage("office", core.loadScenes());
	assert.deepEqual(rt.packages, ["npm:pi-docparser"]);
	assert.deepEqual(rt.mcpServers, { db: { command: "db" } });
	assert.deepEqual(rt.keywords, ["doc"]);
});

test("v0.17 import json：--global 写全局层", async () => {
	const { core } = tmpBase();
	officeFixture(core);
	const out = path.join(core.paths.baseDir, "office.scene.json");
	core.exportScene("office", "json", out);
	const r = await core.importScene(out, { scope: "global", name: "office-global" });
	assert.equal(r.scope, "global");
	const g = JSON.parse(fs.readFileSync(core.paths.scenesFile, "utf8"));
	assert.ok(g.scenes["office-global"]);
});

test("v0.17 import url：HTTPS/data URL 解析场景包", async () => {
	const { core } = tmpBase();
	const pkg = { schemaVersion: 1, name: "url-scene", packages: ["npm:x"] };
	const url = `data:application/json,${encodeURIComponent(JSON.stringify(pkg))}`;
	const r = await core.importScene(url, { scope: "project" });
	assert.equal(r.sceneName, "url-scene");
	const p = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.ok(p.scenes["url-scene"]);
});

test("v0.17 import scene-set：一次导入多个场景", async () => {
	const { core } = tmpBase();
	const setFile = path.join(core.paths.baseDir, "set.json");
	fs.writeFileSync(setFile, JSON.stringify({ scenes: { a: { description: "a" }, b: { description: "b" } } }));
	const r = await core.importScene(setFile, { scope: "project" });
	assert.deepEqual(r.scenes.sort(), ["a", "b"]);
	const p = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.ok(p.scenes.a && p.scenes.b);
});

// ── v0.17 T3：锁文件 ───────────────────────────────────────────────────
test("v0.17 lock：记录 npm 版本与 git commit", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "pi-x");
	fs.mkdirSync(pkgDir, { recursive: true });
	fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "1.2.3" }));

	const gitDir = path.join(core.paths.gitRoot, "github.com", "u", "r");
	fs.mkdirSync(gitDir, { recursive: true });
	spawnSync("git", ["init"], { cwd: gitDir });
	spawnSync("git", ["-C", gitDir, "config", "user.email", "t@example.com"]);
	spawnSync("git", ["-C", gitDir, "config", "user.name", "t"]);
	fs.writeFileSync(path.join(gitDir, "x.txt"), "x");
	spawnSync("git", ["-C", gitDir, "add", "."]);
	const commit = spawnSync("git", ["-C", gitDir, "commit", "-m", "init"], { encoding: "utf8" });
	if (commit.status !== 0) return; // 环境无 git 身份：跳过 commit 断言
	const sha = spawnSync("git", ["-C", gitDir, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();

	core.saveScenes({ scenes: { s: { packages: ["npm:pi-x", "git:github.com/u/r"] } } });
	const lock = core.buildLock(core.loadScenes());
	assert.equal(lock.lockVersion, 1);
	assert.equal(lock.packages["npm:pi-x"].version, "1.2.3");
	assert.equal(lock.packages["git:github.com/u/r"].commit, sha);
});

test("v0.17 lock：漂移检测 + 缺锁不报错", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "pi-x");
	fs.mkdirSync(pkgDir, { recursive: true });
	fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "1.2.3" }));
	core.saveScenes({ scenes: { s: { packages: ["npm:pi-x"] } } });

	assert.deepEqual(core.lockDrift(core.loadScenes(), null), [], "无锁文件不报错");
	const lock = { lockVersion: 1, generatedAt: "x", packages: { "npm:pi-x": { kind: "npm", name: "pi-x", version: "1.0.0" } } };
	const drifts = core.lockDrift(core.loadScenes(), lock);
	assert.equal(drifts.length, 1);
	assert.equal(drifts[0].expected, "1.0.0");
	assert.equal(drifts[0].actual, "1.2.3");
});

test("v0.17 lock：项目 overlay 存在时写项目锁", () => {
	const { core } = tmpBase();
	core.saveScenes({ scenes: { s: { packages: [] } } });
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(core.paths.projectScenesFile, JSON.stringify({ scenes: {} }));
	const r = core.writeLock(core.loadScenes());
	assert.equal(r.path, core.paths.projectLockFile);
	assert.ok(fs.existsSync(core.paths.projectLockFile));
});

// ── v0.17 T4：minimal init / presets / schema ──────────────────────────
test("v0.17 init --minimal：只建 common + office + schema", () => {
	const { core } = tmpBase();
	const created = core.scaffold({ minimal: true });
	const cfg = core.loadScenes();
	assert.deepEqual(Object.keys(cfg.scenes), ["office"]);
	assert.equal(cfg.$schema, "./scenes.schema.json");
	assert.ok(fs.existsSync(core.paths.schemaFile), "schema 应复制到全局目录");
	assert.ok(created.some((p) => p.endsWith("scenes.json")));
	assert.ok(!fs.existsSync(path.join(core.paths.scenesRoot, "pm")), "minimal 不建其他场景目录");
});

test("v0.17 init --project：写项目层 + 相对路径 + 项目 schema", () => {
	const { core } = tmpBase();
	core.scaffold({ project: true });
	assert.ok(fs.existsSync(core.paths.projectScenesFile));
	const raw = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.equal(raw.$schema, "./scenes.schema.json");
	assert.deepEqual(raw.scenes.office.skills, ["./scenes/office/skills"]);
	assert.deepEqual(raw.scenes.office.prompts, ["./scenes/office/prompts"]);
	assert.ok(fs.existsSync(core.paths.projectSchemaFile));
	assert.ok(fs.existsSync(path.join(core.paths.projectScenesRoot, "office", "skills")));
	assert.ok(core.loadScenes().scenes.office, "项目模板可被 loadScenes 读到");
});

test("v0.17 presets：只补缺失，不覆盖用户定义", () => {
	const { core } = tmpBase();
	core.saveScenes({ scenes: { office: { description: "mine", packages: [] } } });
	const missing = core.missingPresets(core.loadScenes());
	assert.ok(missing.includes("pm"));
	assert.ok(!missing.includes("office"));
	const { cfg, added } = core.mergePresets(core.loadRawGlobal(), missing);
	assert.ok(added.includes("pm"));
	assert.equal(cfg.scenes.office.description, "mine", "已有场景不被覆盖");
	assert.ok(cfg.scenes.pm, "缺失预置被补入");
});

test("v0.17 schema：随包提供且可解析", () => {
	const schemaPath = path.join(process.cwd(), "assets", "scenes.schema.json");
	assert.ok(fs.existsSync(schemaPath));
	const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
	assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
	assert.ok(schema.$defs.scene);
});

// ── v0.17 review fixes ─────────────────────────────────────────────────
test("v0.17 overlay：项目 common 的相对路径也解析", () => {
	const { core } = tmpBase();
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({ common: { skills: ["./scenes/shared/skills"] } }),
	);
	const cfg = core.loadScenes();
	assert.equal(cfg.common.skills[0], path.join(core.paths.projectDir, "scenes/shared/skills"));
});

test("v0.17 export json：项目场景输出 ./scenes 相对路径并提示 ~ 路径", () => {
	const { core } = tmpBase();
	const skillDir = path.join(core.paths.projectScenesRoot, "office", "skills");
	fs.mkdirSync(skillDir, { recursive: true });
	fs.mkdirSync(path.dirname(core.paths.projectScenesFile), { recursive: true });
	fs.writeFileSync(
		core.paths.projectScenesFile,
		JSON.stringify({ scenes: { office: { skills: ["./scenes/office/skills"], prompts: ["~/shared/prompts"] } } }),
	);
	const out = path.join(core.paths.baseDir, "office.json");
	const r = core.exportScene("office", "json", out);
	const pkg = JSON.parse(fs.readFileSync(out, "utf8"));
	assert.deepEqual(pkg.skills, ["./scenes/office/skills"]);
	assert.ok(r.warnings.some((w) => w.includes("~/shared/prompts")), JSON.stringify(r.warnings));
});

test("v0.17 import：--as 支持中文名", async () => {
	const { core } = tmpBase();
	const pkg = { schemaVersion: 1, name: "x", packages: [] };
	const url = `data:application/json,${encodeURIComponent(JSON.stringify(pkg))}`;
	const r = await core.importScene(url, { scope: "project", name: "中文场景" });
	assert.equal(r.sceneName, "中文场景");
	const p = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.ok(p.scenes["中文场景"]);
});

// ── v0.18 T1：预算估算 ─────────────────────────────────────────────────
test("v0.18 budget：skills/prompts/mcp 估算 + 包重量", () => {
	const { core } = tmpBase();
	const skillDir = path.join(core.paths.scenesRoot, "office", "skills");
	fs.mkdirSync(path.join(skillDir, "demo"), { recursive: true });
	fs.writeFileSync(
		path.join(skillDir, "demo", "SKILL.md"),
		"---\nname: demo\ndescription: A demo skill with a reasonably long description.\n---\n# Demo\n",
	);
	const promptDir = path.join(core.paths.scenesRoot, "office", "prompts");
	fs.mkdirSync(promptDir, { recursive: true });
	fs.writeFileSync(path.join(promptDir, "hello.md"), "---\ndescription: Say hello to the user\n---\n# Hello\n");
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "pi-x");
	fs.mkdirSync(pkgDir, { recursive: true });
	fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "1.2.3" }));
	fs.writeFileSync(path.join(pkgDir, "index.js"), "x".repeat(400));

	core.saveScenes({
		scenes: { office: { packages: ["npm:pi-x"], skills: [skillDir], prompts: [promptDir], mcpServers: { db: {} } } },
	});
	const b = core.estimateBudget(core.loadScenes(), "office");
	assert.equal(b.skills.length, 1);
	assert.ok(b.skills[0].tokens > 0);
	assert.equal(b.prompts.length, 1);
	assert.ok(b.prompts[0].tokens > 0);
	assert.equal(b.mcpServers.length, 1);
	assert.equal(b.packages.length, 1);
	assert.equal(b.packages[0].version, "1.2.3");
	assert.ok((b.packages[0].sizeBytes ?? 0) > 0);
	assert.ok(b.totalTokens >= b.skillTokens + b.promptTokens);
	assert.equal(b.approximate, true, "无运行时工具 → 静态估算");
});

test("v0.18 budget：运行时工具元数据优先，approximate=false", () => {
	const { core } = tmpBase();
	const pkgDir = path.join(core.paths.npmDir, "node_modules", "pi-x");
	fs.mkdirSync(path.join(pkgDir, "dist"), { recursive: true });
	fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "1.0.0" }));
	const sourcePath = path.join(pkgDir, "dist", "index.js");
	fs.writeFileSync(sourcePath, "");
	core.saveScenes({ scenes: { s: { packages: ["npm:pi-x"] } } });
	const b = core.estimateBudget(core.loadScenes(), "s", {
		tools: [{ name: "tool_x", description: "does x", parameters: { type: "object" }, sourcePath }],
	});
	assert.equal(b.tools.length, 1);
	assert.ok(b.tools[0].tokens > 0);
	assert.equal(b.approximate, false);
});

test("v0.18/v0.19.7 budget：measurePayload 计算 token 差值", () => {
	const { core } = tmpBase();
	const skillDir = path.join(core.paths.scenesRoot, "office", "skills");
	fs.mkdirSync(path.join(skillDir, "demo"), { recursive: true });
	fs.writeFileSync(path.join(skillDir, "demo", "SKILL.md"), "---\nname: demo\ndescription: x\n---\n");
	core.saveScenes({ scenes: { office: { skills: [skillDir] }, writing: {} } });
	const d = core.measurePayload("office", "writing", core.loadScenes());
	assert.ok(d.delta.tokens < 0, "writing 更轻");
	assert.equal(d.delta.tools, 0);
	assert.ok(d.delta.percent !== null);
});

// ── v0.18 T3：切换历史 ─────────────────────────────────────────────────
test("v0.18 history：记录、排序、上限与 lastSwitch", () => {
	const { core } = tmpBase();
	core.recordSwitch(null, "office", "project", "user");
	core.recordSwitch("office", "writing", "project", "project");
	core.recordSwitch("writing", null, "user", "project");
	const h = core.switchHistory();
	assert.equal(h.length, 3);
	assert.equal(h[0].to, "office");
	assert.equal(core.lastSwitch()?.to, null);
	assert.equal(core.lastSwitch()?.scope, "user");
	assert.equal(core.lastSwitch()?.fromScope, "project", "undo 应回到 from 所在层");
	for (let i = 0; i < 25; i++) core.recordSwitch(i % 2 ? "a" : "b", i % 2 ? "b" : "a", "project");
	assert.ok(core.loadProjectState().history.length <= 20, "历史按层封顶 20");
});

test("v0.18 statsSnapshot：场景/资源/反思/冷却/历史", () => {
	const { core } = tmpBase();
	core.saveUsage({
		autoEvolve: true,
		perScene: { office: { sessions: 3, lastActive: "2026-12-01" } },
		perResource: { "npm:pi-x": { toolCalls: 7, reflections: { useful: 2, unused: 1 } } },
		unmanagedSeen: { "npm:pi-y": { count: 2, lastSeen: "2026-12-01", scenes: ["office"] } },
	});
	core.saveProjectState({ active: "office", managed: { packages: [], skills: [] }, version: 2, suggest: { ignoreStreak: 2 } });
	core.recordSwitch(null, "office", "project");
	const s = core.statsSnapshot();
	assert.equal(s.active, "office");
	assert.equal(s.autoEvolve, true);
	assert.equal(s.cooldown, 2);
	assert.equal(s.scenes[0][0], "office");
	assert.equal(s.resources[0].toolCalls, 7);
	assert.equal(s.reflection[0].useful, 2);
	assert.equal(s.unmanaged[0].count, 2);
	assert.equal(s.history.length, 1);
});

// ── v0.19 T2：MCP 环境变量与密钥 ──────────────────────────────────────
test("v0.19 MCP：${ENV} 在 apply 前展开，未设置保留原样", () => {
	const { core } = tmpBase();
	process.env.PI_SCENES_TEST_TOKEN = "s3cret";
	core.saveScenes({
		scenes: {
			s: {
				mcpServers: {
					db: { command: "db", env: { TOKEN: "${PI_SCENES_TEST_TOKEN}", MISSING: "${PI_SCENES_TEST_MISSING}" } },
				},
			},
		},
	});
	const t = core.computeTarget("s", core.loadScenes());
	assert.deepEqual(t.mcpServers.db, {
		command: "db",
		env: { TOKEN: "s3cret", MISSING: "${PI_SCENES_TEST_MISSING}" },
	});
	delete process.env.PI_SCENES_TEST_TOKEN;
});

test("v0.19 MCP：doctor 报告未设置的环境变量", () => {
	const { core } = tmpBase();
	delete process.env.PI_SCENES_TEST_MISSING;
	core.saveScenes({ scenes: { s: { mcpServers: { db: { env: { TOKEN: "${PI_SCENES_TEST_MISSING}" } } } } } });
	const findings = core.diagnose(core.loadScenes());
	assert.ok(findings.some((f) => f.code === "unresolved-mcp-env"), JSON.stringify(findings));
});

test("v0.19 import：Claude 插件明文密钥写入 secretPaths", () => {
	const { core } = tmpBase();
	const dir = path.join(core.paths.baseDir, "plugin-secret");
	fs.mkdirSync(path.join(dir, ".claude-plugin"), { recursive: true });
	fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "secret-plugin" }));
	fs.writeFileSync(
		path.join(dir, ".mcp.json"),
		JSON.stringify({ mcpServers: { db: { command: "db", env: { API_KEY: "plain" } } } }),
	);
	const r = core.importClaudePlugin(dir, { sceneName: "secret-plugin" });
	assert.ok(r.secretPaths.some((p) => p.endsWith("API_KEY")), JSON.stringify(r.secretPaths));
});

test("v0.19 init --project：缺少 .pi/ 时提示 gitignore", () => {
	const { core } = tmpBase();
	assert.equal(core.needsGitignoreHint(), true);
	fs.writeFileSync(path.join(path.dirname(core.paths.projectDir), ".gitignore"), "node_modules/\n.pi/\n");
	assert.equal(core.needsGitignoreHint(), false);
});

// ── v0.19 T4：文档站 ───────────────────────────────────────────────────
test("v0.19 site：静态站点与关键章节存在", () => {
	const html = fs.readFileSync(path.join(process.cwd(), "site", "index.html"), "utf8");
	assert.match(html, /id="quickstart"/);
	assert.match(html, /id="portable"/);
	assert.match(html, /id="budget"/);
	assert.match(html, /id="commands"/);
	assert.match(html, /pi install npm:pi-scenes/);
	assert.match(html, /github\.com\/Feng-H\/pi-scenes/);
	const css = fs.readFileSync(path.join(process.cwd(), "site", "style.css"), "utf8");
	assert.match(css, /--accent/);
	const wf = fs.readFileSync(path.join(process.cwd(), ".github", "workflows", "pages.yml"), "utf8");
	assert.match(wf, /upload-pages-artifact/);
	assert.match(wf, /path: site/);
});

test("v0.19 expandEnvPlaceholders：字符串/对象/数组递归展开", async () => {
	const { expandEnvPlaceholders } = await import("../extensions/scenes.ts");
	process.env.PI_SCENES_E2E = "v1";
	const out = expandEnvPlaceholders({
		a: "${PI_SCENES_E2E}",
		b: { c: ["${PI_SCENES_E2E}", "plain"] },
		d: "${PI_SCENES_E2E_MISSING}",
	});
	assert.deepEqual(out, { a: "v1", b: { c: ["v1", "plain"] }, d: "${PI_SCENES_E2E_MISSING}" });
	delete process.env.PI_SCENES_E2E;
});

// ── v0.19.1 T1/T2：registry search + /scene add ───────────────────────
function stubFetch(routes) {
	return async (url) => {
		const hit = routes[url];
		if (!hit) return { ok: false, status: 404, text: async () => "" };
		return { ok: true, status: 200, text: async () => (typeof hit === "string" ? hit : JSON.stringify(hit)) };
	};
}

test("v0.19.1 search：注册表拉取 + 关键词过滤 + builtin 标记", async () => {
	const { core } = tmpBase();
	const index = {
		schemaVersion: 1,
		presets: [
			{ name: "code-matt-pocock", description: "built-in coding", builtin: true, source: "Feng-H/pi-scenes", icon: "🍖" },
			{ name: "sales", description: "sales workflow", source: "acme/presets", keywords: ["crm", "hubspot"] },
		],
	};
	const f = stubFetch({ "https://raw.githubusercontent.com/Feng-H/pi-scenes-presets/main/index.json": index });

	const all = await core.searchRegistry(core.loadScenes(), null, f);
	assert.equal(all.results.length, 2);
	assert.equal(all.errors.length, 0);

	const hit = await core.searchRegistry(core.loadScenes(), "hubspot", f);
	assert.equal(hit.results.length, 1);
	assert.equal(hit.results[0].entry.name, "sales");

	const builtin = await core.searchRegistry(core.loadScenes(), "code-matt", f);
	assert.equal(builtin.results[0].entry.builtin, true);
});

test("v0.19.1 search：额外注册表与不可达错误", async () => {
	const { core } = tmpBase();
	core.saveScenes({ registries: ["acme/registry"] });
	const f = stubFetch({ "https://raw.githubusercontent.com/acme/registry/main/index.json": { schemaVersion: 1, presets: [{ name: "x", source: "a/b" }] } });
	const ok = await core.searchRegistry(core.loadScenes(), null, f);
	assert.equal(ok.results.length, 1);
	assert.equal(ok.results[0].registry, "acme/registry");
	assert.ok(ok.results[0].entry.name === "x");

	const f2 = stubFetch({});
	const bad = await core.searchRegistry({ scenes: {} }, null, f2);
	assert.equal(bad.results.length, 0);
	assert.ok(bad.errors.length >= 1);
});

test("v0.20.2 searchPayload：installed 标记 + errors 透传", async () => {
	const { core, dir } = tmpBase();
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: [], skills: [] },
			scenes: { sales: { packages: [], skills: [] } },
			registries: ["acme/registry"],
		}),
	);
	const index = {
		schemaVersion: 1,
		presets: [
			{ name: "sales", description: "sales workflow", source: "acme/presets", keywords: ["crm"] },
			{ name: "code-matt-pocock", description: "built-in coding", builtin: true, source: "Feng-H/pi-scenes", icon: "🍖" },
		],
	};
	const f = stubFetch({ "https://raw.githubusercontent.com/acme/registry/main/index.json": index });
	const p = await core.searchPayload(core.loadScenes(), null, f);
	assert.equal(p.query, null);
	assert.equal(p.rows.length, 2);
	assert.equal(p.rows[0].registry, "acme/registry");
	assert.equal(p.rows.find((r) => r.name === "sales").installed, true);
	const builtin = p.rows.find((r) => r.name === "code-matt-pocock");
	assert.equal(builtin.installed, false);
	assert.equal(builtin.builtin, true);
	assert.equal(builtin.icon, "🍖");
	assert.equal(builtin.spec, "Feng-H/pi-scenes");
	assert.equal(p.rows.find((r) => r.name === "sales").spec, "acme/presets");

	const q = await core.searchPayload(core.loadScenes(), "CRM", f);
	assert.deepEqual(q.rows.map((r) => r.name), ["sales"]);
	assert.equal(q.query, "CRM");

	const bad = await core.searchPayload({ scenes: {} }, null, stubFetch({}));
	assert.equal(bad.rows.length, 0);
	assert.ok(bad.errors.length >= 1);
});

test("v0.20.2 searchPayload spec 可被 addFromRepo 解析（ref / path / URL）", async () => {
	const { core, dir } = tmpBase();
	fs.writeFileSync(
		path.join(dir, "scenes.json"),
		JSON.stringify({
			common: { packages: [], skills: [] },
			scenes: {},
			registries: ["acme/registry"],
		}),
	);
	const index = {
		schemaVersion: 1,
		presets: [
			{ name: "plain", description: "d", source: "acme/plain" },
			{ name: "tagged", description: "d", source: "acme/tagged", ref: "v1" },
			{ name: "pathed", description: "d", source: "acme/pathed", ref: "v1", path: "pkg" },
			{ name: "urltag", description: "d", source: "https://github.com/acme/urltag", ref: "v1" },
		],
	};
	const f = stubFetch({ "https://raw.githubusercontent.com/acme/registry/main/index.json": index });
	const payload = await core.searchPayload(core.loadScenes(), null, f);
	const spec = (name) => payload.rows.find((r) => r.name === name).spec;
	assert.equal(spec("plain"), "acme/plain");
	assert.equal(spec("tagged"), "acme/tagged#v1");
	assert.equal(spec("pathed"), "https://github.com/acme/pathed/tree/v1/pkg");
	assert.equal(spec("urltag"), "https://github.com/acme/urltag/tree/v1");

	const calls = [];
	const cloneImpl = (url, ref, dst) => {
		calls.push({ url, ref });
		for (const at of [dst, path.join(dst, "pkg")]) {
			fs.mkdirSync(at, { recursive: true });
			fs.writeFileSync(path.join(at, "scene.json"), JSON.stringify({ schemaVersion: 1, name: "x", description: "d" }));
		}
		return true;
	};
	await core.addFromRepo(spec("pathed"), { scope: "project", cloneImpl });
	await core.addFromRepo(spec("tagged"), { scope: "project", cloneImpl });
	await core.addFromRepo(spec("urltag"), { scope: "project", cloneImpl });
	assert.deepEqual(calls, [
		{ url: "https://github.com/acme/pathed", ref: "v1" },
		{ url: "https://github.com/acme/tagged", ref: "v1" },
		{ url: "https://github.com/acme/urltag", ref: "v1" },
	]);
});

test("v0.20.2 validateRegistryIndex：schema / 命名 / 重复 / 来源 / ref / path", () => {
	const { core } = tmpBase();
	const base = () => ({ name: "sales", description: "sales workflow", source: "acme/presets" });
	const codes = (p) => core.validateRegistryIndex([p]).map((i) => i.code);
	assert.deepEqual(codes(base()), []);
	assert.deepEqual(core.validateRegistryIndex({ presets: [] })[0].code, "presets-not-array");
	assert.deepEqual(codes({ ...base(), name: "" }), ["name-missing"]);
	assert.deepEqual(codes({ ...base(), name: "Bad_Name" }), ["name-pattern"]);
	assert.deepEqual(codes({ ...base(), description: "" }), ["description-missing"]);
	assert.deepEqual(codes({ ...base(), description: "x".repeat(170) }), ["description-too-long"]);
	assert.deepEqual(codes({ ...base(), description: "x".repeat(120) }), ["description-long"]);
	assert.deepEqual(codes({ ...base(), source: "" }), ["source-missing"]);
	assert.deepEqual(codes({ ...base(), source: "a b/c" }), ["source-whitespace"]);
	assert.deepEqual(codes({ ...base(), source: "not-a-repo" }), ["source-shape"]);
	assert.deepEqual(codes({ ...base(), ref: "/main" }), ["ref-shape"]);
	assert.deepEqual(codes({ ...base(), path: "../x" }), ["path-shape"]);
	assert.deepEqual(codes({ ...base(), keywords: "crm" }), ["keywords-type"]);
	assert.deepEqual(codes({ ...base(), extra: 1 }), ["unknown-key"]);
	assert.deepEqual(core.validateRegistryIndex([base(), { ...base() }]).map((i) => i.code), ["name-duplicate"]);
	assert.deepEqual(core.validateRegistryIndex([base(), { ...base(), name: "research", source: "https://example.com/x" }]), []);
});

test("v0.20.2 validateRegistries：跨注册表重复 warning + remote 可达性", async () => {
	const { core } = tmpBase();
	const idx = (name, source) => ({ schemaVersion: 1, presets: [{ name, description: "d", source }] });
	const f = stubFetch({
		"https://raw.githubusercontent.com/acme/one/main/index.json": idx("sales", "acme/sales"),
		"https://raw.githubusercontent.com/acme/two/main/index.json": idx("sales", "acme/two-sales"),
	});
	const checked = [];
	const ok = await core.validateRegistries(["acme/one", "acme/two"], {
		fetchImpl: f,
		remote: true,
		lsRemote: (url) => {
			checked.push(url);
			return true;
		},
	});
	assert.equal(ok.ok, true);
	assert.deepEqual(checked.sort(), ["https://github.com/acme/sales", "https://github.com/acme/two-sales"]);
	const cross = ok.registries[1].issues.find((i) => i.code === "name-cross-registry");
	assert.ok(cross && cross.level === "warning");

	const bad = await core.validateRegistries(["acme/one"], { fetchImpl: f, remote: true, lsRemote: () => false });
	assert.equal(bad.ok, false);
	assert.ok(bad.registries[0].issues.some((i) => i.code === "source-unreachable"));

	const unreachable = await core.validateRegistries(["nope/none"], { fetchImpl: stubFetch({}) });
	assert.equal(unreachable.ok, false);
	assert.equal(unreachable.registries[0].issues[0].code, "registry-unreachable");
});

test("v0.19.1 add：cloneImpl 物化仓库 → 导入场景包 + skills 复制", async () => {
	const { core } = tmpBase();
	const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "preset-repo-"));
	fs.writeFileSync(path.join(repoRoot, "scene.json"), JSON.stringify({ schemaVersion: 1, name: "sales", description: "sales", skills: ["./skills"] }));
	fs.mkdirSync(path.join(repoRoot, "skills", "demo"), { recursive: true });
	fs.writeFileSync(path.join(repoRoot, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n");

	const tried = [];
	const cloneImpl = (url, ref, dst) => {
		tried.push(`${url}@${ref}`);
		fs.cpSync(repoRoot, dst, { recursive: true });
		return true;
	};
	const r = await core.addFromRepo("acme/sales", { scope: "project", cloneImpl });
	assert.equal(r.sceneName, "sales");
	assert.equal(r.scope, "project");
	assert.deepEqual(tried, ["https://github.com/acme/sales@main"]);

	const proj = JSON.parse(fs.readFileSync(core.paths.projectScenesFile, "utf8"));
	assert.ok(proj.scenes.sales);
	assert.ok(fs.existsSync(path.join(core.paths.projectScenesRoot, "sales", "skills", "demo", "SKILL.md")));
});

test("v0.19.1 add：main 失败回退 master，#ref 指定后不回退", async () => {
	const { core } = tmpBase();
	let calls = [];
	const cloneImpl = (_url, ref, dst) => {
		calls.push(ref);
		if (ref === "master") {
			fs.mkdirSync(dst, { recursive: true });
			fs.writeFileSync(path.join(dst, "scenes.json"), JSON.stringify({ scenes: { duo: { description: "duo" } } }));
			return true;
		}
		return false;
	};
	const r = await core.addFromRepo("acme/duo", { scope: "project", cloneImpl });
	assert.deepEqual(r.scenes, ["duo"]);
	assert.deepEqual(calls, ["main", "master"]);

	calls = [];
	const cloneDev = (_u, ref, dst) => {
		calls.push(ref);
		fs.mkdirSync(dst, { recursive: true });
		fs.writeFileSync(path.join(dst, "scenes.json"), JSON.stringify({ scenes: { duo: { description: "duo" } } }));
		return true;
	};
	await core.addFromRepo("acme/duo#dev", { scope: "project", cloneImpl: cloneDev });
	assert.deepEqual(calls, ["dev"], "#ref 指定后不回退 main");
});

test("v0.19.1 add：URL tree 形式解析 ref 与子路径", async () => {
	const { core } = tmpBase();
	let seen = null;
	const cloneImpl = (url, ref, dst) => {
		seen = { url, ref };
		fs.mkdirSync(path.join(dst, "scenes", "sub"), { recursive: true });
		fs.writeFileSync(
			path.join(dst, "scenes", "sub", "scene.json"),
			JSON.stringify({ schemaVersion: 1, name: "subbed" }),
		);
		return true;
	};
	const r = await core.addFromRepo("https://github.com/acme/mono/tree/main/scenes/sub", { scope: "project", cloneImpl });
	assert.equal(seen.ref, "main");
	assert.equal(r.sceneName, "subbed");
});

// ── v0.19.1 T3：实验性项目级安装 ──────────────────────────────────────
test("v0.19.1 project-install：remap 只动场景 npm 包，common 与本地/git 不动", () => {
	const { core } = tmpBase();
	const packages = ["npm:pi-lens", "npm:@scope/pkg", "git:github.com/u/r", "/abs/local"];
	const common = ["npm:pi-lens"];
	const { packages: out, specs } = core.remapProjectPackages(packages, common, core.paths.projectDir);
	assert.equal(out[0], "npm:pi-lens", "common 包不重映射");
	assert.equal(out[1], path.join(core.paths.projectDir, "node_modules", "@scope", "pkg"), "scoped npm → 项目 node_modules");
	assert.equal(out[2], "git:github.com/u/r", "git 不重映射");
	assert.equal(out[3], "/abs/local", "本地路径不重映射");
	assert.equal(specs.get(path.join(core.paths.projectDir, "node_modules", "@scope", "pkg")), "npm:@scope/pkg", "安装命令用原始 npm spec + --prefix");
	assert.equal(specs.size, 1, "common 不进安装映射");
});

test("v0.19.1 project-install：本地路径场景包不建全局锚点", () => {
	const { core } = tmpBase();
	core.saveScenes({ scenes: { s: { packages: [path.join(core.paths.projectDir, "node_modules", "pi-x")] } } });
	const target = core.computeTarget("s", core.loadScenes());
	core.applyToSettings(target, "s", undefined, "project");
	const u = core.loadUserState();
	assert.equal(u.anchors.filter((a) => String(typeof a === "string" ? a : a.source).includes("node_modules")).length, 0, "本地路径不建锚点");
	const p = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.ok(p.packages.some((x) => String(typeof x === "string" ? x : x.source).includes(path.join(core.paths.projectDir, "node_modules", "pi-x"))));
});

test("v0.19.1 project-install：budget 标记 [project] 与 doctor 报缺失", () => {
	const { core } = tmpBase();
	const local = path.join(core.paths.projectDir, "node_modules", "pi-x");
	fs.mkdirSync(local, { recursive: true });
	core.saveScenes({ scenes: { s: { packages: [local] } } });
	const b = core.estimateBudget(core.loadScenes(), "s");
	assert.equal(b.packages[0].project, true);
	assert.equal(b.packages[0].installed, true);

	fs.rmSync(local, { recursive: true, force: true });
	// doctor 只体检激活场景：直接置 active（不写 settings，包才会被判缺失）
	core.saveProjectState({ active: "s", managed: { packages: [], skills: [] }, version: 2 });
	const findings = core.diagnose(core.loadScenes());
	assert.ok(findings.some((f) => f.code === "project-package-missing"), JSON.stringify(findings));
});

// ── v0.19.4：语言命令 / 展示翻译 ─────────────────────────────────────
test("v0.19.3 displaySceneDescription：内置描述按语言渲染，自定义原样", async () => {
	const { displaySceneDescription, setLanguage, getLanguage } = await import("../extensions/scenes.ts");
	const prev = getLanguage();
	setLanguage("en");
	const zhRaw = "办公：文档解析与生成、内部沟通";
	const enRaw = "Office: document parsing & generation, internal comms";
	assert.equal(displaySceneDescription("office", zhRaw), enRaw, "zh 描述在 en 模式渲染为英文");
	setLanguage("zh");
	assert.equal(displaySceneDescription("office", zhRaw), zhRaw);
	assert.equal(displaySceneDescription("office", "我的自定义办公场景"), "我的自定义办公场景", "自定义文本不改写");
	assert.equal(displaySceneDescription("unknown-scene", "任何文本"), "任何文本");
	setLanguage(prev);
});

test("v0.19.4 lang：applyLangFromConfig 应用持久化选择（优先于 env）", async () => {
	const { applyLangFromConfig, setLanguage, getLanguage } = await import("../extensions/scenes.ts");
	const prev = getLanguage();
	// 模拟 env=en（进程加载态）但 scenes.json 持久化了 zh
	setLanguage("en");
	applyLangFromConfig({ lang: "zh" });
	assert.equal(getLanguage(), "zh", "持久化 lang 覆盖 env 默认");
	applyLangFromConfig({ lang: "en" });
	assert.equal(getLanguage(), "en");
	applyLangFromConfig({});
	assert.equal(getLanguage(), "en", "无 lang 字段保持当前");
	setLanguage(prev);
});

// ── v0.19.6：预算估算计入 git bundle 白名单技能 ──────────────────────
test("v0.19.6 globMatchPath：** 跨段、* 单段、字面量目录前缀", async () => {
	const { globMatchPath } = await import("../extensions/scenes.ts");
	assert.equal(globMatchPath("skills/engineering/**", "skills/engineering/tdd/SKILL.md"), true);
	assert.equal(globMatchPath("skills/engineering/**", "skills/productivity/grilling/SKILL.md"), false);
	assert.equal(globMatchPath("skills/docx", "skills/docx/SKILL.md"), true, "字面量=目录前缀");
	assert.equal(globMatchPath("skills/docx", "skills/docparser/SKILL.md"), false);
	assert.equal(globMatchPath("skills/principle-*/**", "skills/principle-tdd/x.md"), true);
	assert.equal(globMatchPath("skills/*", "skills/docx/SKILL.md"), false, "* 不跨段");
});

test("v0.19.6 estimateBudget：git bundle 白名单技能计入（此前漏算 → ~0）", () => {
	const { core } = tmpBase();
	// 预克隆 bundle：两个技能
	const bundle = path.join(core.paths.gitRoot, "github.com", "acme", "skills");
	fs.mkdirSync(path.join(bundle, "skills", "alpha"), { recursive: true });
	fs.writeFileSync(
		path.join(bundle, "skills", "alpha", "SKILL.md"),
		"---\nname: alpha\ndescription: Alpha skill with a reasonably long description for estimation.\n---\n",
	);
	fs.mkdirSync(path.join(bundle, "skills", "beta"), { recursive: true });
	fs.writeFileSync(
		path.join(bundle, "skills", "beta", "SKILL.md"),
		"---\nname: beta\ndescription: Beta skill description.\n---\n",
	);
	fs.mkdirSync(path.join(bundle, "skills", "ignored"), { recursive: true });
	fs.writeFileSync(path.join(bundle, "skills", "ignored", "SKILL.md"), "---\nname: ignored\n---\n");

	const cfg = {
		scenes: {
			s: {
				packages: [{ source: "git:github.com/acme/skills", skills: ["skills/alpha/**", "skills/beta"] }],
			},
		},
	};
	const b = core.estimateBudget(cfg, "s");
	const labels = b.skills.map((x) => x.label).sort();
	assert.deepEqual(labels, ["alpha", "beta"], JSON.stringify(b.skills));
	assert.ok(b.skillTokens > 0);
	assert.ok(b.totalTokens >= b.skillTokens);
});

test("v0.19.6 toolSourcePackage：symlink store 用 realpath 对齐", async () => {
	const { core } = tmpBase();
	const real = path.join(core.paths.npmDir, "node_modules", "pi-real");
	fs.mkdirSync(real, { recursive: true });
	fs.writeFileSync(path.join(real, "package.json"), "{}");
	fs.writeFileSync(path.join(real, "index.js"), "");
	// symlink store：symlinkDir/npm/node_modules → core.paths.npmDir/node_modules
	const symNpm = path.join(core.paths.baseDir, "symstore", "npm");
	fs.mkdirSync(path.dirname(path.join(symNpm, "node_modules")), { recursive: true });
	try {
		fs.symlinkSync(path.join(core.paths.npmDir, "node_modules"), path.join(symNpm, "node_modules"), "dir");
	} catch (e) {
		// Windows 无 Developer Mode / SeCreateSymbolicLinkPrivilege 时 EPERM
		if (e && e.code === "EPERM") return t.skip("symlink privilege unavailable");
		throw e;
	}
	// 直接探测：sourcePath 经 symlink store 的路径也能归因
	const symPath = path.join(symNpm, "node_modules", "pi-real", "index.js");
	assert.ok(fs.existsSync(symPath), "symlink 生效");
	assert.equal(core.toolSourcePackage(symPath), "pi-real", "realpath 归因");
});

// ── v0.19.7：CJK 估算 / 上下文占比 / 成本 ─────────────────────────────
test("v0.19.7 estimateTokens：CJK 按 1 token/字，拉丁 1/4，混合相加", () => {
	const { core } = tmpBase();
	const zh = "办公：文档解析与生成、内部沟通"; // 15 个码点
	assert.equal(core.estimateTokens(zh), 15, "中文不再被 4 除");
	const en = "Office: document parsing & generation, internal comms"; // 53 chars
	assert.equal(core.estimateTokens(en), Math.ceil(en.length / 4));
	const mixed = "abc中文";
	assert.equal(core.estimateTokens(mixed), Math.ceil(2 + 3 / 4));
	assert.equal(core.estimateTokens(""), 1, "空串至少 1");
});

test("v0.19.7 budgetContext：占比与每轮成本，字段缺失为 null", () => {
	const { core } = tmpBase();
	const budget = { totalTokens: 929 };
	const withModel = core.budgetContext(budget, { contextWindow: 200000, inputCostPerMillion: 3 });
	assert.ok(Math.abs((withModel.contextPercent ?? 0) - 0.4645) < 0.001, JSON.stringify(withModel));
	assert.ok(Math.abs((withModel.costPerTurn ?? 0) - 0.002787) < 1e-6, JSON.stringify(withModel));
	const noModel = core.budgetContext(budget, undefined);
	assert.equal(noModel.contextPercent, null);
	assert.equal(noModel.costPerTurn, null);
	const partial = core.budgetContext(budget, { contextWindow: 128000 });
	assert.ok(partial.contextPercent !== null);
	assert.equal(partial.costPerTurn, null);
});

test("v0.19.7 statusPayload / measurePayload：可序列化且字段齐全", () => {
	const { core } = tmpBase();
	core.saveScenes({
		common: { packages: [] },
		scenes: { office: { description: "o", packages: [], skills: [] }, writing: { description: "w", packages: [], skills: [] } },
	});
	const status = core.statusPayload(core.loadScenes(), "office", { model: { contextWindow: 100000, inputCostPerMillion: 1 } });
	assert.equal(status.effectiveScene, "office");
	assert.ok(Array.isArray(status.availableScenes));
	assert.equal(typeof status.budget.totalTokens, "number");
	assert.ok(status.budget.contextPercent !== null);
	JSON.stringify(status); // 可序列化

	const m = core.measurePayload("office", "writing", core.loadScenes());
	assert.equal(m.current.scene, "office");
	assert.equal(m.target.scene, "writing");
	assert.equal(typeof m.delta.tokens, "number");
	JSON.stringify(m);
});
