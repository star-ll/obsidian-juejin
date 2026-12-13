import { requestUrl } from "obsidian";
import { Category, Tag } from "./types";

const API_BASE = "https://api.juejin.cn";
const AID = "2608";

function asText(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface ApiResponse<T = unknown> {
  err_no: number;
  err_msg?: string;
  data?: T;
}

export interface DraftPayload {
  category_id: string;
  tag_ids: string[];
  title: string;
  brief_content: string;
  edit_type: number;
  mark_content: string;
  cover_image: string;
  html_content: string;
  link_url: string;
  theme_ids: string[];
}

export interface DraftUpdatePayload extends DraftPayload {
  id: string;
  is_gfw: number;
  is_english: number;
  is_original: number;
  pics: unknown[];
}

export class JuejinApiError extends Error {
  constructor(
    public readonly errNo: number,
    message: string,
    public readonly endpoint: string
  ) {
    super(message);
    this.name = "JuejinApiError";
  }
}

function describe(errNo: number, msg: string, endpoint: string): string {
  if (errNo === 4031) return `${msg}（掘金每篇文章最多 2 个标签，err 4031）`;
  if (/路由不存在/.test(msg)) return `${msg}（通常需要在设置里填设备 uuid）`;
  if (errNo === 401 || errNo === 403) return `${msg}（登录态可能已失效，请重新粘贴 cookie）`;
  return `${msg}（${endpoint}，err_no=${errNo}）`;
}

export class JuejinClient {
  constructor(
    private readonly cookie: string,
    private readonly uuid = ""
  ) {}

  private buildUrl(path: string): string {
    const base = `${API_BASE}${path}`;
    if (!this.uuid) return base;
    const sep = path.includes("?") ? "&" : "?";
    return `${base}${sep}aid=${AID}&uuid=${encodeURIComponent(this.uuid)}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": UA,
      Referer: "https://juejin.cn/",
      Origin: "https://juejin.cn",
      Cookie: this.cookie,
      ...extra,
    };
  }

  private async call<T>(
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {}
  ): Promise<ApiResponse<T>> {
    const url = this.buildUrl(path);
    const method = body === undefined ? "GET" : "POST";
    let res;
    try {
      res = await requestUrl({
        url,
        method,
        headers: this.headers(extraHeaders),
        body: body === undefined ? undefined : JSON.stringify(body),
        throw: false,
      });
    } catch (e) {
      throw new JuejinApiError(-1, `网络请求失败：${(e as Error).message}`, path);
    }
    let parsed: ApiResponse<T>;
    try {
      parsed = JSON.parse(res.text) as ApiResponse<T>;
    } catch {
      throw new JuejinApiError(
        -2,
        `接口返回非 JSON（HTTP ${res.status}）：${res.text.slice(0, 120)}`,
        path
      );
    }
    if (parsed.err_no !== 0) {
      throw new JuejinApiError(parsed.err_no, describe(parsed.err_no, parsed.err_msg ?? "未知错误", path), path);
    }
    return parsed;
  }

  async whoami(): Promise<{ user_id: string; user_name: string }> {
    const res = await this.call<{ user_id: string; user_name: string }>("/user_api/v1/user/get");
    return res.data ?? { user_id: "", user_name: "" };
  }

  async categories(): Promise<Category[]> {
    let res: ApiResponse<Array<Record<string, unknown>>>;
    try {
      res = await this.call<Array<Record<string, unknown>>>("/tag_api/v1/query_category_briefs");
    } catch {
      res = await this.call<Array<Record<string, unknown>>>("/tag_api/v1/query_category_briefs", {});
    }
    return (res.data ?? [])
      .map((c) => ({
        id: asText(c.category_id) || asText(c.id),
        name: asText(c.category_name) || asText(c.name),
      }))
      .filter((c) => c.id && c.name);
  }

  /** query_tag_list 不吃关键词，只能按 cursor 翻全量，再本地匹配 */
  async allTags(onPage?: (count: number) => void): Promise<Tag[]> {
    const seen = new Map<string, Tag>();
    for (let cursor = 0; cursor < 1000; cursor += 100) {
      const res = await this.call<Array<Record<string, unknown>>>("/tag_api/v1/query_tag_list", {
        cursor: String(cursor),
        limit: 100,
      });
      const list = res.data ?? [];
      if (!list.length) break;
      for (const item of list) {
        const tag = (item.tag ?? {}) as Record<string, unknown>;
        const id = asText(item.tag_id) || asText(tag.tag_id) || asText(item.id);
        const name = asText(tag.tag_name) || asText(item.tag_name) || asText(item.name);
        if (id && name && !seen.has(id)) seen.set(id, { id, name });
      }
      onPage?.(seen.size);
      if (list.length < 100) break;
      await new Promise((resolve) => window.setTimeout(resolve, 250)); // 翻页防频控
    }
    return [...seen.values()];
  }

  async createDraft(payload: DraftPayload): Promise<string> {
    const res = await this.call<{ id?: string | number }>("/content_api/v1/article_draft/create", payload);
    const id = String(res.data?.id ?? "");
    if (!id || id === "0") throw new JuejinApiError(-3, "建草稿成功但没返回草稿 id", "article_draft/create");
    return id;
  }

  async updateDraft(payload: DraftUpdatePayload): Promise<void> {
    await this.call("/content_api/v1/article_draft/update", payload);
  }
}
