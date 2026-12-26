const SOURCE_URL = "https://github.com/Stoffbergie/hook";
const TAGLINE = "Capture, inspect and replay webhooks to localhost.";

const STYLE = `
:root{--bg:#fafafa;--fg:#171717;--muted:#737373;--line:#e5e5e5;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--fg:#ededed;--muted:#8f8f8f;--line:#262626}}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--bg);color:var(--fg);font:14px/1.7 ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;-webkit-text-size-adjust:100%}
body{max-width:52rem;margin:0 auto;padding:14vh 1.5rem 6rem}
a{color:inherit;text-decoration-color:var(--muted);text-underline-offset:3px}
header{margin-bottom:3.5rem;display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.5rem 1.5rem}
header .brand{display:flex;align-items:baseline;gap:.5rem;color:var(--muted);white-space:nowrap}
header .brand a{text-decoration:none}
header .brand .current{color:var(--fg);font-weight:600}
header nav{color:var(--muted);white-space:nowrap}
h1{font-size:1rem;font-weight:600;overflow-wrap:anywhere}
h2{margin:3rem 0 .75rem;color:var(--muted);font-size:.75rem;font-weight:400;letter-spacing:.08em;text-transform:uppercase}
p{color:var(--muted)}
dt,code{font:inherit;overflow-wrap:anywhere;user-select:all}
footer{margin-top:4rem}
.commands{display:grid;grid-template-columns:minmax(0,1fr) 14.5rem;gap:.8rem 2rem}
.commands dd{margin:0;color:var(--muted)}
details{margin-top:2.5rem}
summary{color:var(--muted);cursor:pointer}
details p{margin-top:2rem}
.log{margin-top:2rem;border-top:1px solid var(--line)}
.row{display:grid;grid-template-columns:8ch 10ch minmax(0,1fr) 9ch;gap:1rem;padding:.35rem 0;border-bottom:1px solid var(--line);cursor:pointer;width:100%;background:none;border-left:0;border-right:0;border-top:0;color:inherit;font:inherit;text-align:left}
.row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row span:nth-child(4){text-align:right}
.row .dim,.dim{color:var(--muted)}
pre{margin:.5rem 0 1rem;padding:.75rem 0;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--fg)}
@media(max-width:600px){.commands{grid-template-columns:1fr;gap:0}.commands dd{margin-bottom:1rem}.row{grid-template-columns:10ch minmax(0,1fr) 9ch}.row span:nth-child(1){display:none}}
:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
`;

type Row = [command: string, label: string, description: string];
type Section = { title: string; rows: Row[] };

const AUTOMATION_GUIDANCE =
  "Agents and scripts: hook new prints a URL and exits, hook wait, hook requests and hook show read what arrived, and hook watch delivers to a local server. Without the CLI, use the HTTP API below. Never print, log or share a hook key, a watch link (it ends in the key) or the owner token. Resend captured requests with hook replay instead of rebuilding them. Delete the hooks you created when the task is done.";

