import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { makeCore } from "../extensions/scenes.ts";

function tmpBase() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-kw-test-"));
	return { dir, core: makeCore(dir, path.join(dir, "proj")) };
}

test("阶段一：scaffold 生成 productivity 场景与知识工作流 assets 同步", () => {
	const { dir, core } = tmpBase();
	const created = core.scaffold();
	assert.ok(created.length > 0);

	const cfg = core.loadScenes();
	// 包含 productivity 预设场景
	assert.ok(cfg.scenes.productivity, "应生成 productivity 预设");
	assert.ok(cfg.scenes.productivity.skills.some((s) => s.includes("productivity/skills")));
	assert.ok(cfg.scenes.productivity.prompts.some((p) => p.includes("productivity/prompts")));

	// 预置目录骨架
	for (const s of ["pm", "data", "productivity"]) {
		assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, s, "skills")));
		assert.ok(fs.existsSync(path.join(core.paths.scenesRoot, s, "prompts")));
	}
});

test("阶段二：importClaudePlugin 解析 plugin.json + skills + commands + .mcp.json", () => {
	const { dir, core } = tmpBase();
	// 创建一个模拟的 Claude Plugin
	const pluginDir = path.join(dir, "mock-sales-plugin");
	fs.mkdirSync(path.join(pluginDir, ".claude-plugin"), { recursive: true });
	fs.mkdirSync(path.join(pluginDir, "skills", "call-prep"), { recursive: true });
	fs.mkdirSync(path.join(pluginDir, "commands"), { recursive: true });

	fs.writeFileSync(
		path.join(pluginDir, ".claude-plugin", "plugin.json"),
		JSON.stringify({
			name: "sales",
			description: "销售工作流：客户调研、通话准备与线索分级",
			author: { name: "Anthropic" },
		}),
	);

	fs.writeFileSync(
		path.join(pluginDir, ".mcp.json"),
		JSON.stringify({
			mcpServers: {
				hubspot: { command: "npx", args: ["-y", "@hubspot/mcp-server"] },
			},
		}),
	);

	fs.writeFileSync(
		path.join(pluginDir, "skills", "call-prep", "SKILL.md"),
		`---\nname: call-prep\ndescription: 销售通话准备\n---\n# Call Prep\n准备客户背景。`,
	);

	fs.writeFileSync(
		path.join(pluginDir, "commands", "prep.md"),
		`请为即将进行的销售通话进行背景调研。`,
	);

	// 执行导入
	const report = core.importClaudePlugin(pluginDir, { sceneName: "sales" });
	assert.equal(report.sceneName, "sales");
	assert.equal(report.skillsCount, 1);
	assert.deepEqual(report.skills, ["call-prep"]);
	assert.equal(report.promptsCount, 1);
	assert.deepEqual(report.prompts, ["prep"]);
	assert.equal(report.mcpServersCount, 1);
	assert.deepEqual(report.mcpServers, ["hubspot"]);

	// 检查 scenes.json 注册
	const cfg = core.loadScenes();
	assert.ok(cfg.scenes.sales);
	assert.equal(cfg.scenes.sales.description, "销售工作流：客户调研、通话准备与线索分级");
	assert.deepEqual(cfg.scenes.sales.mcpServers, {
		hubspot: { command: "npx", args: ["-y", "@hubspot/mcp-server"] },
	});

	// 检查落盘文件
	const targetSkill = path.join(core.paths.scenesRoot, "sales", "skills", "call-prep", "SKILL.md");
	assert.ok(fs.existsSync(targetSkill));
	const targetPrompt = path.join(core.paths.scenesRoot, "sales", "prompts", "prep.md");
	assert.ok(fs.existsSync(targetPrompt));
});

test("阶段三：场景级 MCP 隔离调度 —— 动态注入、精确摘除、borrowed 用户手配保留", () => {
	const { dir, core } = tmpBase();
	// 初始 settings 配置，用户手动配了 slack mcp server
	const initialProjSettings = {
		packages: [],
		skills: [],
		mcpServers: {
			slack: { command: "slack-mcp" },
		},
	};
	fs.mkdirSync(core.paths.projectDir, { recursive: true });
	fs.writeFileSync(core.paths.projectSettingsFile, JSON.stringify(initialProjSettings, null, 2));

	const cfg = {
		common: {
			packages: ["npm:pi-scenes"],
			skills: [],
		},
		scenes: {
			finance: {
				description: "财务场景",
				packages: [],
				skills: [],
				mcpServers: {
					snowflake: { command: "snowflake-mcp" },
					slack: { command: "overridden-attempt" }, // 用户已手配同名，应走 borrowed 保护
				},
			},
			coding: {
				description: "编码场景（无 MCP）",
				packages: [],
				skills: [],
			},
		},
	};
	core.saveScenes(cfg);

	// 1. 切换到 finance（项目模式）
	const targetFinance = core.computeTarget("finance", cfg);
	assert.deepEqual(Object.keys(targetFinance.mcpServers), ["snowflake", "slack"]);

	const res1 = core.applyToSettings(targetFinance, "finance", undefined, "project");
	assert.deepEqual(res1.addedMcpServers, ["snowflake"]);
	assert.deepEqual(res1.borrowedMcpServers, ["slack"]);

	// 检查 settings.json
	const s1 = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.deepEqual(s1.mcpServers.slack, { command: "slack-mcp" }, "用户原本手配的 slack 未被篡改");
	assert.deepEqual(s1.mcpServers.snowflake, { command: "snowflake-mcp" }, "注入了场景专有的 snowflake");

	// 检查 project state 账本
	const st1 = core.loadProjectState();
	assert.equal(st1.active, "finance");
	assert.deepEqual(st1.managed.mcpServers, ["snowflake"], "账本只记录本扩展注入的 snowflake，不含 borrowed 的 slack");

	// 2. 切到 coding 场景（无 mcpServers）
	const targetCoding = core.computeTarget("coding", cfg);
	const res2 = core.applyToSettings(targetCoding, "coding", undefined, "project");
	assert.deepEqual(res2.removedMcpServers, ["snowflake"]);

	const s2 = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.equal(s2.mcpServers.snowflake, undefined, "snowflake 已被精确摘除");
	assert.deepEqual(s2.mcpServers.slack, { command: "slack-mcp" }, "用户原本手配的 slack 依然保留");

	// 检查 project state 账本
	const st2 = core.loadProjectState();
	assert.equal(st2.active, "coding");
	assert.deepEqual(st2.managed.mcpServers, []);

	// 3. 切到 off（关闭场景）
	const targetOff = core.computeTarget(null, cfg);
	core.applyToSettings(targetOff, null, undefined, "project");

	const s3 = JSON.parse(fs.readFileSync(core.paths.projectSettingsFile, "utf8"));
	assert.equal(s3.mcpServers.snowflake, undefined);
	assert.deepEqual(s3.mcpServers.slack, { command: "slack-mcp" }, "off 后用户手配的 slack 依然不受影响");
});
