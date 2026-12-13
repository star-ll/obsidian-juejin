import { App, Modal, Notice, Setting, TextAreaComponent, TextComponent } from "obsidian";
import type JuejinPlugin from "../main";
import { runSync } from "../sync";
import { Catalog, SyncDraft } from "../types";
import { hasErrors, precheck } from "../precheck";

export class SyncModal extends Modal {
  private titleValue: string;
  private briefValue: string;
  private categoryValue: string;
  private tagsValue: string;
  private busy = false;
  private counterEl: HTMLElement;

  constructor(
    app: App,
    private readonly plugin: JuejinPlugin,
    private readonly draft: SyncDraft,
    private readonly catalog: Catalog | null
  ) {
    super(app);
    this.titleValue = draft.title;
    this.briefValue = draft.brief;
    this.categoryValue = draft.category;
    this.tagsValue = draft.tags;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("juejin-sync-modal");
    contentEl.createEl("h2", { text: "同步到掘金草稿" });
    contentEl.createEl("p", {
      text: this.draft.draftId
        ? `将更新已有草稿 ${this.draft.draftId}（不会新建）。发布仍需你到掘金后台手动完成。`
        : "将新建一篇掘金草稿。发布仍需你到掘金后台手动完成。",
      cls: "setting-item-description",
    });

    this.renderIssues(contentEl);

    let titleInput: HTMLInputElement | null = null;
    new Setting(contentEl).setName("标题").addText((text: TextComponent) => {
      text.setValue(this.titleValue).onChange((value) => (this.titleValue = value));
      text.inputEl.style.width = "100%";
      titleInput = text.inputEl;
    });

    new Setting(contentEl)
      .setName("摘要")
      .setDesc(`掘金要求 ${this.plugin.settings.briefMin}–${this.plugin.settings.briefMax} 字`)
      .addTextArea((area: TextAreaComponent) => {
        area.inputEl.rows = 3;
        area.inputEl.style.width = "100%";
        area.setValue(this.briefValue).onChange((value) => {
          this.briefValue = value;
          this.updateCounter();
        });
      });

    this.counterEl = contentEl.createDiv({ cls: "juejin-counter" });
    this.updateCounter();

    if (this.catalog && this.catalog.categories.length) {
      new Setting(contentEl).setName("分类").addDropdown((dropdown) => {
        for (const category of this.catalog!.categories) dropdown.addOption(category.name, category.name);
        const empty = !this.categoryValue.trim();
        if (empty) dropdown.addOption("__none__", "（请选择分类）");
        if (!empty && !this.catalog!.categories.some((c) => c.name === this.categoryValue)) {
          dropdown.addOption(this.categoryValue, this.categoryValue);
        }
        dropdown
          .setValue(empty ? "__none__" : this.categoryValue)
          .onChange((value) => (this.categoryValue = value === "__none__" ? "" : value));
      });
    } else {
      new Setting(contentEl)
        .setName("分类")
        .setDesc("还没拉取分类缓存，先手填（如 前端 / 后端 / 人工智能）")
        .addText((text) => text.setValue(this.categoryValue).onChange((value) => (this.categoryValue = value)));
    }

    new Setting(contentEl)
      .setName("标签")
      .setDesc("最多 2 个，逗号分隔；必须是掘金已有标签")
      .addText((text) => {
        text.inputEl.style.width = "100%";
        text.setValue(this.tagsValue).onChange((value) => (this.tagsValue = value));
      });

    if (this.draft.images.length) {
      contentEl.createEl("p", {
        text: `本地图片：${this.draft.images.length} 张${this.plugin.settings.uploadImages ? "，同步时自动上传" : "，自动上传已关闭"}`,
        cls: "setting-item-description",
      });
    }

    const footer = contentEl.createDiv({ cls: "juejin-footer" });

    const cancel = footer.createEl("button", { text: "取消" });
    cancel.addEventListener("click", () => this.close());

    const confirm = footer.createEl("button", { text: this.draft.draftId ? "更新草稿" : "创建草稿", cls: "mod-cta" });
    confirm.addEventListener("click", () => {
      void this.submit(confirm as HTMLButtonElement);
    });

    if (hasErrors(this.draft.issues)) {
      contentEl.createEl("p", {
        text: "预检有错误项：可以直接在上面改，改完再点同步。",
        cls: "juejin-counter is-bad",
      });
    }

    window.setTimeout(() => titleInput?.focus(), 50);
  }

