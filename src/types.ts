import { TFile } from "obsidian";

export interface JuejinSettings {
  cookie: string;
  account: string;
  uuid: string;
  defaultCategory: string;
  defaultTags: string;
  uploadImages: boolean;
  openDraftAfterSync: boolean;
  briefMin: number;
  briefMax: number;
}

export const DEFAULT_SETTINGS: JuejinSettings = {
  cookie: "",
  account: "",
  uuid: "",
  defaultCategory: "",
  defaultTags: "",
  uploadImages: true,
  openDraftAfterSync: true,
  briefMin: 50,
  briefMax: 100,
};

export interface Category {
  id: string;
  name: string;
}

export interface Tag {
  id: string;
  name: string;
}

export interface Catalog {
  categories: Category[];
  tags: Tag[];
  fetchedAt: number;
}

export interface PrecheckIssue {
  level: "error" | "warn" | "info";
  field?: string;
  message: string;
}

export interface ImageRef {
  /** 完整图片语法，例如 ![alt](img/a.png) */
  raw: string;
  /** 链接目标，例如 img/a.png */
  target: string;
  alt: string;
}

export interface SyncDraft {
  file: TFile;
  title: string;
  brief: string;
  category: string;
  tags: string;
  /** 已做 Obsidian → 掘金 方言转换的正文；图片尚未上传 */
  body: string;
  images: ImageRef[];
  issues: PrecheckIssue[];
  draftId?: string;
}
