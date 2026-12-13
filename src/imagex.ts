import { App, normalizePath, requestUrl, TFile } from "obsidian";
import { createHash, createHmac } from "crypto";
import * as zlib from "zlib";
import { ImageRef } from "./types";
import { UA } from "./api";

const GEN_TOKEN = "https://api.juejin.cn/imagex/v2/gen_token";
const GET_IMG_URL = "https://api.juejin.cn/imagex/v2/get_img_url";
const IMAGEX_HOST = "imagex.bytedanceapi.com";
const IMAGEX_BASE = `https://${IMAGEX_HOST}`;
const AID = "2608";
const CLIENT = "web";
const SERVICE_ID = "73owjymdk6";
const REGION = "cn-north-1";
const UPLOAD_HOST_FALLBACK = "tos-d-x-hl.snssdk.com";
const IMG_TYPE = "private";

export const MAX_IMAGE_MB = 5;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;
const ALLOWED_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

function asText(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

const MD_IMAGE_RE = /(!\[[^\]\n]*\]\(\s*)([^)\s]+)((?:\s+"[^"]*")?\s*\))/g;

export function scanImages(markdown: string): ImageRef[] {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const found: ImageRef[] = [];
  for (const m of withoutCode.matchAll(MD_IMAGE_RE)) {
    const target = m[2];
    if (/^(https?:)?\/\//i.test(target) || /^data:/i.test(target)) continue;
    found.push({ raw: m[0], target, alt: m[1].replace(/^!\[|\]\($/g, "") });
  }
  return found;
}

function resolveFile(app: App, target: string, notePath: string): TFile | null {
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    /* keep raw */
  }
  const fromCache = app.metadataCache.getFirstLinkpathDest(decoded, notePath);
  if (fromCache) return fromCache;
  const dir = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
  const abs = normalizePath(dir ? `${dir}/${decoded}` : decoded);
  const file = app.vault.getAbstractFileByPath(abs);
  return file instanceof TFile ? file : null;
}

/* ---------------- SigV4（AWS 风格，ImageX 用这套） ---------------- */

function randomUuid19(): string {
  let s = String(Date.now());
  while (s.length < 19) s += Math.floor(Math.random() * 10);
  return s.slice(0, 19);
}

function sha256hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

interface SignedRequest {
  qs: string;
  headers: Record<string, string>;
}

interface SignParams {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  method: "GET" | "POST";
  query: Record<string, string>;
  body?: string;
}

function signS3V4(params: SignParams): SignedRequest {
  const body = params.body ?? "";
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const shortDate = amzDate.slice(0, 8);
  const payloadHash = sha256hex(Buffer.from(body));

  const baseHeaders: Record<string, string> = { host: IMAGEX_HOST, "x-amz-date": amzDate };
  if (params.sessionToken) baseHeaders["x-amz-security-token"] = params.sessionToken;
  const names = Object.keys(baseHeaders).sort();
  const canonicalHeaders = names.map((k) => `${k}:${baseHeaders[k]}`).join("\n") + "\n";
  const signedHeaders = names.join(";");

  const canonicalQuery = Object.entries(params.query)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");

  const canonicalRequest = [
    params.method,
    "/",
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${shortDate}/${REGION}/imagex/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");

  let key = hmac(`AWS4${params.secretAccessKey}`, shortDate);
  key = hmac(key, REGION);
  key = hmac(key, "imagex");
  key = hmac(key, "aws4_request");
  const signature = createHmac("sha256", key).update(stringToSign).digest("hex");

  return {
    qs: canonicalQuery,
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      ...(params.sessionToken ? { "x-amz-security-token": params.sessionToken } : {}),
      Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

/* ---------------- CRC32 ---------------- */

let crcTable: Uint32Array | null = null;

function crc32Fallback(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function crc32Hex(buf: Buffer): string {
  const z = zlib as unknown as { crc32?: (b: Buffer) => number };
  const value = typeof z.crc32 === "function" ? z.crc32(buf) : crc32Fallback(buf);
  return (value >>> 0).toString(16).padStart(8, "0");
}

/* ---------------- ImageX 调用 ---------------- */

interface ImagexToken {
  AccessKeyId: string;
  SecretAccessKey: string;
  SessionToken: string;
}

async function requestJson(
  url: string,
  options: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }
): Promise<Record<string, unknown>> {
  const res = await requestUrl({
    url,
    method: options.method,
    headers: options.headers,
    body: options.body,
    throw: false,
  });
  try {
    return JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    throw new Error(`HTTP ${res.status}：${res.text.slice(0, 160)}`);
  }
}

async function callImagex(
  token: ImagexToken,
  action: string,
  extraQuery: Record<string, string>,
  body?: string
): Promise<Record<string, unknown>> {
  const query = { Action: action, Version: "2018-08-01", ...extraQuery };
  const signed = signS3V4({
    accessKeyId: token.AccessKeyId,
    secretAccessKey: token.SecretAccessKey,
    sessionToken: token.SessionToken,
    method: body === undefined ? "GET" : "POST",
    query,
    body,
  });
  return requestJson(`${IMAGEX_BASE}/?${signed.qs}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...signed.headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      "User-Agent": UA,
    },
    body,
  });
}

function imagexError(payload: Record<string, unknown>): string {
  const meta = (payload.ResponseMetadata ?? {}) as Record<string, unknown>;
  const error = (meta.Error ?? {}) as Record<string, unknown>;
  return asText(error.Code) ? `${asText(error.Code)} ${asText(error.Message)}`.trim() : "";
}

function succeeded(payload: Record<string, unknown>): boolean {
  return !imagexError(payload);
}

async function commitImage(token: ImagexToken, sessionKey: string, storeUri: string): Promise<void> {
  // 变体 A：JSON body（ImageX 现行口径）
  const bodyA = JSON.stringify({ SessionKey: sessionKey, SuccessOids: [storeUri] });
  const a = await callImagex(token, "CommitImageUpload", { ServiceId: SERVICE_ID }, bodyA);
  if (succeeded(a)) return;

  // 变体 B：SessionKey 放 query、空 body（旧口径兜底）
  const b = await callImagex(
    token,
    "CommitImageUpload",
    { SessionKey: sessionKey, ServiceId: SERVICE_ID },
    ""
  );
  if (succeeded(b)) return;

  throw new Error(`CommitImageUpload 失败：A=${imagexError(a)}；B=${imagexError(b)}`);
}

export async function uploadOneImage(data: ArrayBuffer, filename: string, cookie: string): Promise<string> {
  const uuid = randomUuid19();
  const uaHeaders = { "User-Agent": UA, Cookie: cookie, Accept: "application/json" };

  // ① STS 临时凭证
  const grant = await requestJson(`${GEN_TOKEN}?aid=${AID}&uuid=${uuid}&client=${CLIENT}`, {
    method: "GET",
    headers: uaHeaders,
  });
  if (grant.err_no !== 0) {
    throw new Error(`gen_token 失败：err_no=${asText(grant.err_no)} ${asText(grant.err_msg)}`);
  }
  const token = ((grant.data as Record<string, unknown>)?.token ?? {}) as unknown as ImagexToken;
  if (!token.AccessKeyId || !token.SecretAccessKey || !token.SessionToken) {
    throw new Error("gen_token 返回的临时凭证不完整");
  }

  // ② ApplyImageUpload
  const apply = await callImagex(token, "ApplyImageUpload", { ServiceId: SERVICE_ID });
  const address = (((apply.Result ?? {}) as Record<string, unknown>).UploadAddress ?? {}) as Record<string, unknown>;
  const stores = (address.StoreInfos ?? []) as Array<{ StoreUri: string; Auth: string }>;
  if (!stores.length) throw new Error(`ApplyImageUpload 响应异常：${JSON.stringify(apply).slice(0, 200)}`);
  const store = stores[0];
  const sessionKey = asText(address.SessionKey);

  // ③ 直传文件体
  let uploadHost = UPLOAD_HOST_FALLBACK;
  try {
    const session = JSON.parse(Buffer.from(sessionKey, "base64").toString("utf8")) as { uploadHost?: string };
    if (session.uploadHost) uploadHost = session.uploadHost;
  } catch {
    /* 用兜底域名 */
  }
  const buf = Buffer.from(data);
  const crc = crc32Hex(buf);
  const safeName = filename.replace(/[^\w.-]/g, "_");
  const uploadRes = await requestUrl({
    url: `https://${uploadHost}/${store.StoreUri}`,
    method: "POST",
    headers: {
      Authorization: store.Auth,
      "Content-Type": "application/octet-stream",
      "Content-CRC32": crc,
      "Content-Disposition": `attachment; filename="${safeName}"`,
    },
    body: data,
    throw: false,
  });
  if (uploadRes.status < 200 || uploadRes.status >= 300) {
    throw new Error(`直传失败：HTTP ${uploadRes.status} ${uploadRes.text.slice(0, 120)}`);
  }

  // ④ Commit
  await commitImage(token, sessionKey, store.StoreUri);

  // ⑤ 换取正文可用的签名 URL
  const img = await requestJson(
    `${GET_IMG_URL}?aid=${AID}&uuid=${uuid}&uri=${encodeURIComponent(store.StoreUri)}&img_type=${IMG_TYPE}`,
    { method: "GET", headers: uaHeaders }
  );
  if (img.err_no !== 0) throw new Error(`get_img_url 失败：err_no=${String(img.err_no)}`);
  const mainUrl = asText((img.data as Record<string, unknown>)?.main_url);
  if (!mainUrl) throw new Error("get_img_url 没有返回 main_url");
  return mainUrl;
}

export interface UploadResult {
  markdown: string;
  uploaded: number;
  skipped: Array<{ target: string; reason: string }>;
}

export async function uploadImages(
  app: App,
  notePath: string,
  markdown: string,
  cookie: string,
  onProgress?: (done: number, total: number) => void
): Promise<UploadResult> {
  const refs = scanImages(markdown);
  let out = markdown;
  let uploaded = 0;
  const skipped: Array<{ target: string; reason: string }> = [];

  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    const file = resolveFile(app, ref.target, notePath);
    if (!file) {
      skipped.push({ target: ref.target, reason: "在库中找不到这个文件" });
      continue;
    }
    if (!ALLOWED_EXT.includes(file.extension.toLowerCase())) {
      skipped.push({ target: ref.target, reason: `不支持的格式 .${file.extension}` });
      continue;
    }
    if (file.stat.size > MAX_IMAGE_BYTES) {
      skipped.push({ target: ref.target, reason: `超过 ${MAX_IMAGE_MB}MB` });
      continue;
    }
    onProgress?.(i, refs.length);
    const data = await app.vault.adapter.readBinary(file.path);
    const url = await uploadOneImage(data, file.name, cookie);
    const alt = /^!\[([^\]]*)\]/.exec(ref.raw)?.[1] ?? "";
    out = out.split(ref.raw).join(`![${alt}](${url})`);
    uploaded += 1;
    await new Promise((r) => window.setTimeout(r, 300)); // 防频控
  }

  onProgress?.(refs.length, refs.length);
  return { markdown: out, uploaded, skipped };
}
