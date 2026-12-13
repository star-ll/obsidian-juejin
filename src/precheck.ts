import { PrecheckIssue } from "./types";
import { plainText } from "./transform";

export interface PrecheckInput {
  title: string;
  brief: string;
  category: string;
  tags: string[];
  body: string;
  imageCount: number;
  uploadImages: boolean;
  draftId?: string;
  knownTags?: Set<string>;
  briefMin: number;
  briefMax: number;
}

const PROMO_RULES: Array<{ re: RegExp; message: string }> = [
  {
    re: /(招聘|内推|高薪|薪资|月薪|年薪|待遇|offer|包吃住)/i,
    message: "正文出现招聘/薪资类词，掘金机审容易判「推广类」驳回；不是招聘文就改掉。",
  },
  {
    re: /(微信|公众号|二维码|扫码|加群|私信我|评论区见)/,
    message: "出现导流词（微信/公众号/二维码/加群），容易被限流或驳回。",
  },
  {
    re: /(点击链接|限时|免费领|福利|抽奖|优惠码)/,
    message: "出现营销词，掘金对营销内容审核较严。",
  },
];

export function precheck(input: PrecheckInput): PrecheckIssue[] {
  const issues: PrecheckIssue[] = [];
  const add = (level: PrecheckIssue["level"], field: string, message: string) =>
    issues.push({ level, field, message });

  // 标题
  if (!input.title.trim()) add("error", "title", "标题为空：掘金草稿必须有标题。");
  else if (input.title.length > 50) add("warn", "title", `标题 ${input.title.length} 字，偏长，建议 ≤ 50 字。`);
  else if (/\n/.test(input.title)) add("error", "title", "标题里不能有换行。");

  // 摘要（掘金硬限制 50–100 字）
  if (!input.brief.trim()) add("error", "brief", "摘要为空：掘金要求 50–100 字。");
  else if (input.brief.length < input.briefMin)
    add("error", "brief", `摘要 ${input.brief.length} 字，不足 ${input.briefMin} 字，掘金会拒。`);
  else if (input.brief.length > input.briefMax)
    add("warn", "brief", `摘要 ${input.brief.length} 字，超过 ${input.briefMax} 字会被截断。`);

  // 分类
  if (!input.category.trim()) add("error", "category", "分类没填：掘金草稿必须有分类。");

  // 标签
  if (input.tags.length === 0) add("warn", "tags", "没填标签：建议 1–2 个，影响曝光。");
  if (input.tags.length > 2) add("error", "tags", `标签 ${input.tags.length} 个，掘金每篇最多 2 个（err 4031）。`);
  if (input.knownTags && input.tags.length) {
    const unknown = input.tags.filter((t) => !input.knownTags!.has(t.toLowerCase()));
    if (unknown.length) {
      add("warn", "tags", `掘金没有这些标签：${unknown.join("、")}（同步时会失败，请换成掘金已有标签）。`);
    }
  }

  // 正文
  const plain = plainText(input.body);
  if (plain.length < 100) add("warn", "body", `正文纯文本只有 ${plain.length} 字，太短容易被判低质。`);

  // 图片
  if (input.imageCount > 0 && !input.uploadImages) {
    add("error", "images", `有 ${input.imageCount} 张本地图片，但「自动上传图片」是关的，草稿里会变成死链。`);
  } else if (input.imageCount > 0) {
    add("info", "images", `${input.imageCount} 张本地图片将在同步时上传到掘金图床。`);
  }

  // 内容风控提示
  for (const rule of PROMO_RULES) {
    const hit = rule.re.exec(input.body);
    if (hit) add("warn", "body", `${rule.message}（命中：${hit[0]}）`);
  }

  const externalLinks = [...input.body.matchAll(/https?:\/\/([^\s)]+)/g)]
    .map((m) => m[1])
    .filter((host) => !/(^|\.)juejin\.cn/i.test(host) && !/(^|\.)byteimg\.com/i.test(host));
  if (externalLinks.length) {
    add("info", "body", `正文有 ${externalLinks.length} 个站外链接，掘金对站外链接较敏感，酌情保留。`);
  }

  // 已有草稿
  if (input.draftId) add("info", "draft", `这篇已经同步过草稿（${input.draftId}），本次会原地更新，不会新建。`);

  return issues;
}

export function hasErrors(issues: PrecheckIssue[]): boolean {
  return issues.some((i) => i.level === "error");
}
