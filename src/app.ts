import type { Context } from "hono";
import { HonoBase as Hono } from "hono/hono-base";
import { TrieRouter } from "hono/router/trie-router";
import type { Hook, HookMeta, RequestSummary } from "./hook";
import type { Env } from "./env";
import { installScript } from "./install";
import { randomName, validName } from "./names";
import { guideText, homePage, notFoundPage, viewerPage } from "./pages";

type AppContext = Context<{ Bindings: Env }>;
type Access = { meta: HookMeta; stub: DurableObjectStub<Hook> } | { response: Response };

export const app = new Hono<{ Bindings: Env }>({ router: new TrieRouter() });

app.use("*", async (c, next) => {
  await next();
  if (c.res.status !== 101) c.res.headers.set("Cache-Control", "no-store");
});

app.onError((error) => {
  console.error(error);
  return text("Something went wrong\n", 500);
});

app.get("/", (c) => {
  const origin = new URL(c.req.url).origin;
  if (wantsHtml(c.req.raw.headers)) return c.html(homePage(origin, c.env.HOOK_DOMAIN));
  return text(guideText(origin, c.env.HOOK_DOMAIN));
});

app.get("/llms.txt", (c) => text(guideText(new URL(c.req.url).origin, c.env.HOOK_DOMAIN)));

app.get("/install.sh", () => text(installScript));

app.get("/robots.txt", (c) => text(`User-agent: *\nAllow: /\nSitemap: ${new URL(c.req.url).origin}/sitemap.xml\n`));

app.get("/sitemap.xml", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url></urlset>`, 200, {
    "Content-Type": "application/xml; charset=utf-8"
  });
});

app.post("/", async (c) => {
  if (!(await allowed(c, c.env.CREATES))) return tooMany();
  const owner = isOwner(c, credential(c));
  const requested = c.req.query("name");
  if (requested !== undefined && !owner) return text("Choosing a name needs the owner token. Leave out ?name= to get a random one.\n", 403);
  if (requested !== undefined && !validName(requested)) return text("Names use 1-32 lowercase letters, digits and dashes\n", 400);

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const name = requested ?? randomName();
    const meta = await c.env.HOOKS.getByName(name).create(name, owner);
    if (meta) return created(c, meta);
    if (requested !== undefined) return text("That name is taken\n", 409);
  }
  throw new Error("Could not allocate a hook name");
});

app.get("/:name", async (c) => {
  if (wantsHtml(c.req.raw.headers) && !c.req.header("authorization")) {
    if (!(await allowed(c, c.env.LOOKUPS))) return tooMany();
    const name = c.req.param("name");
    const exists = validName(name) && (await c.env.HOOKS.getByName(name).meta());
    if (!exists) return c.html(notFoundPage(), 404);
    return c.html(viewerPage(name, c.env.HOOK_DOMAIN));
  }
  const access = await authorize(c);
  if ("response" in access) return access.response;
  const { meta, stub } = access;
  const { expiresAt, requests } = await stub.overview();
  return Response.json({
    name: meta.name,
    url: hookUrl(meta.name, c.env.HOOK_DOMAIN),
    owned: meta.owned,
    expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    requests
  });
});

app.delete("/:name", async (c) => {
  const access = await authorize(c);
  if ("response" in access) return access.response;
  await access.stub.remove();
  return text("deleted\n");
});

app.get("/:name/requests", async (c) => {
  const access = await authorize(c);
  if ("response" in access) return access.response;
  const after = Number.parseInt(c.req.query("after") ?? "0", 10) || 0;
  const limit = Math.min(Math.max(Number.parseInt(c.req.query("limit") ?? "100", 10) || 100, 1), 100);
  const summaries = await access.stub.list(after, limit);
  if (c.req.query("bodies") !== "true") return Response.json(summaries);
  const chunks = requestsWithBodies(access.stub, summaries);
  const body = new ReadableStream<string>({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    }
  }).pipeThrough(new TextEncoderStream());
  return new Response(body, { headers: { "Content-Type": "application/json" } });
});

app.on("GET", ["/:name/requests/:id", "/:name/:id{[0-9]+}"], async (c) => {
  const access = await authorize(c);
  if ("response" in access) return access.response;
  const detail = await access.stub.detail(Number.parseInt(c.req.param("id"), 10) || 0);
  if (!detail) return text("No such request\n", 404);
  return Response.json(detail);
});

app.get("/:name/connect", async (c) => {
  const access = await authorize(c);
  if ("response" in access) return access.response;
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return text("Connect with a WebSocket\n", 426);
  return access.stub.fetch(new Request("https://hook.internal/connect", c.req.raw));
});

app.notFound((c) => (wantsHtml(c.req.raw.headers) ? c.html(notFoundPage(), 404) : text(`Not found. How to use hook: ${guideUrl(c)}\n`, 404)));

async function* requestsWithBodies(stub: DurableObjectStub<Hook>, summaries: RequestSummary[]): AsyncGenerator<string> {
  let separator = "";
  yield "[";
  for (const { id } of summaries) {
    const detail = await stub.detail(id);
    if (!detail) continue;
    yield separator + JSON.stringify(detail);
    separator = ",";
  }
  yield "]";
}

async function authorize(c: AppContext): Promise<Access> {
  if (!(await allowed(c, c.env.LOOKUPS))) return { response: tooMany() };
  const name = c.req.param("name") ?? "";
  const missing = () => text(`No such hook. Hooks expire 7 days after their last request. How to use hook: ${guideUrl(c)}\n`, 404);
  if (!validName(name)) return { response: missing() };
  const stub = c.env.HOOKS.getByName(name);
  const meta = await stub.meta();
  if (!meta) return { response: missing() };
  const key = credential(c);
  if (!isOwner(c, key) && (!key || !same(key, meta.key))) {
    return { response: text(`This hook needs its key. Send it as Authorization: Bearer <key>. The key is the part after # in the watch link. How to use hook: ${guideUrl(c)}\n`, 401) };
  }
  return { meta, stub };
}

