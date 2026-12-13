import { App, Notice } from "obsidian";
import { JuejinClient } from "./api";

interface ElectronCookie {
  name: string;
  value: string;
}

interface ElectronSession {
  cookies: {
    get(filter: { url: string }): Promise<ElectronCookie[]>;
  };
}

interface ElectronWebContents {
  session: ElectronSession;
}

interface ElectronBrowserWindow {
  loadURL(url: string): Promise<void>;
  webContents: ElectronWebContents;
  isDestroyed(): boolean;
  close(): void;
  once(event: string, callback: () => void): void;
}

interface RemoteModule {
  BrowserWindow?: new (options: Record<string, unknown>) => ElectronBrowserWindow;
}

function getRemote(): RemoteModule | null {
  const req = (window as unknown as { require?: (name: string) => unknown }).require;
  if (!req) return null;
  try {
    return req("@electron/remote") as RemoteModule;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function readCookieHeader(session: ElectronSession): Promise<string> {
  const merged = new Map<string, string>();
  for (const url of ["https://juejin.cn/", "https://api.juejin.cn/"]) {
    const cookies = await session.cookies.get({ url });
    for (const cookie of cookies) {
      if (cookie.name && cookie.value) merged.set(cookie.name, cookie.value);
    }
  }
  return [...merged.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function hasSessionCookie(session: ElectronSession): Promise<boolean> {
  const cookies = await session.cookies.get({ url: "https://juejin.cn/" });
  return cookies.some((cookie) => cookie.name === "sessionid" && Boolean(cookie.value));
}

export interface LoginResult {
  cookie: string;
  account: string;
}

/**
 * 打开一个登录窗口让用户扫码，登录成功后从窗口会话里读取 cookie。
 * 不依赖 Obsidian 核心「网页浏览器」插件，桌面端 1.7+ 可用。
 */
export async function loginJuejin(app: App): Promise<LoginResult> {
  const remote = getRemote();
  const BrowserWindow = remote?.BrowserWindow;
  if (!BrowserWindow) {
    throw new Error("当前环境打不开登录窗口，请在设置里手动粘贴 Cookie");
  }

  const win = new BrowserWindow({
    width: 900,
    height: 820,
    minWidth: 720,
    minHeight: 640,
    center: true,
    resizable: true,
    title: "登录掘金（扫码后自动关闭）",
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  let closed = false;
  win.once("closed", () => {
    closed = true;
  });

  await win.loadURL("https://juejin.cn/login").catch(() => undefined);

  const deadline = Date.now() + 5 * 60 * 1000;
  let session: ElectronSession | null = null;
  let ok = false;

  while (Date.now() < deadline) {
    if (closed || win.isDestroyed()) throw new Error("登录窗口被关闭，已取消");
    session = win.webContents.session;
    if (await hasSessionCookie(session)) {
      ok = true;
      break;
    }
    await sleep(1000);
  }

  if (!ok || !session) {
    if (!closed && !win.isDestroyed()) win.close();
    throw new Error("等待登录超时（5 分钟），请重试");
  }

  // 从页面跳转后 cookie 可能还在陆续写入，稍等一下再读
  await sleep(1200);
  const cookie = await readCookieHeader(session);
  if (!closed && !win.isDestroyed()) win.close();

  const client = new JuejinClient(cookie, "");
  const user = await client.whoami().catch(() => null);
  if (!user) {
    throw new Error("读到了 cookie 但校验失败，请重试一次");
  }

  new Notice(`掘金登录成功：${user.user_name || user.user_id}`);
  return { cookie, account: user.user_name || user.user_id };
}
