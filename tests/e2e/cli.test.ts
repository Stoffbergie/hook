import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vite-plus/test";
import {
  baseUrl,
  createHook,
  detail,
  freePort,
  newHome,
  ownerToken,
  printed,
  requests,
  runCli,
  send,
  spawnCli,
  startCatching,
  startLocal,
  startUnreliableHook,
  startWatching,
  uniqueName
} from "../helpers/hook";

test("hook on its own gives a URL and prints each request as it arrives", async () => {
  const cli = await startCatching([]);
  try {
    const reply = await send(cli.name, "/github", { method: "POST", body: "{}" });
    assert.equal(reply.text, "ok\n");
    await printed(cli, /POST\s+\/github\s+2 B/);
  } finally {
    cli.stop();
  }
});

test("hook --to delivers each webhook to localhost as it arrives", async () => {
  const local = await startLocal();
  const cli = await startCatching(["--to", String(local.port)]);
  try {
    assert.match(cli.output(), new RegExp(`→ localhost:${local.port}`));
    await send(cli.name, "/stripe?attempt=1", { method: "POST", headers: { "stripe-signature": "t=1,v1=abc", "content-type": "application/json" }, body: '{"id":"evt_1"}' });
    await send(cli.name, "/fail", { method: "POST", body: "second" });
    await printed(cli, /POST\s+200\s+\/stripe\?attempt=1/);
    await printed(cli, /POST\s+500\s+\/fail/);

    const [first, second] = local.received;
    assert.equal(first.url, "/stripe?attempt=1");
    assert.equal(first.body, '{"id":"evt_1"}');
    assert.equal(first.headers["stripe-signature"], "t=1,v1=abc");
    assert.equal(first.headers["content-type"], "application/json");
    assert.equal(second.body, "second");
  } finally {
    cli.stop();
    await local.close();
  }
});

test("hook --to delivers header values that are not ASCII", async () => {
  const local = await startLocal();
  const cli = await startCatching(["--to", String(local.port)]);
  try {
    const utf8 = "café ✓";
    await send(cli.name, "/unicode", { method: "POST", headers: { "x-name": Buffer.from(utf8).toString("latin1") }, body: "{}" });
    await printed(cli, /POST\s+200\s+\/unicode/);
    const [summary] = await requests(cli.name, ownerToken);
    const recorded = await detail(cli.name, ownerToken, summary.id);
    const [delivered] = local.received;
    assert.equal(Buffer.from(String(delivered.headers["x-name"]), "latin1").toString("utf8"), recorded.headers["x-name"]);
  } finally {
    cli.stop();
    await local.close();
  }
});

test("a webhook missed while the local server was down can be replayed", async () => {
  const port = await freePort();
  const home = newHome();
  const cli = await startCatching(["--to", String(port)], { home });
  try {
    await send(cli.name, "/missed", { method: "POST", body: "late" });
    await printed(cli, new RegExp(`nothing answered on localhost[\\s\\S]*hook replay ${cli.name} 1 --to localhost:${port}`));
    assert.doesNotMatch(cli.output(), /#/, "a log file never gets the watch link, which ends in the key");
    assert.equal(cli.process.exitCode, null, "hook keeps catching after a failed delivery");

    const local = await startLocal(port);
    try {
      await send(cli.name, "/next", { method: "POST", body: "on time" });
      await printed(cli, /POST\s+200\s+\/next/);
      const replay = await runCli(["replay", cli.name, "1", "--to", String(port)], { home });
      assert.equal(replay.code, 0, replay.output);
      assert.deepEqual(
        local.received.map((request) => request.body),
        ["on time", "late"]
      );
    } finally {
      await local.close();
    }
  } finally {
    cli.stop();
  }
});

test.each(['{"id":"evt_2"}', '\uFEFF{"id":"evt_2"}'])("replay preserves the latest captured webhook body (%j)", async (body) => {
  const hook = await createHook();
  await send(hook.name, "/old", { method: "POST", body: "old" });
  await send(hook.name, "/stripe", { method: "POST", headers: { "stripe-signature": "t=2,v1=def" }, body });
  const local = await startLocal();
  try {
    const result = await runCli(["replay", hook.watch, "--to", String(local.port)]);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /POST\s+200\s+\/stripe/);
    assert.equal(local.received.length, 1);
    assert.equal(local.received[0].body, body);
    assert.equal(local.received[0].headers["stripe-signature"], "t=2,v1=def");
  } finally {
    await local.close();
  }
});

