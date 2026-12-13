import { Notice, Plugin } from "obsidian";
import { Catalog, DEFAULT_SETTINGS, JuejinSettings } from "./types";
import { JuejinApiError, JuejinClient } from "./api";
import { buildSyncDraft } from "./sync";
import { JuejinSettingTab } from "./settings";
import { SyncModal } from "./ui/sync-modal";
import { loginJuejin, LoginResult } from "./login";
import { confirmLogin } from "./ui/login-prompt";
import { decryptCookie, encryptCookie } from "./secure";

const CATALOG_TTL = 24 * 60 * 60 * 1000;

export default class JuejinPlugin extends Plugin {
  settings: JuejinSettings = { ...DEFAULT_SETTINGS };
  catalog: Catalog | null = null;
  private catalogPromise: Promise<Catalog> | null = null;
  private hadEncryptedCookie = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    // 旧版本把 cookie 存在 data.json 里，升级后顺手迁移成系统钥匙串加密
    if (this.settings.cookie && !this.hadEncryptedCookie) await this.saveSettings();

    this.addSettingTab(new JuejinSettingTab(this.app, this));

    this.addRibbonIcon("upload", "同步到掘金草稿", () => {
      void this.syncActiveNote();
    });

    this.addCommand({
      id: "sync-to-juejin-draft",
      name: "同步当前笔记到掘金草稿",
      callback: () => void this.syncActiveNote(),
    });

    this.addCommand({
      id: "login-juejin",
      name: "登录掘金（扫码）",
      callback: () => void this.login(),
    });

    this.addCommand({
      id: "check-juejin-login",
      name: "检查掘金登录状态",
      callback: () => void this.checkLogin(),
    });

    this.addCommand({
      id: "refresh-juejin-catalog",
      name: "刷新掘金分类/标签缓存",
      callback: () => void this.refreshCatalog(),
    });
  }

  async loadSettings(): Promise<void> {
    const raw = (await this.loadData()) as Record<string, unknown> | null;
    const { cookieEnc, ...rest } = raw ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, rest);
    if (typeof cookieEnc === "string") {
      this.hadEncryptedCookie = true;
      this.settings.cookie = decryptCookie(cookieEnc) ?? "";
    }
  }

  async saveSettings(): Promise<void> {
    const encrypted = encryptCookie(this.settings.cookie);
    const payload: Record<string, unknown> = {
      ...this.settings,
      cookie: encrypted ? "" : this.settings.cookie,
    };
    if (encrypted) payload.cookieEnc = encrypted;
    await this.saveData(payload);
  }

  client(): JuejinClient {
    return new JuejinClient(this.settings.cookie.trim(), this.settings.uuid.trim());
  }

  ensureCatalog(force = false): Promise<Catalog> {
    if (!force && this.catalog && Date.now() - this.catalog.fetchedAt < CATALOG_TTL) {
      return Promise.resolve(this.catalog);
    }
    if (this.catalogPromise) return this.catalogPromise;

    if (!this.settings.cookie.trim()) {
      return Promise.reject(new Error("先在设置里填掘金 Cookie"));
    }

    this.catalogPromise = (async () => {
      const notice = new Notice("正在拉取掘金分类/标签…", 0);
      try {
        const client = this.client();
        const categories = await client.categories();
        const tags = await client.allTags();
        const catalog: Catalog = { categories, tags, fetchedAt: Date.now() };
        this.catalog = catalog;
        return catalog;
      } finally {
        notice.hide();
        this.catalogPromise = null;
      }
    })();

    return this.catalogPromise;
  }

  async refreshCatalog(): Promise<void> {
    try {
      const catalog = await this.ensureCatalog(true);
      new Notice(`已刷新：${catalog.categories.length} 个分类、${catalog.tags.length} 个标签`);
    } catch (error) {
      new Notice(`刷新失败：${(error as Error).message}`, 8000);
    }
  }

  private async ensureLoggedIn(): Promise<boolean> {
    if (this.settings.cookie.trim()) {
      try {
        const user = await this.client().whoami();
        if (user.user_name && user.user_name !== this.settings.account) {
          this.settings.account = user.user_name;
          await this.saveSettings();
        }
        return true;
      } catch (error) {
        const apiError = error as JuejinApiError;
        if (apiError.errNo === -1) {
          new Notice(`连不上掘金：${apiError.message}`, 8000);
          return false;
        }
        new Notice("掘金登录已失效，需要重新登录", 6000);
      }
    }

    const go = await confirmLogin(this.app);
    if (!go) return false;

    try {
      await this.login();
      return true;
    } catch (error) {
      new Notice(`登录失败：${(error as Error).message}`, 10000);
      return false;
    }
  }

  async login(): Promise<LoginResult> {
    const result = await loginJuejin(this.app);
    this.settings.cookie = result.cookie;
    this.settings.account = result.account;
    await this.saveSettings();
    return result;
  }

  async checkLogin(): Promise<void> {
    try {
      const user = await this.client().whoami();
      this.settings.account = user.user_name || user.user_id;
      await this.saveSettings();
      new Notice(`掘金登录有效：${this.settings.account}`);
    } catch (error) {
      new Notice(`登录检查失败：${(error as Error).message}`, 8000);
    }
  }

  async syncActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    if (!(await this.ensureLoggedIn())) return;

    let catalog: Catalog;
    try {
      catalog = await this.ensureCatalog();
    } catch (error) {
      new Notice(`拉取分类/标签失败：${(error as Error).message}`, 10000);
      return;
    }

    const draft = await buildSyncDraft(this.app, file, this.settings, catalog);
    new SyncModal(this.app, this, draft, catalog).open();
  }
}
