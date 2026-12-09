// @ts-nocheck — pi 以 type-stripping 运行；本文件由 extensions/scenes.ts 拆分而来（v0.20.0）
import path from "node:path";
import type { PackageEntry, SceneDef, ScenesFile } from "./types.ts";
import { dedupeByIdentity, expandHome } from "./util.ts";

export function normalizeScenePaths(def: SceneDef, projectDir: string): SceneDef {
	const resolve = (p: string): string => {
		if (p.startsWith("npm:") || p.startsWith("git:")) return p;
		if (p === "~" || p.startsWith("~/") || path.isAbsolute(p)) return p;
		return path.join(projectDir, p);
	};
	return {
		...def,
		packages: def.packages ? mapPackagePaths(def.packages, resolve) : undefined,
		skills: def.skills ? def.skills.map(resolve) : undefined,
		prompts: def.prompts ? def.prompts.map(resolve) : undefined,
	};
}

/** 写回项目层时，项目 scenes 根下的绝对路径还原为 ./scenes/<name>/... */
export function denormalizeScenePaths(def: SceneDef, projectDir: string, projectScenesRoot: string): SceneDef {
	const rel = (p: string): string => {
		if (p.startsWith("npm:") || p.startsWith("git:")) return p;
		const abs = path.resolve(expandHome(p));
		if (abs === projectScenesRoot || abs.startsWith(projectScenesRoot + path.sep)) {
			return "./" + path.relative(projectDir, abs).split(path.sep).join("/");
		}
		return p;
	};
	return {
		...def,
		packages: def.packages ? mapPackagePaths(def.packages, rel) : undefined,
		skills: def.skills ? def.skills.map(rel) : undefined,
		prompts: def.prompts ? def.prompts.map(rel) : undefined,
	};
}

function mapPackagePaths(entries: PackageEntry[], fn: (p: string) => string): PackageEntry[] {
	return entries.map((e) => {
		if (typeof e === "string") return fn(e);
		if (e && typeof e === "object" && typeof (e as Record<string, unknown>).source === "string") {
			return { ...e, source: fn((e as Record<string, unknown>).source as string) };
		}
		return e;
	});
}

/**
 * v0.17 项目 overlay：global 为底，project 覆盖。
 * - common 加法合并（数组 union，按身份去重）
 * - 同名场景浅合并：project 标量覆盖；packages/skills/prompts 有则替换；
 *   mcpServers 按 key 合并；extends 以 project 为准
 * - evolve / suggest 按字段覆盖
 */
export function mergeScenes(global: ScenesFile, project: ScenesFile, projectDir: string): ScenesFile {
	const hasProject = Boolean(project) && Object.keys(project).some((k) => k !== "$schema");
	if (!hasProject) return global;

	const out: ScenesFile = { ...global };
	if (project.$schema) out.$schema = project.$schema;

	if (project.common) {
		const g = global.common ?? {};
		const p = normalizeScenePaths(project.common, projectDir);
		out.common = {
			...g,
			...p,
			packages: dedupeByIdentity([...(g.packages ?? []), ...(p.packages ?? [])]),
			skills: [...new Set([...(g.skills ?? []), ...(p.skills ?? [])])],
			prompts: [...new Set([...(g.prompts ?? []), ...(p.prompts ?? [])])],
			mcpServers: { ...(g.mcpServers ?? {}), ...(p.mcpServers ?? {}) },
		};
	}

	if (project.scenes) {
		const scenes: Record<string, SceneDef> = { ...(global.scenes ?? {}) };
		for (const [name, raw] of Object.entries(project.scenes)) {
			const pDef = normalizeScenePaths(raw, projectDir);
			const gDef = global.scenes?.[name];
			if (!gDef) {
				scenes[name] = pDef;
				continue;
			}
			scenes[name] = {
				...gDef,
				...pDef,
				packages: pDef.packages ?? gDef.packages,
				skills: pDef.skills ?? gDef.skills,
				prompts: pDef.prompts ?? gDef.prompts,
				mcpServers: { ...(gDef.mcpServers ?? {}), ...(pDef.mcpServers ?? {}) },
				extends: pDef.extends ?? gDef.extends,
			};
		}
		out.scenes = scenes;
	}

	if (project.evolve) out.evolve = { ...(global.evolve ?? {}), ...project.evolve };
	if (project.suggest) out.suggest = { ...(global.suggest ?? {}), ...project.suggest };
	return out;
}

/** 生效配置里的全部包（common ∪ 所有场景，按身份去重） */
