import { strict as assert } from "node:assert";
import { test } from "vite-plus/test";
import { baseUrl, createHook } from "../helpers/hook";

test("browsers get the homepage and curl gets usage text", async () => {
  const page = await fetch(baseUrl, { headers: { Accept: "text/html" } });
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  const html = await page.text();
  assert.match(html, /<h1>Capture, inspect and replay webhooks to localhost\.<\/h1>/);
  assert.match(html, /<p hidden id="automation">Agents and scripts:/);
  assert.ok(html.indexOf("hook --to 3000") < html.indexOf("<details>"), "everyday commands come before the hidden details");
  assert.ok(html.indexOf("curl -X POST") > html.indexOf("<details>"), "the curl API sits inside More options");

  const text = await (await fetch(baseUrl)).text();
  assert.match(text, /^hook: Capture, inspect and replay webhooks to localhost\.\n\nAgents and scripts:/);
  assert.match(text, /hook replay stripe --to 3000/);

  const preferred = await fetch(baseUrl, { headers: { Accept: "text/markdown, text/html;q=0.9" } });
  assert.equal(await preferred.text(), text);
  assert.equal(await (await fetch(`${baseUrl}/llms.txt`, { headers: { Accept: "text/html" } })).text(), text);
});

test("a page for a name nobody hooked says so and links the guide", async () => {
  const page = await fetch(`${baseUrl}/docs`, { headers: { Accept: "text/html" } });
  assert.equal(page.status, 404);
  assert.match(await page.text(), /Nothing is hooked here\. <a href="\/llms\.txt">/);
});

test("a hook's watch link opens a live viewer page", async () => {
  const hook = await createHook();
  const page = await fetch(`${baseUrl}/${hook.name}`, { headers: { Accept: "text/html" } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, new RegExp(`https://${hook.name}\\.hook\\.test`));
  assert.match(html, /new WebSocket/);
});

test("a viewer link with an invalid hook name never reaches the page script", async () => {
  const names = ["</script><script>alert(document.domain)</script>", "$'", "UPPER", "a.b", "x".repeat(33)];
  for (const name of names) {
    const page = await fetch(`${baseUrl}/${encodeURIComponent(name)}`, { headers: { Accept: "text/html" } });
    assert.equal(page.status, 404, name);
    const html = await page.text();
    assert.ok(!html.includes("<script>"), name);
  }
});
