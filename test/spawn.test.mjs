/**
 * v0.20.1 平台广度：spawn 解析与真实执行。
 *
 * Windows 上 `pi` / `npm` 是 `.cmd` shim，Node 的 spawnSync 走 CreateProcess，
 * 不做 PATHEXT 解析 → ENOENT。resolveSpawn 把这类命令交给 cmd.exe /d /s /c。
 * 解析是纯函数，可在 macOS 上直接断言 win32 行为。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { resolveSpawn, spawnSafe } from "../extensions/scenes.ts";

test("resolveSpawn: POSIX 原样返回（无 shell 包装）", () => {
	const args = ["install", "--prefix", "/tmp/pi scenes/.pi", "npm:foo"];
	const r = resolveSpawn("npm", args, "linux");
	assert.deepEqual(r, { file: "npm", args });
	assert.equal(resolveSpawn("pi", ["install", "npm:foo"], "darwin").file, "pi");
});

test("resolveSpawn: win32 的 npm 走 cmd.exe /d /s /c", () => {
	const r = resolveSpawn("npm", ["install", "--prefix", "C:\\Users\\John Doe\\.pi", "npm:foo"], "win32", "cmd.exe");
	assert.equal(r.file, "cmd.exe");
	assert.deepEqual(r.args.slice(0, 3), ["/d", "/s", "/c"]);
	assert.equal(r.windowsVerbatimArguments, true);
	const line = r.args[3];
	assert.ok(line.startsWith('"') && line.endsWith('"'), "整条命令需要被一对引号包住");
	assert.ok(line.includes('"C:\\Users\\John Doe\\.pi"'), `带空格的路径必须加引号：${line}`);
	assert.ok(line.includes("npm install --prefix"), line);
});

test("resolveSpawn: win32 的 pi shim 与 cmd 元字符加引号", () => {
	const r = resolveSpawn("pi", ["install", "npm:a&b"], "win32", "cmd.exe");
	assert.equal(r.file, "cmd.exe");
	assert.ok(r.args[3].includes('"npm:a&b"'), r.args[3]);
	// 大小写不敏感（Windows 文件系统）
	assert.equal(resolveSpawn("PI", ["install", "x"], "win32", "cmd.exe").file, "cmd.exe");
});

test("resolveSpawn: win32 的 .cmd/.bat 绝对路径同样走 cmd.exe", () => {
	const r = resolveSpawn("C:\\tools\\pi.cmd", ["install", "npm:foo"], "win32", "cmd.exe");
	assert.equal(r.file, "cmd.exe");
	assert.ok(r.args[3].includes("C:\\tools\\pi.cmd"), r.args[3]);
	assert.ok(
		resolveSpawn("C:\\Program Files\\pi.cmd", [], "win32", "cmd.exe").args[3].includes('"C:\\Program Files\\pi.cmd"'),
	);
	const bat = resolveSpawn("C:\\tools\\run.BAT", [], "win32", "cmd.exe");
	assert.equal(bat.file, "cmd.exe");
});

test("resolveSpawn: win32 的 git 保持直连（git.exe 可执行）", () => {
	const args = ["-C", "C:\\repo", "rev-parse", "HEAD"];
	const r = resolveSpawn("git", args, "win32", "cmd.exe");
	assert.deepEqual(r, { file: "git", args });
});

test("resolveSpawn: 空参数与纯空格参数", () => {
	const r = resolveSpawn("pi", ["install", "", "  "], "win32", "cmd.exe");
	assert.ok(r.args[3].includes('""'), r.args[3]);
	assert.ok(r.args[3].includes('"  "'), r.args[3]);
});

test("spawnSafe: 当前平台真实执行（不经过 shell）", () => {
	const r = spawnSafe(process.execPath, ["-e", "process.stdout.write('ok')"], { encoding: "utf8" });
	assert.equal(r.status, 0);
	assert.equal(r.stdout, "ok");
});
