import { strict as assert } from "node:assert";
import { request as httpRequest } from "node:http";
import fc from "fast-check";
import { test } from "vite-plus/test";
import { WebSocket } from "ws";
import { baseUrl, detail, hookDomain, ownerToken, requests, type Created } from "../helpers/hook";

const serverPort = new URL(baseUrl).port;
const runs = { numRuns: 20 };

type Outgoing = { host: string; path: string; method: string; headers: [string, string[]][]; body: Uint8Array; chunked: boolean };

function sendRaw(outgoing: Outgoing): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port: serverPort, path: outgoing.path, method: outgoing.method, setHost: false }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", reject);
    request.setHeader("Host", outgoing.host);
    for (const [name, values] of outgoing.headers) request.setHeader(name, values);
    if (outgoing.chunked) request.setHeader("Transfer-Encoding", "chunked");
    else request.setHeader("Content-Length", String(outgoing.body.byteLength));
    if (outgoing.chunked) {
      const middle = Math.floor(outgoing.body.byteLength / 2);
      for (const part of [outgoing.body.subarray(0, middle), outgoing.body.subarray(middle)]) {
        if (part.byteLength > 0) request.write(part);
      }
    } else if (outgoing.body.byteLength > 0) {
      request.write(outgoing.body);
    }
    request.end();
  });
}

function storedBytes(recorded: { body: string; bodyEncoding: string }): Buffer {
  return recorded.bodyEncoding === "base64" ? Buffer.from(recorded.body, "base64") : Buffer.from(recorded.body, "utf8");
}

const tokenCharacters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&'*+-.^_`|~".split("");
const token = fc.array(fc.constantFrom(...tokenCharacters), { minLength: 1, maxLength: 12 }).map((characters) => characters.join(""));
const headerName = token.map((name) => `x-${name}`);
const headerValue = fc.array(fc.constantFrom(..."abcXYZ019 =;,/\"'{}:".split("")), { minLength: 1, maxLength: 20 }).map((characters) => characters.join("").trim() || "v");
const workerMethods = [
  "ACL",
  "CHECKOUT",
  "COPY",
  "DELETE",
  "GET",
  "HEAD",
  "LOCK",
  "MERGE",
  "MKACTIVITY",
  "MKCOL",
  "MOVE",
  "NOTIFY",
  "PATCH",
  "POST",
  "PROPFIND",
  "PROPPATCH",
  "PUT",
  "QUERY",
  "REPORT",
  "SEARCH",
  "SUBSCRIBE",
  "UNLOCK",
  "UNSUBSCRIBE"
];
const method = fc.constantFrom(...workerMethods);
const segment = fc.array(fc.constantFrom(..."abcXYZ019-_.~".split("")), { minLength: 1, maxLength: 10 }).map((characters) => characters.join(""));
const path = fc.tuple(fc.array(segment, { maxLength: 4 }), fc.option(fc.tuple(segment, segment))).map(([segments, query]) => {
  const pathname = `/${segments.filter((part) => part !== "." && part !== "..").join("/")}`;
  return query ? `${pathname}?${query[0]}=${query[1]}` : pathname;
});

async function plainStatus(routeMethod: string, routePath: string, presented: string, usesProtocol: boolean): Promise<number> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (usesProtocol) headers["Sec-WebSocket-Protocol"] = `hook, ${presented}`;
  else headers.Authorization = `Bearer ${presented}`;
  return (await fetch(`${baseUrl}${routePath}`, { method: routeMethod, headers })).status;
}

function upgradeStatus(routePath: string, presented: string, usesProtocol: boolean): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = `${baseUrl.replace("http", "ws")}${routePath}`;
    const socket = usesProtocol ? new WebSocket(url, ["hook", presented]) : new WebSocket(url, { headers: { Authorization: `Bearer ${presented}` } });
    socket.on("unexpected-response", (_request, response) => {
      resolve(response.statusCode ?? 0);
      socket.terminate();
    });
    socket.on("open", () => {
      resolve(101);
      socket.close();
    });
    socket.on("error", (error) => {
      if (error.message.includes("Unexpected server response")) return;
      reject(error);
    });
  });
}

let createdHooks = 0;