function usage(origin: string, domain: string): Section[] {
  return [
    {
      title: "Install",
      rows: [
        ["brew install stoffbergie/tap/hook", "With Homebrew", "With Homebrew, on macOS or Linux."],
        [
          `curl -fsSL ${origin}/install.sh | sh`,
          "Without Homebrew",
          "Install the macOS or Linux build into ~/.local/bin, checksum verified. For another folder, end the command with | HOOK_INSTALL_DIR=./bin sh."
        ]
      ]
    },
    {
      title: "Use",
      rows: [
        ["hook", "Get a URL", `Create a URL on ${domain} that records every request sent to it and replies ok, and print each request as it arrives. Runs until stopped.`],
        ["hook --to 3000", "Deliver to localhost", "Also send each request to localhost:3000 as it arrives, unchanged. Your server's reply is printed here; the sender always gets ok."],
        ["hook replay stripe --to 3000", "Replay a webhook", "Send the latest recorded request to a local port again, unchanged. Useful after your server was down."],
        ["hook ls", "Your hooks", "List the hooks created here. Their keys are saved, so commands take just the name."],
        ["hook rm stripe", "Delete a hook", "Remove a hook and everything it recorded. Takes several names."]
      ]
    },
    {
      title: "More",
      rows: [
        ["hook new", "Get a URL and exit", "Print a new URL and exit. The hook keeps recording."],
        ["hook requests stripe", "List what arrived", "List every recorded request with its id, oldest first. Add --json for an array with full headers and bodies."],
        ["hook wait stripe --path /paid --timeout 60", "Wait for one", "Wait for a request to that path and print its id, for scripts. Exit 1 on timeout."],
        ["hook show stripe 12", "Read one request", "Print request 12 with its headers and body. Add --body for only the exact body bytes, or --json. Without an id it shows the latest."],
        ["hook watch stripe --to 3000", "Pick up later", "Watch a hook created earlier and, with --to, deliver new requests to a local port. Runs until stopped, so start it in the background."],
        ["hook replay stripe 12 15 --to http://localhost:8080", "Replay chosen requests", "Replay requests by id, in order, to a local port or any URL."],
        ["hook --name stripe", "Pick the URL", `Use a fixed URL like stripe.${domain}. Needs the owner token.`],
        ["hook config --token <token>", "Set the owner token", "Save the owner token on this machine."]
      ]
    },
    {
      title: "HTTP API",
      rows: [
        [
          `curl -X POST -H 'Accept: application/json' ${origin}`,
          "Get a URL",
          "Create a hook: {name, url, key, watch, owned}. Keep the key; it reads and deletes the hook. owned is true when made with the owner token."
        ],
        [
          `curl https://<name>.${domain}/stripe -d '{"paid":true}'`,
          "Send it a webhook",
          "Any method, path, header and body is recorded. A body over 1 MB is cut to its first 1 MB and marked truncated."
        ],
        [
          `curl -H 'Authorization: Bearer <key>' ${origin}/<name>`,
          "See what arrived",
          `{name, url, owned, expiresAt, requests: [{id, at, method, path, size, truncated}]} with every kept request, newest first, without bodies. If someone sent you a watch link, it is ${origin}/<name>#<key>.`
        ],
        [
          `curl -H 'Authorization: Bearer <key>' '${origin}/<name>/requests?after=<id>'`,
          "Poll for new ones",
          "All requests with a higher id, newest first, as an array of the same summaries, never paged. Poll this to wait for a webhook. Add &bodies=true for full requests as below."
        ],
        [
          `curl -H 'Authorization: Bearer <key>' ${origin}/<name>/requests/<id>`,
          "Read one request",
          "{id, at, method, path, size, headers, truncated, body, bodyEncoding}. path includes the query. Header names are lowercase. bodyEncoding is utf8, or base64 for binary."
        ],
        [`curl -X DELETE -H 'Authorization: Bearer <key>' ${origin}/<name>`, "Delete a hook", "Remove the hook."]
      ]
    }
  ];
}

const LIMITS =
  "Hooks last 7 days after their last request or watcher; reading does not extend that. Each keeps only its latest 100 requests; ids count up from 1 and older ones return 404. Up to 30 new hooks and 300 reads a minute per address. Errors are plain text: 401 missing key, 403 owner only, 404 unknown hook, 429 too many requests.";

export function guideText(origin: string, domain: string): string {
  const lines = [`hook: ${TAGLINE}`, "", AUTOMATION_GUIDANCE, ""];
  for (const section of usage(origin, domain)) {
    lines.push(section.title.toUpperCase());
    for (const [command, , description] of section.rows) lines.push(`  ${command}  # ${description}`);
    lines.push("");
  }
  lines.push(LIMITS, "");
  return lines.join("\n");
}

