---
description: 处理书稿备注——读课程书里的提问/批注/作答，逐条解释、烧录、批改
argument-hint: "[书目录名，缺省=全部]"
---
处理课程书的备注闭环（目标书：$@ 为空则扫描 book/*/annotations.json 全部书）。

**先读 course-book 技能的「处理书稿备注」流程一节，严格照办。** 核心规则摘要：

1. **找书**：读 `book/<name>/annotations.json`，列出 open 标注（无则明确告知"备注箱是空的"并停）。
2. **逐条处理，优先级 bug > question > answer > suggest > discuss**。每条：
   - **先在会话里解释**（教学时刻：讲透概念、可举例，确认学生懂了——无论 disposition 如何不能跳过）
   - **备注文本含明确指令**（重写：/改为：/删掉）→ 照指令执行，优先于 disposition
   - disposition=sidebar → 锚点附近烧录 `<aside class="callout qa">`；rewrite → 改写对应段落；chat → 只解释不改书
   - type=answer → 批改练习作答，把学生答案+批注烧进该练习 `<details class="answer">`
   - 标记 resolved + resolution.summary
3. **烧录后自检**：dist/book.html 去标签纯文本中，锚点文本与对应问答距离 <600 字符（脚本比对）。
4. **重建**：`python3 book/<name>/build.py`；若书桌在跑会自动热刷新。
5. **报告**：处理表格（备注→处理→去向）+ open 剩余数。

禁止：跳过会话解释直接改书；整章重生成；未自检就宣布完成。
