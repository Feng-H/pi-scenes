// @ts-nocheck — pi 以 type-stripping 运行；本文件由 extensions/scenes.ts 拆分而来（v0.20.0）
import type { ScenesFile } from "./types.ts";

// ── i18n（v0.19）：英文优先，PI_SCENES_LANG=zh 切中文；v0.19.3 起为运行时状态，
// v0.19.4 起 /scene config lang 可切换并持久化到全局 scenes.json 的 "lang" 字段
// （优先级：scenes.json lang > PI_SCENES_LANG > en）
const ENV_LANG = (process.env.PI_SCENES_LANG ?? "").trim().toLowerCase();
let LANG_STATE: "en" | "zh" = ENV_LANG.startsWith("zh") ? "zh" : "en";
export function setLanguage(lang: "en" | "zh"): void {
	LANG_STATE = lang;
}
export function getLanguage(): "en" | "zh" {
	return LANG_STATE;
}
export function t(en: string, zh: string): string {
	return LANG_STATE === "zh" ? zh : en;
}

/** 内置预置场景描述双语对照：用户文件里的描述若与任一变体一致，
 *  展示时按当前语言渲染（用户自定义文本永不改写） */
const PRESET_DESCRIPTION_I18N: Record<string, { en: string; zh: string }> = {
	common: {
		en: "Common layer: infrastructure that is always loaded",
		zh: "通用层：任何场景都恒加载的基础设施",
	},
	"code-matt-pocock": {
		en: "Coding: live code feedback (pi-lens), subagent delegation + Matt Pocock's workflow (grill→spec→tickets→implement→review→pr)",
		zh: "写代码：实时代码反馈（pi-lens）、子代理委派 + Matt Pocock 工程流（grill→spec→tickets→implement→review→pr）",
	},
	"code-poteto": {
		en: "Coding: pstack rigor engineering (poteto-mode's 22 playbooks + 22 principles, by Lauren Tan)",
		zh: "写代码：pstack 严谨工程流（poteto-mode 22 playbook 路由 + 22 条 principle 原则，Lauren Tan 出品）",
	},
	office: {
		en: "Office: document parsing & generation, internal comms",
		zh: "办公：文档解析与生成、内部沟通",
	},
	pm: {
		en: "Product: competitive research, goal planning, requirement tracking",
		zh: "产品经理：竞品调研、目标规划与需求跟踪",
	},
	research: {
		en: "Research: multi-source search, parallel deep dives, academic literature",
		zh: "咨询调研：多源检索、并行多角度深挖、学术文献",
	},
	writing: {
		en: "Writing: research, fact-checking, style polish",
		zh: "写作：素材检索、事实核查、文体打磨",
	},
	data: {
		en: "Data: table extraction, MCP to databases/BI",
		zh: "数据分析：表格抽取、MCP 接数据库/BI",
	},
	learning: {
		en: "Learning: internalization, Feynman checks, flashcard review",
		zh: "学习：知识内化、费曼检验、闪卡复习",
	},
	productivity: {
		en: "Productivity: task management and important context capture (based on the Anthropic spec)",
		zh: "个人生产力：任务管理、日历与重要上下文沉淀（基于 Anthropic 规范）",
	},
};

/** 展示层：内置预置场景的描述按当前语言渲染；自定义描述原样返回 */
export function displaySceneDescription(name: string, raw: string): string {
	const variant = PRESET_DESCRIPTION_I18N[name];
	if (!variant) return raw;
	return raw === variant.en || raw === variant.zh ? t(variant.en, variant.zh) : raw;
}


/** v0.19.4 把 scenes.json 的 "lang" 持久化选择应用到运行时状态（scenes.json > env） */
export { applyLangFromConfig };
function applyLangFromConfig(cfg: ScenesFile): void {
	if (cfg?.lang === "zh" || cfg?.lang === "en") setLanguage(cfg.lang);
}
