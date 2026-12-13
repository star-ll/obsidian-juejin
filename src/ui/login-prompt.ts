import { App, Modal } from "obsidian";

class LoginPromptModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly finish: (ok: boolean) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: "还没有登录掘金" });
    contentEl.createEl("p", { text: "同步草稿需要掘金登录态。现在打开扫码登录窗口吗？" });
    contentEl.createEl("p", {
      text: "登录成功后窗口会自动关闭，然后继续同步。",
      cls: "setting-item-description",
    });

    const footer = contentEl.createDiv({ cls: "juejin-footer" });
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.addEventListener("click", () => this.settle(false));
    const go = footer.createEl("button", { text: "扫码登录", cls: "mod-cta" });
    go.addEventListener("click", () => this.settle(true));
  }

  private settle(ok: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.finish(ok);
    this.close();
  }

  onClose(): void {
    this.settle(false);
    this.contentEl.empty();
  }
}

/** 未登录时的确认框；返回 true 表示用户选择去登录 */
export function confirmLogin(app: App): Promise<boolean> {
  return new Promise((resolve) => {
    new LoginPromptModal(app, resolve).open();
  });
}
