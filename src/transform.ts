const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;

const CALLOUT_LABELS: Record<string, string> = {
  note: "提示",
  info: "信息",
  tip: "技巧",
  hint: "提示",
  success: "结论",
  check: "结论",
  question: "问题",
  warning: "注意",
  caution: "注意",
  attention: "注意",
  failure: "失败",
  fail: "失败",
  danger: "警告",
  error: "错误",
  bug: "问题",
  example: "示例",
  quote: "引用",
  cite: "引用",
  todo: "待办",
  abstract: "摘要",
  summary: "摘要",
  important: "重点",
};

/** 只在代码块之外做替换，避免把示例代码里的语法改掉 */
function mapOutsideCode(md: string, fn: (s: string) => string): string {
  const parts = md.split(/(```[\s\S]*?```)/g);
  return parts.map((part, i) => (i % 2 === 1 ? part : fn(part))).join("");
}

export interface TransformResult {
  text: string;
  removedComments: number;
  convertedEmbeds: number;
}

export function transformObsidianMarkdown(input: string): TransformResult {
  let removedComments = 0;
  let convertedEmbeds = 0;

  const text = mapOutsideCode(input.replace(/\r\n?/g, "\n"), (s) => {
    let out = s;

    // Obsidian 注释 %%...%%
    out = out.replace(/%%[\s\S]*?%%/g, () => {
      removedComments += 1;
      return "";
    });

    // HTML 注释（内部 checklist 不该外发）
    out = out.replace(/<!--[\s\S]*?-->/g, () => {
      removedComments += 1;
      return "";
    });

    // ![[图片]] / ![[笔记]]
    out = out.replace(
      /!\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g,
      (_m, target: string, _heading: string, alias: string) => {
        const t = target.trim();
        convertedEmbeds += 1;
        if (IMAGE_EXT.test(t)) {
          const alt = (alias ?? "").trim() || t.split("/").pop() || t;
          return `![${alt}](${t})`;
        }
        return `> 嵌入笔记：${(alias ?? "").trim() || t}`;
      }
    );

    // [[笔记]] / [[笔记#标题|别名]]
    out = out.replace(
      /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g,
      (_m, target: string, heading: string, alias: string) => {
        const t = target.trim();
        if (alias) return alias.trim();
        return heading ? `${t} › ${heading.trim()}` : t;
      }
    );

    // callout → 加粗标题的引用块
    out = out.replace(/^>[ \t]*\[!([^\]]+)\][+-]?[ \t]*(.*)$/gm, (_m, rawType: string, title: string) => {
      const type = rawType.split("|")[0].trim().toLowerCase();
      const label = CALLOUT_LABELS[type] ?? type;
      const t = title.trim();
      return `> **${t || label}**`;
    });

    // 高亮 → 加粗
    out = out.replace(/==([^=\n]+)==/g, "**$1**");

    // 块引用 id
    out = out.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/gm, "");

    return out;
  });

  return {
    text: text.replace(/\n{3,}/g, "\n\n").trim(),
    removedComments,
    convertedEmbeds,
  };
}

/** 去掉 Markdown 语法，得到用于摘要/预检的纯文本 */
export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/[#>*_`~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function makeBrief(body: string, min: number, max: number): string {
  const text = plainText(body);
  if (!text) return "";
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
  return lastStop >= min ? cut.slice(0, lastStop + 1) : cut;
}

export function firstHeading(md: string): string | null {
  const match = /^#\s+(.+)$/m.exec(md);
  return match ? match[1].trim() : null;
}
