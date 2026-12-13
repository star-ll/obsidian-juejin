# Juejin for Obsidian

把 Obsidian 笔记同步到**掘金草稿箱**：Markdown 方言转换、发布前预检、本地图片自动上传。

> 非官方插件，与掘金官方无关。发布动作永远由你手动完成——插件只负责把草稿准备好。

## 它解决什么

在 Obsidian 里写完一篇技术文，要搬到掘金，通常要重新做这些事：

- 改掉 `[[双链]]`、callout、`==高亮==`、`%%注释%%`
- 重新选分类、标签、写 50–100 字摘要
- 把本地图片一张张传上去
- 记住这篇有没有同步过，改一版又要重新搬一遍

这个插件把这些一次性做完，并且**在同步前按掘金规则检查一遍**（摘要长度、标签上限、招聘/导流词、站外链接、死链图片）。

## 功能（v0.1）

- **同步到草稿**：新建或原地更新掘金草稿（`juejin_draft_id` 回写到 frontmatter）
- **方言转换**：双链、嵌入、callout、高亮、Obsidian/HTML 注释、块引用 id
- **发布前预检**：错误/注意/提示三级；有错误不允许同步
- **图片自动上传**：走掘金同款字节 ImageX 三段式链路（SigV4 + CRC32），无需图床
- **分类与标签**：自动拉取掘金分类和全量标签并缓存，标签必须真实存在
- **不发布**：只建/改草稿，发布按钮留给你

## 安装（开发版）

```bash
git clone <repo> juejin
cd juejin
npm install
npm run build
```

把 `manifest.json`、`main.js`、`styles.css` 复制到：

```
<你的库>/.obsidian/plugins/juejin/
```

然后在 Obsidian 设置 → 第三方插件 里启用。

## 配置

1. 设置 → Juejin → 点「扫码登录」
2. 弹出的登录窗口里扫码，登录成功后窗口自动关闭
3. 点一次「刷新」拉取分类/标签缓存

登录窗口是插件通过 Electron 的 `@electron/remote` 打开的真实窗口，扫码后插件只从窗口会话里读取掘金域名的 cookie，不会注入脚本，也不会上传任何数据。Cookie 存在本机插件数据（`data.json`）里，等同于登录凭证，不要提交到仓库。

如果登录窗口打不开（比如 Obsidian 后续版本移除了 `@electron/remote`），设置里保留了「手动粘贴 Cookie」的备用入口。

## Frontmatter

```yaml
---
title: 文章标题
description: 50–100 字摘要
category: 前端
tags: [Obsidian, 效率工具]
---
```

同步后会写回：

```yaml
juejin_draft_id: "1234567890123456789"
juejin_draft_url: https://juejin.cn/editor/drafts/1234567890123456789
juejin_synced: 2026-12-13T12:00:00.000Z
juejin_title: 文章标题
```

## 已知限制

- 桌面端 only（图片上传依赖 Node 的 `crypto` / `zlib`）
- 掘金没有官方发布 API，接口为网页端口径；平台改版可能导致失效
- 只同步文字与本地图片；封面、专栏、发布设置需要你在掘金后台补
- 单张图片 ≤ 5MB

## 隐私

- 不收集任何遥测、统计或崩溃信息，也不向第三方发送数据
- 只与掘金自己的服务通信（登录、分类/标签、草稿、图床），用于把笔记同步成草稿
- Cookie 仅保存在本机插件配置中，只用于请求掘金接口
- 同步时发送的只有这篇笔记的标题、摘要、正文、标签和图片，接收方是你自己的掘金账号

## License

MIT