function created(c: AppContext, meta: HookMeta): Response {
  const url = hookUrl(meta.name, c.env.HOOK_DOMAIN);
  const watch = `${new URL(c.req.url).origin}/${meta.name}#${meta.key}`;
  const headers = { "X-Hook-Name": meta.name, "X-Hook-Key": meta.key, "X-Hook-Watch": watch };
  if (c.req.header("accept")?.includes("application/json")) {
    return Response.json({ name: meta.name, url, key: meta.key, watch, owned: meta.owned }, { status: 201, headers });
  }
  return text(`${url}\n`, 201, headers);
}

function credential(c: AppContext): string | null {
  const authorization = c.req.header("authorization");
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7).trim();
  const protocols = (c.req.header("sec-websocket-protocol") ?? "").split(",").map((value) => value.trim());
  if (protocols[0] === "hook" && protocols[1]) return protocols[1];
  return null;
}

function isOwner(c: AppContext, presented: string | null): boolean {
  const token = c.env.HOOK_TOKEN;
  return Boolean(token && presented && same(presented, token));
}

const credentialEncoder = new TextEncoder();

function same(a: string, b: string): boolean {
  const left = credentialEncoder.encode(a);
  const right = credentialEncoder.encode(b);
  return left.byteLength === right.byteLength && crypto.subtle.timingSafeEqual(left, right);
}

function guideUrl(c: AppContext): string {
  return `${new URL(c.req.url).origin}/llms.txt`;
}

async function allowed(c: AppContext, limiter: RateLimit): Promise<boolean> {
  const address = c.req.header("cf-connecting-ip");
  if (!address) return true;
  return (await limiter.limit({ key: limitKey(address) })).success;
}

function limitKey(address: string): string {
  if (!address.includes(":")) return address;
  const [head, tail] = address.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const zeroGroups = tail === undefined ? [] : Array.from({ length: Math.max(8 - headGroups.length - tailGroups.length, 0) }, () => "0");
  const networkGroups = [...headGroups, ...zeroGroups, ...tailGroups].slice(0, 4);
  return `${networkGroups.map((group) => Number.parseInt(group, 16).toString(16)).join(":")}::/64`;
}

function hookUrl(name: string, domain: string): string {
  return `https://${name}.${domain}`;
}

function wantsHtml(headers: Headers): boolean {
  const crawler = /WhatsApp|facebookexternalhit|Facebot|meta-externalagent|Twitterbot|LinkedInBot|Slackbot|Discordbot|TelegramBot|Googlebot|bingbot/i;
  const accept = headers.get("accept") ?? "";
  if (accept.includes("text/markdown")) return false;
  return accept.includes("text/html") || crawler.test(headers.get("user-agent") ?? "");
}

function tooMany(): Response {
  return text("Too many requests. Try again in a minute.\n", 429, { "Retry-After": "60" });
}

const textHeaders = new Headers({ "Content-Type": "text/plain; charset=utf-8" });

function text(body: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(body, { status, headers: headers ? { "Content-Type": "text/plain; charset=utf-8", ...headers } : textHeaders });
}
