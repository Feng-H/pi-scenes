import type { PackageEntry, Proposal, ScenesFile, UsageFile } from "./types.ts";
import { canonical, expandHome, sameEntry, specOf } from "./util.ts";

/**
 * 进化提案（纯函数）：
 * - 吸收：unmanaged 条目出现 ≥ absorbThreshold 次 → 提议加入观察到的场景
 * - 淘汰：场景层包 absentStreak ≥ patience 且有工具信号（toolCalls>0 或归因表有工具）→ 提议移出
 * - 保护：common 层永不淘汰；无任何工具信号的包（command-only，如 pi-anywhere）永不淘汰
 * - skill：反思 useful==0 且 unused ≥ skillUnusedThreshold → 提议移出
 */
export function computeProposals(
	cfg: ScenesFile,
	usage: UsageFile,
	opts: { patience?: number; absorbThreshold?: number; skillUnusedThreshold?: number; hasTools?: Set<string> } = {},
): Proposal[] {
	const patience = opts.patience ?? cfg.evolve?.patience ?? 20;
	const absorbThreshold = opts.absorbThreshold ?? cfg.evolve?.absorbThreshold ?? 2;
	const skillUnused = opts.skillUnusedThreshold ?? cfg.evolve?.skillUnusedThreshold ?? 5;
	const proposals: Proposal[] = [];

	for (const [key, u] of Object.entries(usage.unmanagedSeen ?? {})) {
		if (u.count < absorbThreshold) continue;
		const scene = u.scenes[u.scenes.length - 1];
		if (!scene || !cfg.scenes?.[scene]) continue;
		let entry: PackageEntry;
		try {
			entry = JSON.parse(key) as PackageEntry;
		} catch {
			continue;
		}
		proposals.push({ kind: "absorb", scene, entry, reason: `${u.count} 个会话在场但不在任何场景定义` });
	}

	for (const [scene, def] of Object.entries(cfg.scenes ?? {})) {
		for (const e of def.packages ?? []) {
			const key = canonical(e);
			const r = usage.perResource?.[key];
			const signalCapable = (r?.toolCalls ?? 0) > 0 || opts.hasTools?.has(key);
			if (!r || !signalCapable) continue;
			if ((r.absentStreak ?? 0) >= patience) {
				proposals.push({ kind: "retire", scene, key, label: specOf(e), reason: `连续 ${r.absentStreak} 个会话零调用（累计 ${r.toolCalls ?? 0} 次）` });
			}
		}
		for (const p of def.skills ?? []) {
			const rl = usage.perResource?.[expandHome(p)]?.reflections;
			if (!rl || rl.useful > 0 || rl.unused < skillUnused) continue;
			proposals.push({ kind: "retire", scene, key: expandHome(p), label: p, skillPath: p, reason: `反思 ${rl.unused} 次均未用到` });
		}
	}
	return proposals;
}

/** 应用提案（纯函数）：返回新 cfg，不改原对象 */
export function applyProposals(cfg: ScenesFile, proposals: Proposal[]): ScenesFile {
	const next: ScenesFile = structuredClone(cfg);
	next.scenes ??= {};
	for (const p of proposals) {
		const def = (next.scenes[p.scene] ??= {});
		if (p.kind === "absorb") {
			def.packages ??= [];
			if (!def.packages.some((x) => sameEntry(x, p.entry))) def.packages.push(p.entry);
		} else if (p.skillPath) {
			def.skills = (def.skills ?? []).filter((s) => s !== p.skillPath);
		} else {
			def.packages = (def.packages ?? []).filter((e) => canonical(e) !== p.key);
		}
	}
	return next;
}
