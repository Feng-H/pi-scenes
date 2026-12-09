import type { SceneDef } from "./types.ts";
import { t } from "./i18n.ts";

/** v0.15.1 预置场景常量：scaffold 模板与升级自动迁移共用（单一事实源）。
 *  code-poteto：Lauren Tan (poteto) pstack 严谨工程流，白名单按依赖成组裁剪。 */
export const PRESET_CODE_POTETO: SceneDef = {
	description: t(
		"Coding: pstack rigor engineering (poteto-mode's 22 playbooks + 22 principles, by Lauren Tan)",
		"写代码：pstack 严谨工程流（poteto-mode 22 playbook 路由 + 22 条 principle 原则，Lauren Tan 出品）",
	),
	icon: "🥔", // poteto = 土豆的梗（上游官方 icon 是 crown，取谐音更亲民）
	packages: [
		"npm:pi-lens", // LSP/linter/格式化实时代码反馈
		"npm:pi-subagents", // 子代理委派（swarm/arena/interrogate 的并行多代理落地）
		{
			source: "git:github.com/backnotprop/pstack", // Poteto (Lauren Tan) pstack（MIT；standalone 镜像与上游 cursor/plugins/pstack 同步，README 明确支持 pi）
			skills: [
				// 主入口 + 硬依赖：poteto-mode 的 22 playbook 引用全部 principle-*
				"skills/poteto-mode/**",
				"skills/principle-*/**",
				// 严谨编码核心（白名单按依赖成组；组合技能的依赖已齐：
				// architect→arena；blast-radius→arena/how/why/unslop；technical-writing→unslop）
				"skills/tdd/**",
				"skills/how/**",
				"skills/why/**",
				"skills/architect/**",
				"skills/arena/**",
				"skills/swarm/**",
				"skills/interrogate/**",
				"skills/blast-radius/**",
				"skills/unslop/**",
				"skills/no-comments/**",
				"skills/correct/**",
				"skills/reflect/**",
				"skills/statechart/**",
				"skills/typescript-best-practices/**",
				"skills/figure-it-out/**",
				"skills/show-me-your-work/**",
				"skills/technical-writing/**",
			],
			// 排除（按需自加）：ketchup-video、make-bot-ui、bro（非编码）、
			// setup-pstack（Cursor 模型选择器，pi 不适用）、automate-me、
			// create-verification-skill 系列（meta 类，用时再加）
		},
	],
	skills: ["~/.pi/agent/scenes/code-poteto/skills"],
	prompts: ["~/.pi/agent/scenes/code-poteto/prompts"],
};

/** v0.14 预置场景内置意图词表：strong 权重 2 / weak 权重 1；用户 scenes.json 可用 keywords 覆盖/叠加 */
export const PRESET_KEYWORDS: Record<string, { strong: string[]; weak: string[] }> = {
	"code-matt-pocock": {
		strong: ["重构", "refactor", "报错", "调试", "debug", "bug", "单元测试", "单测", "tdd", "类型错误", "编译错误", "报异常", "实现一个", "写个脚本"],
		weak: ["代码", "函数", "测试", "提交", "commit", "部署", "npm", "git", "脚本", "性能", "代码审查", "依赖"],
	},
	"code-poteto": {
		// 差异化词表：只用 pstack 特色工作流词，避免与 code-matt-pocock 重叠
		// （重叠词双方命中 → 平手不出手，意图提示保守正确；偏好可经 scenes.json keywords 覆盖）
		strong: ["playbook", "poteto", "pstack", "swarm", "hillclimb", "autopilot", "过夜跑", "多阶段计划", "正式验证", "statechart"],
		weak: ["严谨", "并行多代理", "验证链", "爆炸半径", "blast radius"],
	},
	office: {
		strong: ["ppt", "docx", "xlsx", "excel", "幻灯片", "会议纪要", "周报", "写邮件", "邮件草稿", "word文档", "pdf转"],
		weak: ["文档", "表格", "通知", "公告", "简历", "排版"],
	},
	pm: {
		strong: ["竞品分析", "prd", "需求文档", "用户故事", "roadmap", "排期", "目标拆解", "需求拆解"],
		weak: ["产品", "需求", "迭代", "里程碑", "优先级", "backlog"],
	},
	research: {
		strong: ["调研", "文献综述", "arxiv", "论文", "深度调研", "行业报告", "信源"],
		weak: ["检索", "搜集", "多角度", "对比分析", "调查"],
	},
	writing: {
		strong: ["润色", "写文章", "公众号", "推文", "文风", "去ai味", "改写"],
		weak: ["文章", "写作", "文案", "标题", "摘要", "草稿"],
	},
	data: {
		strong: ["数据分析", "数据清洗", "透视表", "可视化", "sql", "图表", "统计一下"],
		weak: ["数据", "csv", "数据库", "报表", "统计"],
	},
	learning: {
		strong: ["费曼", "闪卡", "苏格拉底", "eli5", "教我", "通俗易懂"],
		weak: ["学习", "理解", "概念", "复习", "入门", "讲解"],
	},
	productivity: {
		strong: ["待办", "任务清单", "任务管理"],
		weak: ["任务", "日程", "计划"],
	},
};