export function homePage(origin: string, domain: string): string {
  const sections = usage(origin, domain).map((section) => {
    const rows = section.rows.map(([command, label, description]) => `<dt>${escapeHtml(command)}</dt><dd>${escapeHtml(label)}<span hidden> ${escapeHtml(description)}</span></dd>`).join("");
    return `<h2>${section.title}</h2><dl class="commands">${rows}</dl>`;
  });
  return layout(
    `hook · ${TAGLINE}`,
    `<h1>${TAGLINE}</h1>
<p hidden id="automation">${escapeHtml(AUTOMATION_GUIDANCE)}</p>
${sections.slice(0, 2).join("")}
<details><summary>More options</summary>${sections.slice(2).join("")}<p>${escapeHtml(LIMITS)}</p></details>
<footer><p><a href="${SOURCE_URL}">Source</a> · <a href="/llms.txt">Agent guide</a></p></footer>
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: "hook", url: `${origin}/`, description: TAGLINE })}</script>`,
    {
      description: TAGLINE,
      url: `${origin}/`,
      image: `${origin}/social/hook.png`,
      index: true
    }
  );
}

export function viewerPage(name: string, domain: string): string {
  const url = `https://${name}.${domain}`;
  return layout(
    `${name} · hook`,
    `<h1>${escapeHtml(url)}</h1>
<p id="state">Connecting…</p>
<div class="log" id="log"></div>
<script>${VIEWER_SCRIPT.replace("__NAME__", JSON.stringify(name))}</script>`,
    { description: "Requests to a hook, live." }
  );
}

export function notFoundPage(): string {
  return layout("Not found · hook", `<h1>Not found</h1>\n<p>Nothing is hooked here. <a href="/llms.txt">How to use hook</a></p>`, { description: "Nothing is hooked here." });
}