test("hook watch picks up an existing hook and delivers only new webhooks", async () => {
  const hook = await createHook();
  await send(hook.name, "/before", { method: "POST", body: "before" });
  const local = await startLocal();
  const cli = await startWatching(["watch", hook.watch, "--to", String(local.port)]);
  try {
    await send(hook.name, "/after", { method: "POST", body: "after" });
    await printed(cli, /POST\s+200\s+\/after/);
    assert.match(cli.output(), /Skipping what arrived before now, up to request 1\./);
    assert.deepEqual(
      local.received.map((request) => request.url),
      ["/after"]
    );
  } finally {
    cli.stop();
    await local.close();
  }
});

test("hook watch delivers every request that arrives while it is starting", async () => {
  const hook = await createHook();
  await send(hook.name, "/1", { method: "POST" });
  const local = await startLocal();
  const watching = startWatching(["watch", hook.watch, "--to", String(local.port)]);
  for (let id = 2; id <= 40; id += 1) await send(hook.name, `/${id}`, { method: "POST" });
  const cli = await watching;
  try {
    await send(hook.name, "/41", { method: "POST" });
    await printed(cli, /\/41 /);
    const skipped = Number(cli.output().match(/up to request (\d+)\./)?.[1]);
    const expected = Array.from({ length: 41 - skipped }, (_, index) => `/${skipped + 1 + index}`);
    assert.deepEqual(
      local.received.map((request) => request.url),
      expected
    );
  } finally {
    cli.stop();
    await local.close();
  }
});

test("hook remembers its hooks so ls and rm work by name", async () => {
  const home = newHome();
  const name = uniqueName("stripe");
  const cli = await startCatching(["--name", name], { token: ownerToken, home });
  cli.stop();

  const listed = await runCli(["ls"], { home });
  assert.match(listed.output, new RegExp(`${name}\\s+https://${name}\\.`));

  const removed = await runCli(["rm", name], { home });
  assert.equal(removed.code, 0, removed.output);
  assert.equal((await send(name, "/")).status, 404);
  assert.doesNotMatch((await runCli(["ls"], { home })).output, new RegExp(name));
});

test("choosing a name without the owner token is refused with a hint", async () => {
  const result = await runCli(["--name", "mine"]);
  assert.equal(result.code, 1);
  assert.match(result.output, /owner token/);
});

test("hook requests and hook show read back what a hook recorded", async () => {
  const hook = await createHook();
  await send(hook.name, "/first", { method: "POST", headers: { "x-order": "1" }, body: " exact\r\n" });
  await send(hook.name, "/second", { method: "PUT", body: "two" });

  const listed = await runCli(["requests", hook.watch]);
  assert.match(listed.output, /^1\s+POST\s+\/first 8 B .*\n2\s+PUT\s+\/second 3 B /);

  const exported = JSON.parse((await runCli(["requests", hook.watch, "--json"])).output) as { path: string; body: string }[];
  assert.deepEqual(
    exported.map((request) => [request.path, request.body]),
    [
      ["/first", " exact\r\n"],
      ["/second", "two"]
    ]
  );

  const quiet = await createHook();
  assert.equal((await runCli(["requests", quiet.watch, "--json"])).output, "[]\n");

  assert.match((await runCli(["show", hook.watch, "1"])).output, /^POST \/first\n[\s\S]*x-order: 1\n[\s\S]*\n exact\r\n$/);
  assert.equal((await runCli(["show", hook.watch, "1", "--body"])).output, " exact\r\n");
  assert.equal((await runCli(["show", hook.watch, "--body"])).output, "two");

  await send(hook.name, "/large", { method: "POST", body: "x".repeat(1_500_000) });
  assert.match((await runCli(["requests", hook.watch])).output, /^3\s+POST\s+\/large 1\.4 MB \(first 1 MB kept\) /m);

  const cut = spawnCli(["show", hook.watch, "3"]);
  cut.process.stdout?.once("data", () => cut.process.stdout?.destroy());
  assert.equal(await new Promise((resolve) => cut.process.on("exit", resolve)), 0);
  assert.doesNotMatch(cut.output(), /Broken pipe/);
});

