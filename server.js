// Сервер для Render (и любого хостинга с Node.js 20+). Отдаёт страницы сайта и две
// серверные функции: /api/config и /api/llm. Внешних библиотек не нужно.
// Запуск: node server.js   (порт берётся из переменной PORT, по умолчанию 10000)

import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as llm from "./api/llm.js";
import * as config from "./api/config.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 10000;
const MAX_BODY = 200 * 1024;

const API = { "/api/llm": llm, "/api/config": config };
const PAGES = { "/": "index.html", "/index.html": "index.html", "/app": "app.html", "/app.html": "app.html" };
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new Error("too_large");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function handleApi(mod, req, res) {
  const handler = mod[req.method];
  if (typeof handler !== "function") return send(res, 405, JSON.stringify({ error: "method_not_allowed" }), { "Content-Type": "application/json" });
  let body;
  if (req.method !== "GET" && req.method !== "HEAD") {
    try { body = await readBody(req); } catch { return send(res, 413, JSON.stringify({ error: "bad_prompt" }), { "Content-Type": "application/json" }); }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const request = new Request(`http://${req.headers.host || "localhost"}${req.url}`, { method: req.method, headers, body });
  const out = await handler(request);
  const resHeaders = {};
  out.headers.forEach((v, k) => { resHeaders[k] = v; });
  send(res, out.status, Buffer.from(await out.arrayBuffer()), resHeaders);
}

async function handleStatic(urlPath, res) {
  let rel = PAGES[urlPath];
  if (!rel) {
    if (!urlPath.startsWith("/assets/")) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    rel = path.normalize(decodeURIComponent(urlPath)).replace(/^[/\\]+/, "");
    if (!rel.startsWith("assets" + path.sep) && !rel.startsWith("assets/")) return send(res, 404, "Not found");
  }
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return send(res, 404, "Not found");
  try {
    const data = await readFile(file);
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    const cache = rel.endsWith(".html") ? "no-cache" : "public, max-age=300";
    send(res, 200, data, { "Content-Type": type, "Cache-Control": cache });
  } catch {
    send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = new URL(req.url, "http://x").pathname;
    if (urlPath === "/healthz") return send(res, 200, "ok", { "Content-Type": "text/plain" });
    if (API[urlPath]) return await handleApi(API[urlPath], req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return await handleStatic(urlPath, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, JSON.stringify({ error: "server_error" }), { "Content-Type": "application/json" });
  }
});

server.listen(PORT, () => console.log(`Synaq is listening on port ${PORT}`));