const VIEWER_SCRIPT = `
const name = __NAME__
const key = location.hash.slice(1)
const state = document.getElementById("state")
const log = document.getElementById("log")
const rows = new Map()
let newestId = 0
let oldestId = 0
const size = (bytes) => bytes < 1024 ? bytes + " B" : bytes < 1048576 ? (bytes / 1024).toFixed(1) + " KB" : (bytes / 1048576).toFixed(1) + " MB"
const time = (iso, formatter) => {
  if (formatter && typeof iso === "string") {
    const timestamp = Date.parse(iso)
    if (!Number.isNaN(timestamp)) return formatter.format(timestamp)
  }
  const date = new Date(iso)
  if (formatter && !Number.isNaN(date.getTime())) return formatter.format(date)
  return date.toLocaleTimeString([], { hour12: false })
}
const render = (request, formatter) => {
  let row = rows.get(request.id)
  if (!row) {
    row = document.createElement("button")
    row.className = "row"
    row.setAttribute("aria-expanded", "false")
    row.innerHTML = "<span class=dim></span><span></span><span></span><span class=dim></span>"
    row.addEventListener("click", () => toggle(request.id, row))
    rows.set(request.id, row)
    if (request.id > newestId) {
      log.prepend(row)
      newestId = request.id
    } else if (request.id < oldestId) {
      log.append(row)
    } else {
      let nextId = 0
      let nextRow = null
      for (const [id, candidate] of rows) {
        if (id < request.id && id > nextId) {
          nextId = id
          nextRow = candidate
        }
      }
      log.insertBefore(row, nextRow)
    }
    if (!oldestId || request.id < oldestId) oldestId = request.id
  }
  const cells = row.children
  cells[0].textContent = time(request.at, formatter)
  cells[1].textContent = request.method
  cells[2].textContent = request.path
  cells[3].textContent = size(request.size)
}
const renderAll = (requests) => {
  if (!requests.length) return
  const formatter = new Intl.DateTimeFormat([], { hour: "numeric", minute: "numeric", second: "numeric", hour12: false })
  requests.forEach((request) => render(request, formatter))
}
const toggle = async (id, row) => {
  const open = row.nextElementSibling
  if (open && open.tagName === "PRE") {
    row.setAttribute("aria-expanded", "false")
    return open.remove()
  }
  const pre = document.createElement("pre")
  pre.textContent = "Loading…"
  row.after(pre)
  row.setAttribute("aria-expanded", "true")
  let detail
  try {
    const response = await fetch("/" + name + "/requests/" + id, { headers: { Authorization: "Bearer " + key } })
    if (!response.ok) throw new Error(String(response.status))
    detail = await response.json()
  } catch {
    pre.textContent = "Could not load this request."
    return
  }
  let body = detail.bodyEncoding === "base64" ? "(binary, " + size(detail.size) + ")" : detail.body
  if (detail.bodyEncoding !== "base64") {
    try { body = JSON.stringify(JSON.parse(body), null, 2) } catch {}
  }
  const headers = Object.entries(detail.headers).map(([k, v]) => k + ": " + v).join("\\n")
  pre.textContent = detail.method + " " + detail.path + "\\n" + headers + (body ? "\\n\\n" + body : "") + (detail.truncated ? "\\n\\n(body cut at 1 MB)" : "")
}
const start = async () => {
  if (!key) return void (state.textContent = "This link is missing its key. Use the full link with #key at the end.")
  const response = await fetch("/" + name, { headers: { Authorization: "Bearer " + key } })
  if (!response.ok) return void (state.textContent = response.status === 401 ? "That key does not match this hook." : "This hook does not exist or has expired.")
  const hook = await response.json()
  state.textContent = "Catching. Send requests to the URL above; they appear below."
  renderAll(hook.requests)
  let firstConnection = true
  const connect = () => {
    const after = firstConnection ? newestId : Math.max(0, oldestId - 1)
    firstConnection = false
    const socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/" + name + "/connect", ["hook", key])
    let heardSincePing = true
    let replaced = false
    const reconnect = () => {
      if (replaced) return
      replaced = true
      clearInterval(pinger)
      socket.onclose = null
      socket.close()
      setTimeout(connect, 2000)
    }
    const pinger = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (!heardSincePing) return reconnect()
      heardSincePing = false
      socket.send("ping")
    }, 15000)
    socket.onopen = async () => {
      try {
        const response = await fetch("/" + name + "/requests?after=" + after + "&limit=100", { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(10000) })
        if (!response.ok) return reconnect()
        const missed = await response.json()
        renderAll(missed)
      } catch {
        reconnect()
      }
    }
    socket.onmessage = (event) => {
      heardSincePing = true
      if (event.data === "pong") return
      const message = JSON.parse(event.data)
      if (message.t === "request") render(message.request)
    }
    socket.onclose = reconnect
  }
  connect()
}
start()
`;

function layout(title: string, body: string, metadata: { description: string; url?: string; image?: string; index?: boolean }): string {
  const social =
    metadata.url && metadata.image
      ? `<link rel="canonical" href="${escapeHtml(metadata.url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="hook">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(metadata.description)}">
<meta property="og:url" content="${escapeHtml(metadata.url)}">
<meta property="og:image" content="${escapeHtml(metadata.image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeHtml(TAGLINE)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(metadata.description)}">
<meta name="twitter:image" content="${escapeHtml(metadata.image)}">`
      : "";
  return `<!doctype html>
<html lang="en" prefix="og: https://ogp.me/ns#">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(metadata.description)}">
<meta name="robots" content="${metadata.index ? "index, follow" : "noindex, nofollow"}">
${social}
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>${STYLE}</style>
</head>
<body>
<header><div class="brand"><a href="https://stoff.dev">stoff.dev</a><span>/</span><a class="current" href="/">hook</a></div><nav aria-label="Other tools"><a href="https://keep.stoff.dev">keep</a> · <a href="https://site.stoff.dev">site</a> · <a href="https://beam.stoff.dev">beam</a> · <a href="https://reach.stoff.dev">reach</a></nav></header>
<main>
${body}
</main>
</body>
</html>`;
}

const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}
