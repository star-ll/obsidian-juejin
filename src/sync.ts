import { App, getFrontMatterInfo, parseYaml, TFile } from "obsidian";
import { DraftPayload, JuejinClient } from "./api";
import { hasErrors, precheck } from "./precheck";
import { firstHeading, makeBrief, transformObsidianMarkdown } from "./transform";
import { scanImages, uploadImages } from "./imagex";
import { Catalog, JuejinSettings, SyncDraft } from "./types";

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

export async function buildSyncDraft(
  app: App,
  file: TFile,
  settings: JuejinSettings,
  catalog: Catalog | null
): Promise<SyncDraft> {
  const raw = await app.vault.read(file);
  const info = getFrontMatterInfo(raw);
  let frontmatter: Record<string, unknown> = {};
  if (info.exists) {
    try {
      frontmatter = (parseYaml(info.frontmatter) ?? {}) as Record<string, unknown>;
    } catch {
      frontmatter = {};
    }
  }
  const bodyRaw = raw.slice(info.contentStart);
  const transformed = transformObsidianMarkdown(bodyRaw);

  const title = asString(frontmatter.title) || firstHeading(bodyRaw) || file.basename;
  const briefSource =
    asString(frontmatter.description) ||
    asString(frontmatter.summary) ||
    asString(frontmatter.brief) ||
    asString(frontmatter.abstract) ||
    asString(frontmatter.excerpt);
  const brief = briefSource || makeBrief(transformed.text, settings.briefMin, settings.briefMax);

  const category = asString(frontmatter.category) || settings.defaultCategory;
  const tagsFromFile = asStringArray(frontmatter.tags);
  const tags = (tagsFromFile.length ? tagsFromFile : asStringArray(settings.defaultTags)).slice(0, 5);

  const images = scanImages(transformed.text);
  const knownTags = catalog && catalog.tags.length ? new Set(catalog.tags.map((t) => t.name.toLowerCase())) : undefined;

  const issues = precheck({
    title,
    brief,
    category,
    tags,
    body: transformed.text,
    imageCount: images.length,
    uploadImages: settings.uploadImages,
    draftId: asString(frontmatter.juejin_draft_id) || undefined,
    knownTags,
    briefMin: settings.briefMin,
    briefMax: settings.briefMax,
  });

  if (transformed.removedComments > 0) {
    issues.unshift({
      level: "info",
      field: "body",
      message: `已剥离 ${transformed.removedComments} 处 Obsidian/HTML 注释（内部笔记不会外发）。`,
    });
  }

  return {
    file,
    title,
    brief,
    category,
    tags: tags.join(","),
    body: transformed.text,
    images,
    issues,
    draftId: asString(frontmatter.juejin_draft_id) || undefined,
  };
}

export function resolveCategory(catalog: Catalog, name: string) {
  const target = name.trim();
  const exact = catalog.categories.find((c) => c.name === target);
  if (exact) return exact;
  const fuzzy = catalog.categories.find((c) => c.name.includes(target) || target.includes(c.name));
  if (fuzzy) return fuzzy;
  const names = catalog.categories.map((c) => c.name).join("、");
  throw new Error(`掘金没有分类「${target}」。可选：${names}`);
}

export function resolveTags(catalog: Catalog, names: string[]): string[] {
  const ids: string[] = [];
  for (const name of names) {
    const target = name.trim().toLowerCase();
    if (!target) continue;
    const exact = catalog.tags.find((t) => t.name.toLowerCase() === target);
    if (exact) {
      ids.push(exact.id);
      continue;
    }
    const fuzzy = catalog.tags.find((t) => t.name.toLowerCase().includes(target));
    if (fuzzy) {
      ids.push(fuzzy.id);
      continue;
    }
    const suggestions = catalog.tags
      .filter((t) => t.name.toLowerCase().includes(target.slice(0, 2)))
      .slice(0, 6)
      .map((t) => t.name);
    throw new Error(
      `掘金没有标签「${name}」${suggestions.length ? `，相近的有：${suggestions.join("、")}` : ""}`
    );
  }
  return ids.slice(0, 2);
}

export interface SyncResult {
  id: string;
  url: string;
  created: boolean;
}

export async function runSync(
  app: App,
  client: JuejinClient,
  settings: JuejinSettings,
  draft: SyncDraft,
  catalog: Catalog,
  onProgress?: (message: string) => void
): Promise<SyncResult> {
  if (hasErrors(draft.issues)) {
    throw new Error("预检未通过，先修掉错误项。");
  }

  const category = resolveCategory(catalog, draft.category);
  const tagNames = draft.tags
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean);
  const tagIds = resolveTags(catalog, tagNames);

  let body = draft.body;
  if (settings.uploadImages && draft.images.length > 0) {
    onProgress?.(`上传图片 0/${draft.images.length}…`);
    const result = await uploadImages(app, draft.file.path, body, settings.cookie, (done, total) => {
      onProgress?.(`上传图片 ${done}/${total}…`);
    });
    if (result.skipped.length) {
      const detail = result.skipped.map((s) => `${s.target}（${s.reason}）`).join("；");
      throw new Error(`有图片没能上传：${detail}`);
    }
    body = result.markdown;
  }

  const payload: DraftPayload = {
    category_id: category.id,
    tag_ids: tagIds,
    title: draft.title,
    brief_content: draft.brief,
    edit_type: 10,
    mark_content: body,
    cover_image: "",
    html_content: "deprecated",
    link_url: "",
    theme_ids: [],
  };

  onProgress?.(draft.draftId ? "更新掘金草稿…" : "创建掘金草稿…");

  let id: string;
  let created: boolean;
  if (draft.draftId) {
    await client.updateDraft({
      ...payload,
      id: draft.draftId,
      is_gfw: 0,
      is_english: 0,
      is_original: 1,
      pics: [],
    });
    id = draft.draftId;
    created = false;
  } else {
    id = await client.createDraft(payload);
    created = true;
  }

  const url = `https://juejin.cn/editor/drafts/${id}`;
  await app.fileManager.processFrontMatter(draft.file, (fm: Record<string, unknown>) => {
    fm.juejin_draft_id = id;
    fm.juejin_draft_url = url;
    fm.juejin_synced = new Date().toISOString();
    fm.juejin_title = draft.title;
  });

  return { id, url, created };
}