async function createHook(name?: string): Promise<Created> {
  createdHooks += 1;
  const headers: Record<string, string> = { Accept: "application/json", "CF-Connecting-IP": `198.51.100.${createdHooks}` };
  if (name !== undefined) headers.Authorization = `Bearer ${ownerToken}`;
  const response = await fetch(`${baseUrl}/${name === undefined ? "" : `?name=${name}`}`, { method: "POST", headers });
  if (response.status !== 201) throw new Error(`create failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as Created;
}

let shared: Created | undefined;
async function sharedHook(): Promise<Created> {
  shared ??= await createHook();
  return shared;
}

test("any request is stored byte for byte: method, path, headers and body", async () => {
  const hook = await sharedHook();
  await fc.assert(
    fc.asyncProperty(
      method,
      path,
      fc.uniqueArray(fc.tuple(headerName, fc.array(headerValue, { minLength: 1, maxLength: 3 })), { maxLength: 5, selector: ([name]) => name.toLowerCase() }),
      fc.oneof(
        fc.uint8Array({ maxLength: 4096 }),
        fc.uint8Array({ maxLength: 64 }).map((bytes) => new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]))
      ),
      fc.boolean(),
      async (requestMethod, requestPath, headers, body, chunked) => {
        const sentBody = requestMethod === "GET" || requestMethod === "HEAD" ? new Uint8Array(0) : body;
        const reply = await sendRaw({ host: `${hook.name}.${hookDomain}`, path: requestPath, method: requestMethod, headers, body: sentBody, chunked });
        assert.equal(reply.status, 200);
        const [latest] = await requests(hook.name, hook.key);
        const recorded = await detail(hook.name, hook.key, latest.id);
        assert.equal(recorded.method, requestMethod);
        assert.equal(recorded.path, requestPath);
        assert.equal(recorded.size, sentBody.byteLength);
        assert.equal(recorded.truncated, false);
        assert.deepEqual(storedBytes(recorded), Buffer.from(sentBody));
        for (const [name, values] of headers) assert.equal(recorded.headers[name.toLowerCase()], values.join(", "));
      }
    ),
    { ...runs, examples: [["POST", "/bom", [], new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]), false]] }
  );
});

test("bodies over 1 MB keep their first 1 MB and report the full size", async () => {
  const hook = await sharedHook();
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1024 * 1024 - 2, max: 1024 * 1024 + 70_000 }), fc.integer({ min: 0, max: 255 }), fc.boolean(), async (length, seed, chunked) => {
      const body = Buffer.alloc(length);
      for (let index = 0; index < length; index += 1) body[index] = (index * 31 + seed) & 0xff;
      await sendRaw({ host: `${hook.name}.${hookDomain}`, path: "/large", method: "POST", headers: [], body, chunked });
      const [latest] = await requests(hook.name, hook.key);
      const recorded = await detail(hook.name, hook.key, latest.id);
      assert.equal(recorded.size, length);
      assert.equal(recorded.truncated, length > 1024 * 1024);
      assert.deepEqual(storedBytes(recorded), body.subarray(0, 1024 * 1024));
    }),
    { numRuns: 3 }
  );
});

test("a hook keeps only its latest 100 requests", async () => {
  const hook = await createHook();
  const total = 100 + Math.floor(Math.random() * 20) + 1;
  for (let sent = 0; sent < total; sent += 20) {
    const batch = Array.from({ length: Math.min(20, total - sent) }, () =>
      sendRaw({ host: `${hook.name}.${hookDomain}`, path: "/count", method: "POST", headers: [], body: new Uint8Array(0), chunked: false })
    );
    await Promise.all(batch);
  }
  const listed = (await (await fetch(`${baseUrl}/${hook.name}/requests?limit=100&after=0`, { headers: { Authorization: `Bearer ${hook.key}` } })).json()) as { id: number }[];
  assert.deepEqual(
    listed.map((summary) => summary.id),
    Array.from({ length: 100 }, (_, index) => total - index)
  );
  const dropped = await fetch(`${baseUrl}/${hook.name}/requests/${total - 100}`, { headers: { Authorization: `Bearer ${hook.key}` } });
  assert.equal(dropped.status, 404);
});

test("no credential but a hook's own key or the owner token reaches its requests", async () => {
  const hook = await createHook();
  const other = await createHook();
  await sendRaw({ host: `${hook.name}.${hookDomain}`, path: "/private", method: "POST", headers: [], body: new Uint8Array([1]), chunked: false });
  const credential = fc.oneof(
    fc.constant(other.key),
    fc.string({ maxLength: 40 }),
    fc.integer({ min: 0, max: hook.key.length - 1 }).map((cut) => hook.key.slice(0, cut)),
    fc.integer({ min: 0, max: hook.key.length - 1 }).map((index) => hook.key.slice(0, index) + (hook.key[index] === "A" ? "B" : "A") + hook.key.slice(index + 1)),
    fc.constant(`${hook.key}x`)
  );
  const route = fc.constantFrom(["GET", `/${hook.name}`], ["GET", `/${hook.name}/requests`], ["GET", `/${hook.name}/requests/1`], ["GET", `/${hook.name}/connect`], ["DELETE", `/${hook.name}`]);
  await fc.assert(
    fc.asyncProperty(credential, route, fc.constantFrom("bearer", "protocol"), async (presented, [routeMethod, routePath], carrier) => {
      const usesProtocol = carrier === "protocol" && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(presented) && presented !== "hook";
      const status = routePath.endsWith("/connect") ? await upgradeStatus(routePath, presented, usesProtocol) : await plainStatus(routeMethod, routePath, presented, usesProtocol);
      assert.equal(status, 401, `${routeMethod} ${routePath} with ${JSON.stringify(presented)}`);
    }),
    { numRuns: 40 }
  );
  const [still] = await requests(hook.name, hook.key);
  assert.equal(still.path, "/private");
});

test("hook hosts only ever record, whatever the path or host spelling", async () => {
  const hook = await sharedHook();
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom("", "/requests", "/connect", "/robots.txt", "/sitemap.xml", `/${hook.name}`, `/${hook.name}/requests`),
      path,
      fc.boolean(),
      fc.constantFrom("GET", "POST", "DELETE"),
      async (prefix, suffix, dotted, requestMethod) => {
        const host = `${hook.name}.${hookDomain}${dotted ? "." : ""}`;
        const requestPath = prefix + (suffix === "/" ? "" : suffix) || "/";
        const reply = await sendRaw({ host, path: requestPath, method: requestMethod, headers: [["Authorization", [`Bearer ${hook.key}`]]], body: new Uint8Array(0), chunked: false });
        assert.equal(reply.status, 200, `${requestMethod} ${host}${requestPath}`);
        assert.equal(reply.text, "ok\n");
        const [latest] = await requests(hook.name, hook.key);
        assert.equal(latest.method, requestMethod);
        assert.equal(latest.path, requestPath);
      }
    ),
    runs
  );
});

test("the viewer page only renders for existing hooks, and never lets other names into its script", async () => {
  const reserved = ["www", "mail", "hook", "api", "admin", "smtp", "mx", "ftp"];
  const valid = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/).filter((name) => !reserved.includes(name));
  const invalid = fc.string({ minLength: 1, maxLength: 40 }).filter((name) => !/^[a-z0-9-]*$/.test(name) && !name.includes("\\") && name !== "." && name !== "..");
  const invalidExamples = ["</script><script>alert(1)</script>", "$'", "$&", "</SCRIPT>", "<!--<script>", "UPPER", "a.b", "x".repeat(33)].map((name) => [name] as [string]);
  await fc.assert(
    fc.asyncProperty(valid, async (name) => {
      await createHook(name);
      const response = await fetch(`${baseUrl}/${name}`, { headers: { Accept: "text/html" } });
      assert.equal(response.status, 200, name);
      assert.ok((await response.text()).includes(`const name = "${name}"`), name);
    }),
    { numRuns: 20 }
  );
  await fc.assert(
    fc.asyncProperty(invalid, async (name) => {
      const response = await fetch(`${baseUrl}/${encodeURIComponent(name)}`, { headers: { Accept: "text/html" } });
      assert.equal(response.status, 404, name);
      assert.ok(!/<script/i.test(await response.text()), name);
    }),
    { numRuns: 40, examples: invalidExamples }
  );
});

test("hook names use the name alphabet and never repeat", async () => {
  const names = new Set<string>();
  for (let index = 0; index < 15; index += 1) {
    const created = await createHook();
    assert.match(created.name, /^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/);
    assert.ok(!names.has(created.name));
    names.add(created.name);
    assert.ok(Buffer.from(created.key, "base64url").byteLength >= 18);
  }
});
