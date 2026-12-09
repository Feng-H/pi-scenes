/**
 * v0.20.2 交互式搜索面板：两栏列表 + 预览。
 *
 * 纯渲染状态机，install 通过 deps 注入，测试无需网络。Esc 关闭；
 * Enter 两次确认安装（避免在自定义组件内嵌套 ui.confirm 对话框）。
 */
import type { SearchPayload, SearchRow } from "./types.ts";
import { t } from "./i18n.ts";

/** v0.20.2 搜索过滤：name + description + keywords，大小写不敏感 */
export function filterSearchRows(rows: SearchRow[], filter: string): SearchRow[] {
	const q = filter.trim().toLowerCase();
	if (!q) return rows;
	return rows.filter((r) => `${r.name} ${r.description ?? ""} ${(r.keywords ?? []).join(" ")}`.toLowerCase().includes(q));
}

/** v0.20.2 交互式搜索面板：两栏列表 + 预览；Esc 关闭，Enter 两次安装 */
export async function showSearchTui(
	ctx: any,
	payload: SearchPayload,
	deps: { install: (spec: string, row: SearchRow) => Promise<{ secretPaths?: string[] } | void> },
): Promise<boolean> {
	let truncateToWidth: (s: string, w: number) => string = (s, w) => (s.length <= w ? s : s.slice(0, Math.max(0, w)));
	let visibleWidth: (s: string) => number = (s) => s.replace(/\x1b\[[0-9;]*m/g, "").length;
	try {
		const mod: any = await import("@earendil-works/pi-tui");
		if (typeof mod.truncateToWidth === "function") truncateToWidth = mod.truncateToWidth;
		if (typeof mod.visibleWidth === "function") visibleWidth = mod.visibleWidth;
	} catch { /* 无 TUI 包：退回近似实现 */ }
	try {
		await ctx.ui.custom((tui: any, theme: any, keybindings: any, done: (v?: unknown) => void) => {
			const viewport = 10;
			let filter = "";
			let selected = 0;
			let offset = 0;
			let pending: string | null = null;
			let status = "";
			let busy = false;
			let cached: string[] | undefined;
			let cachedWidth: number | undefined;
			let list = filterSearchRows(payload.rows, filter);
			const invalidate = () => {
				cached = undefined;
				cachedWidth = undefined;
			};
			const refresh = () => {
				list = filterSearchRows(payload.rows, filter);
				selected = 0;
				offset = 0;
				pending = null;
				invalidate();
			};
			const install = async (row: SearchRow) => {
				const spec = row.spec;
				busy = true;
				status = t(`installing ${row.name}…`, `正在安装 ${row.name}…`);
				invalidate();
				tui.requestRender();
				try {
					const report = await deps.install(spec, row);
					row.installed = true;
					const secrets = report?.secretPaths ?? [];
					status = secrets.length
						? t(`✅ installed ${row.name} ⚠️ plaintext secrets: ${secrets.join(", ")}`, `✅ 已安装 ${row.name} ⚠️ 明文密钥：${secrets.join(", ")}`)
						: t(`✅ installed ${row.name}`, `✅ 已安装 ${row.name}`);
				} catch (err: any) {
					status = `⚠️ ${err?.message ?? String(err)}`;
				} finally {
					busy = false;
					pending = null;
					invalidate();
					tui.requestRender();
				}
			};
			const previewLines = (row: SearchRow, rightW: number): string[] => {
				const lines = [
					theme.fg("accent", row.name),
					truncateToWidth(row.description ?? "", rightW),
					theme.fg("dim", truncateToWidth(row.spec, rightW)),
					theme.fg("dim", truncateToWidth(t(`registry: ${row.registry}`, `注册表：${row.registry}`), rightW)),
				];
				if (row.keywords?.length) lines.push(theme.fg("dim", truncateToWidth(t(`keywords: ${row.keywords.join(", ")}`, `关键词：${row.keywords.join(", ")}`), rightW)));
				if (row.builtin) lines.push(theme.fg("success", truncateToWidth(t(`built-in → /scene ${row.name}`, `内置 → /scene ${row.name}`), rightW)));
				if (row.installed) lines.push(theme.fg("success", t("✓ installed", "✓ 已安装")));
				return lines;
			};
			return {
				render(width: number): string[] {
					if (cached && cachedWidth === width) return cached;
					cachedWidth = width;
					const maxOffset = Math.max(0, list.length - viewport);
					if (list.length) selected = Math.min(selected, list.length - 1);
					if (selected < offset) offset = selected;
					else if (selected >= offset + viewport) offset = selected - viewport + 1;
					offset = Math.max(0, Math.min(offset, maxOffset));
					const twoPane = width >= 72;
					const leftW = twoPane ? Math.min(34, Math.max(20, Math.floor(width * 0.4))) : width;
					const rightW = Math.max(10, width - leftW - 3);
					const previewW = twoPane ? rightW : width;
					const out: string[] = [];
					const q = payload.query ? t(`query: ${payload.query} · `, `查询：${payload.query} · `) : "";
					const hint = filter ? t(`filter: ${filter}`, `过滤：${filter}`) : t("type to filter", "输入以过滤");
					out.push(truncateToWidth(`${theme.fg("accent", "pi-scenes search")}${theme.fg("dim", `  ${q}${hint} · ${list.length} ${t("result(s)", "条结果")}`)}`, width));
					const visible = list.slice(offset, offset + viewport);
					const row = list[selected];
					const preview = row ? previewLines(row, previewW) : [theme.fg("dim", t("no match", "没有匹配"))];
					const height = twoPane ? Math.max(visible.length, preview.length) : visible.length;
					for (let i = 0; i < height; i++) {
						const r = visible[i];
						if (!r) {
							if (twoPane) out.push(" ".repeat(leftW) + " │ " + (preview[i] ?? ""));
							continue;
						}
						const mark = offset + i === selected ? "› " : "  ";
						const label = truncateToWidth(`${mark}${r.name}${r.installed ? " ✓" : ""}`, leftW);
						const pad = " ".repeat(Math.max(0, leftW - visibleWidth(label)));
						if (twoPane) out.push(truncateToWidth(label + pad + " │ " + (preview[i] ?? ""), width));
						else out.push(label);
					}
					if (!twoPane && preview.length) {
						out.push("");
						out.push(...preview.map((l) => truncateToWidth(l, width)));
					}
					out.push(theme.fg("dim", truncateToWidth(status || t("↑/↓ move · Enter install · Esc close", "↑/↓ 移动 · Enter 安装 · Esc 关闭"), width)));
					for (const e of payload.errors.slice(0, 2)) out.push(theme.fg("warning", truncateToWidth(`⚠️ ${e}`, width)));
					if (payload.errors.length > 2) out.push(theme.fg("warning", truncateToWidth(t(`… +${payload.errors.length - 2} more error(s)`, `… 另有 ${payload.errors.length - 2} 条错误`), width)));
					cached = out.map((l) => truncateToWidth(l, width));
					return cached;
				},
				handleInput(data: string): void {
					if (busy) return;
					if (keybindings.matches(data, "tui.select.up")) {
						if (list.length) selected = (selected - 1 + list.length) % list.length;
					} else if (keybindings.matches(data, "tui.select.down")) {
						if (list.length) selected = (selected + 1) % list.length;
					} else if (keybindings.matches(data, "tui.select.confirm")) {
						const row = list[selected];
						if (!row) return;
						if (row.builtin) {
							status = t(`built-in → /scene ${row.name}`, `内置 → /scene ${row.name}`);
							invalidate();
							tui.requestRender();
							return;
						}
						const key = `${row.registry}:${row.name}`;
						if (pending !== key) {
							pending = key;
							status = t(`Enter again to install ${row.name} · Esc cancels`, `再按 Enter 安装 ${row.name} · Esc 取消`);
						} else {
							void install(row);
							return;
						}
					} else if (keybindings.matches(data, "tui.select.cancel")) {
						if (pending) {
							pending = null;
							status = "";
						} else {
							done(undefined);
							return;
						}
					} else if (data === "\x7f" || data === "\b") {
						filter = filter.slice(0, -1);
						refresh();
					} else if (data === "\x15") {
						filter = "";
						refresh();
					} else if (data.length === 1 && data >= " ") {
						filter += data;
						refresh();
					} else {
						return;
					}
					if (keybindings.matches(data, "tui.select.up") || keybindings.matches(data, "tui.select.down")) {
						pending = null;
						status = "";
					}
					invalidate();
					tui.requestRender();
				},
				invalidate,
			};
		});
		return true;
	} catch {
		return false;
	}
}