test("one request is readable at /<name>/<id> as well as /<name>/requests/<id>", async () => {
  const hook = await createHook();
  await send(hook.name, "/pay", { method: "POST", body: "{}" });
  const headers = { Authorization: `Bearer ${hook.key}` };
  const short = await fetch(`${baseUrl}/${hook.name}/1`, { headers });
  assert.deepEqual(await short.json(), await detail(hook.name, hook.key, 1));
  assert.equal((await fetch(`${baseUrl}/${hook.name}/1`)).status, 401);
});

test("hook new gives a URL and exits, and the hook keeps recording", async () => {
  const home = newHome();
  const created = await runCli(["new"], { home });
  assert.equal(created.code, 0, created.output);
  const name = new URL(created.output.split("\n")[0]).hostname.split(".")[0];
  await send(name, "/later", { method: "POST", body: "{}" });
  assert.match((await runCli(["requests", name], { home })).output, /POST\s+\/later/);
});

test("hook wait prints the id of the request a script needs, or fails in time", async () => {
  const hook = await createHook();
  await send(hook.name, "/build/started", { method: "POST" });
  const waiting = runCli(["wait", hook.watch, "--path", "/build/finished", "--timeout", "20"]);
  await send(hook.name, "/build/finished?attempt=1", { method: "POST", body: "{}" });
  assert.deepEqual(await waiting, { code: 0, output: "2\n" });

  const missed = await runCli(["wait", hook.watch, "--path", "/never", "--timeout", "1"]);
  assert.equal(missed.code, 1);
  assert.match(missed.output, /nothing arrived at \/never within 1s/);
});

test("hook wait keeps waiting while hook is unreachable, and says so if it never recovers", async () => {
  const created = await createHook();
  await send(created.name, "/done", { method: "POST" });
  const recovering = await startUnreliableHook(2);
  const down = await startUnreliableHook(Infinity);
  try {
    assert.deepEqual(await runCli(["wait", created.watch, "--path", "/done", "--timeout", "15"], { url: recovering.url }), { code: 0, output: "1\n" });
    const missed = await runCli(["wait", created.watch, "--timeout", "3"], { url: down.url });
    assert.deepEqual(missed, { code: 1, output: "hook: gave up after 3s: Too many requests. Try again in a minute. (429)\n" });
    const refused = await runCli(["wait", `${created.name}#wrong`, "--timeout", "15"]);
    assert.equal(refused.code, 1);
    assert.match(refused.output, /\(401\)/);
  } finally {
    await recovering.close();
    await down.close();
  }
});

test("hook rm deletes several hooks and clears one that is already gone from the server", async () => {
  const home = newHome();
  const create = async () => new URL((await runCli(["new"], { home })).output.split("\n")[0]).hostname.split(".")[0];
  const [gone, live] = [await create(), await create()];
  const { hooks } = JSON.parse(readFileSync(join(home, "hook/config.json"), "utf8")) as { hooks: Record<string, { key: string }> };
  await fetch(`${baseUrl}/${gone}`, { method: "DELETE", headers: { Authorization: `Bearer ${hooks[gone].key}` } });

  const removed = await runCli(["rm", gone, live], { home });
  assert.equal(removed.code, 0, removed.output);
  assert.equal(removed.output, `${gone} was already gone\ndeleted ${live}\n`);
  assert.equal((await runCli(["ls"], { home })).output, "");
});

test("hooks created at the same time are all remembered", async () => {
  const home = newHome();
  const created = await Promise.all(Array.from({ length: 4 }, () => runCli(["new"], { home })));
  const urls = created.map((result) => result.output.split("\n")[0]);
  const listed = (await runCli(["ls"], { home })).output;
  for (const url of urls) assert.ok(listed.includes(url), `${url} missing from:\n${listed}`);
});

test("hook --to stops once nothing reads its output, and does not deliver twice", async () => {
  const local = await startLocal();
  const cli = await startCatching(["--to", String(local.port)]);
  try {
    const exited = new Promise((resolve) => cli.process.on("exit", resolve));
    cli.process.stdout?.destroy();
    await send(cli.name, "/once", { method: "POST", body: "{}" });
    assert.equal(await exited, 0);
    assert.equal(local.received.length, 1);
  } finally {
    cli.stop();
    await local.close();
  }
});
