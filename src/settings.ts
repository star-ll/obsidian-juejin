import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type JuejinPlugin from "./main";
import { JuejinClient } from "./api";

export class JuejinSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: JuejinPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Juejin 设置" });

    containerEl.createEl("h3", { text: "账号" });

    new Setting(containerEl)
      .setName("掘金账号")
      .setDesc(
        this.plugin.settings.account
          ? `已登录：${this.plugin.settings.account}`
          : "未登录。点「扫码登录」会打开一个掘金登录窗口，扫码后自动关闭。"
      )
      .addButton((button) =>
        button
          .setButtonText("扫码登录")
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            const progress = new Notice("已打开登录窗口，请扫码…", 0);
            try {
              await this.plugin.login();
              progress.hide();
              this.display();
            } catch (error) {
              progress.hide();
              new Notice(`登录失败：${(error as Error).message}`, 10000);
            } finally {
              button.setDisabled(false);
            }
          })
      )
      .addButton((button) =>
        button.setButtonText("检查").onClick(async () => {
          button.setDisabled(true);
          try {
            const client = new JuejinClient(this.plugin.settings.cookie, this.plugin.settings.uuid);
            const user = await client.whoami();
            this.plugin.settings.account = user.user_name || user.user_id;
            await this.plugin.saveSettings();
            new Notice(`掘金登录有效：${this.plugin.settings.account}`);
            this.display();
          } catch (error) {
            new Notice(`登录检查失败：${(error as Error).message}`, 8000);
          } finally {
            button.setDisabled(false);
          }
        })
      );

    const manual = containerEl.createEl("details");
    manual.createEl("summary", { text: "手动粘贴 Cookie（备用）" });
    manual.createEl("p", {
      text: "扫码登录失败时用：F12 → Network → 任一 api.juejin.cn 请求 → 复制请求头里的整条 Cookie。Cookie 存在本机插件数据里，等同于登录凭证。",
      cls: "setting-item-description",
    });

    new Setting(manual)
      .setName("Cookie")
      .setDesc("建议整条粘贴，不要手挑字段")
      .addTextArea((text) => {
        text.inputEl.rows = 5;
        text.inputEl.style.width = "100%";
        text.setPlaceholder("sessionid=...; sessionid_ss=...; n_mh=...; ...");
        text.setValue(this.plugin.settings.cookie).onChange(async (value) => {
          this.plugin.settings.cookie = value.trim();
          this.plugin.settings.account = "";
          await this.plugin.saveSettings();
        });
      });

    new Setting(manual)
      .setName("设备 uuid（可选）")
      .setDesc("一般不用填；如果同步时报「请求路由不存在」，再填 19 位设备号")
      .addText((text) =>
        text
          .setPlaceholder("19 位数字")
          .setValue(this.plugin.settings.uuid)
          .onChange(async (value) => {
            this.plugin.settings.uuid = value.trim();
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "默认值" });

    new Setting(containerEl)
      .setName("默认分类")
      .setDesc("留空则不设默认；笔记 frontmatter 没有 category 时，同步弹窗里会让你选")
      .addText((text) =>
        text
          .setPlaceholder("（留空）")
          .setValue(this.plugin.settings.defaultCategory)
          .onChange(async (value) => {
            this.plugin.settings.defaultCategory = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认标签")
      .setDesc("用逗号分隔，最多 2 个；笔记 frontmatter 的 tags 优先")
      .addText((text) =>
        text
          .setPlaceholder("Obsidian,效率工具")
          .setValue(this.plugin.settings.defaultTags)
          .onChange(async (value) => {
            this.plugin.settings.defaultTags = value.trim();
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "同步" });

    new Setting(containerEl)
      .setName("自动上传本地图片")
      .setDesc("走掘金图床（字节 ImageX），单张上限 5MB；关掉后含图的笔记会被预检拦住")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.uploadImages).onChange(async (value) => {
          this.plugin.settings.uploadImages = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("同步后打开草稿页")
      .setDesc("在浏览器里打开 juejin.cn/editor/drafts/<id>")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openDraftAfterSync).onChange(async (value) => {
          this.plugin.settings.openDraftAfterSync = value;
          await this.plugin.saveSettings();
        })
      );

    containerEl.createEl("h3", { text: "缓存" });

    new Setting(containerEl)
      .setName("分类 / 标签缓存")
      .setDesc(
        this.plugin.catalog
          ? `已缓存 ${this.plugin.catalog.categories.length} 个分类、${this.plugin.catalog.tags.length} 个标签`
          : "尚未拉取"
      )
      .addButton((button) =>
        button.setButtonText("刷新").onClick(async () => {
          button.setDisabled(true);
          try {
            await this.plugin.ensureCatalog(true);
            new Notice("分类/标签缓存已刷新");
            this.display();
          } catch (error) {
            new Notice(`刷新失败：${(error as Error).message}`, 8000);
          } finally {
            button.setDisabled(false);
          }
        })
      );
  }
}