  private renderIssues(container: HTMLElement): void {
    if (!this.draft.issues.length) {
      container.createEl("p", { text: "预检通过，没有发现问题。", cls: "juejin-ok" });
      return;
    }
    const list = container.createEl("ul", { cls: "juejin-issues" });
    for (const issue of this.draft.issues) {
      const item = list.createEl("li", {
        cls: issue.level === "error" ? "is-error" : issue.level === "warn" ? "is-warn" : "is-info",
        text: `${issue.level === "error" ? "错误" : issue.level === "warn" ? "注意" : "提示"}：${issue.message}`,
      });
      item.setAttribute("data-field", issue.field ?? "");
    }
  }

  private updateCounter(): void {
    if (!this.counterEl) return;
    const length = this.briefValue.length;
    const bad = length < this.plugin.settings.briefMin || length > this.plugin.settings.briefMax;
    this.counterEl.setText(`摘要 ${length} 字（要求 ${this.plugin.settings.briefMin}–${this.plugin.settings.briefMax}）`);
    this.counterEl.toggleClass("is-bad", bad);
  }

  private validate(): string | null {
    if (!this.titleValue.trim()) return "标题不能为空";
    if (this.briefValue.length < this.plugin.settings.briefMin)
      return `摘要至少 ${this.plugin.settings.briefMin} 字`;
    if (this.briefValue.length > this.plugin.settings.briefMax)
      return `摘要最多 ${this.plugin.settings.briefMax} 字`;
    const tags = this.tagsValue
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tags.length > 2) return "标签最多 2 个";
    if (!this.categoryValue.trim()) return "分类不能为空";
    return null;
  }

  private async submit(button: HTMLButtonElement): Promise<void> {
    if (this.busy) return;
    const problem = this.validate();
    if (problem) {
      new Notice(problem);
      return;
    }
    if (!this.catalog) {
      new Notice("分类/标签缓存还没准备好，先到设置里点「刷新」");
      return;
    }

    this.busy = true;
    button.setAttribute("disabled", "true");
    const progress = new Notice("正在同步…", 0);

    const updated: SyncDraft = {
      ...this.draft,
      title: this.titleValue.trim(),
      brief: this.briefValue.trim(),
      category: this.categoryValue.trim(),
      tags: this.tagsValue,
    };

    // 用户可能在弹窗里改了标题/摘要/标签，重新跑一遍预检再决定能不能同步
    const issues = precheck({
      title: updated.title,
      brief: updated.brief,
      category: updated.category,
      tags: updated.tags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean),
      body: updated.body,
      imageCount: updated.images.length,
      uploadImages: this.plugin.settings.uploadImages,
      draftId: updated.draftId,
      knownTags: this.catalog.tags.length
        ? new Set(this.catalog.tags.map((t) => t.name.toLowerCase()))
        : undefined,
      briefMin: this.plugin.settings.briefMin,
      briefMax: this.plugin.settings.briefMax,
    });
    if (hasErrors(issues)) {
      new Notice(issues.find((i) => i.level === "error")!.message, 8000);
      return;
    }
    updated.issues = issues;

    try {
      const result = await runSync(this.app, this.plugin.client(), this.plugin.settings, updated, this.catalog, (message) => {
        progress.setMessage(message);
      });
      progress.hide();
      this.close();
      new Notice(result.created ? "已创建掘金草稿" : "已更新掘金草稿", 5000);
      if (this.plugin.settings.openDraftAfterSync) {
        window.open(result.url, "_blank");
      } else {
        navigator.clipboard.writeText(result.url).catch(() => undefined);
        new Notice(`草稿链接已复制：${result.url}`, 8000);
      }
    } catch (error) {
      progress.hide();
      new Notice(`同步失败：${(error as Error).message}`, 10000);
      button.removeAttribute("disabled");
    } finally {
      this.busy = false;
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
