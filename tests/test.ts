import assert from "node:assert";
import { transformObsidianMarkdown, makeBrief } from "../src/transform";
import { precheck, hasErrors } from "../src/precheck";

let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`✗ ${name}`);
    console.error(error);
  }
}

test("双链转纯文本", () => {
  const out = transformObsidianMarkdown("看 [[笔记]] 和 [[另一篇|别名]]").text;
  assert.strictEqual(out, "看 笔记 和 别名");
});

test("嵌入图片转 Markdown 图片", () => {
  const out = transformObsidianMarkdown("![[assets/a.png]]").text;
  assert.strictEqual(out, "![a.png](assets/a.png)");
});

test("callout 转引用块", () => {
  const out = transformObsidianMarkdown("> [!note] 小标题\n> 正文").text;
  assert.strictEqual(out, "> **小标题**\n> 正文");
});

test("无标题 callout 用中文类型名", () => {
  const out = transformObsidianMarkdown("> [!warning]\n> 小心").text;
  assert.strictEqual(out, "> **注意**\n> 小心");
});

test("高亮转加粗", () => {
  assert.strictEqual(transformObsidianMarkdown("==重点==").text, "**重点**");
});

test("注释被剥离并计数", () => {
  const result = transformObsidianMarkdown("前 %%内部%% 后 <!-- TODO -->");
  assert.strictEqual(result.text, "前  后");
  assert.strictEqual(result.removedComments, 2);
});

test("代码块内不改写", () => {
  const input = "```md\n[[不该被转换]]\n```";
  assert.strictEqual(transformObsidianMarkdown(input).text, input);
});

test("摘要不超过上限", () => {
  const brief = makeBrief("这是一个句子。".repeat(40), 50, 100);
  assert.ok(brief.length <= 100, `brief ${brief.length}`);
  assert.ok(brief.length >= 50, `brief ${brief.length}`);
});

test("摘要过短是错误", () => {
  const issues = precheck({
    title: "标题",
    brief: "太短",
    category: "前端",
    tags: ["Obsidian"],
    body: "正文".repeat(100),
    imageCount: 0,
    uploadImages: true,
    briefMin: 50,
    briefMax: 100,
  });
  assert.ok(hasErrors(issues));
  assert.ok(issues.some((i) => i.field === "brief" && i.level === "error"));
});

test("标签超过 2 个是错误", () => {
  const issues = precheck({
    title: "标题",
    brief: "一".repeat(60),
    category: "前端",
    tags: ["a", "b", "c"],
    body: "正文".repeat(100),
    imageCount: 0,
    uploadImages: true,
    briefMin: 50,
    briefMax: 100,
  });
  assert.ok(issues.some((i) => i.field === "tags" && i.level === "error"));
});

test("有本地图片但关闭上传是错误", () => {
  const issues = precheck({
    title: "标题",
    brief: "一".repeat(60),
    category: "前端",
    tags: ["Obsidian"],
    body: "正文".repeat(100),
    imageCount: 2,
    uploadImages: false,
    briefMin: 50,
    briefMax: 100,
  });
  assert.ok(issues.some((i) => i.field === "images" && i.level === "error"));
});

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 个失败`);
if (failed > 0) process.exitCode = 1;
