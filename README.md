<div align="center">

<img src="public/apple-touch-icon.png" width="72" height="72" alt="hook">

# hook

**Capture, inspect and replay webhooks to localhost.**

[![Deploy](https://github.com/Stoffbergie/hook/actions/workflows/deploy.yml/badge.svg)](https://github.com/Stoffbergie/hook/actions/workflows/deploy.yml)
[![Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-111?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![Homebrew](https://img.shields.io/badge/brew-stoffbergie%2Ftap%2Fhook-111?logo=homebrew&logoColor=white)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-111)](./LICENSE)

[Website](https://hook.stoff.dev) · [How it works](#how-it-works) · [Issues](https://github.com/Stoffbergie/hook/issues)

</div>

---

Run one command, paste the URL into Stripe, GitHub or anything else that sends webhooks, and watch them arrive. Add `--to 3000` and each one is delivered to your local server too. Missed one while your server was down? Replay it.

<img src="docs/demo.svg" alt="hook --to 3000 catches a webhook and delivers it to localhost:3000, then hook replay sends it again">

## Features

- **One command.** `hook` gives you a URL that records every request and replies `ok`.
- **Delivered to localhost.** `hook --to 3000` sends each request to your server as it arrives, with its method, path, headers and body.
- **Replay anything.** Send a recorded request again, signature headers and all, even if it arrived while your server was down.
- **Watch in a browser.** Each hook has a link that shows requests live, with headers and bodies.
- **Scriptable.** Create a hook and read what arrived with plain curl, so scripts and AI agents can use it too.
- **Picks up where it left off.** Laptop sleeps, Wi-Fi drops, hook reconnects and delivers what it missed.

## Install

```sh
brew install stoffbergie/tap/hook
```

Without Homebrew, on macOS or Linux:

```sh
curl -fsSL https://hook.stoff.dev/install.sh | sh
```

It checks the download and installs to `~/.local/bin`, or to `HOOK_INSTALL_DIR` if you set it. For direct [Linux downloads](https://github.com/Stoffbergie/hook/releases/latest), the GNU x86_64 and ARM64 archives require glibc 2.38 or newer. The `hook-x86_64-unknown-linux-musl.tar.gz` archive does not depend on glibc. No ARM64 musl archive is published.

## Use

| Do this                        | With                                 |
| ------------------------------ | ------------------------------------ |
| Get a URL and watch it         | `hook`                               |
| Get a URL and exit             | `hook new`                           |
| Also deliver to localhost:3000 | `hook --to 3000`                     |
| List what a hook recorded      | `hook requests stripe`               |
| Read one request               | `hook show stripe 12`                |
| Wait for a request in a script | `hook wait stripe --path /paid`      |
| Replay the latest request      | `hook replay stripe --to 3000`       |
| Replay chosen requests         | `hook replay stripe 12 15 --to 3000` |
| Pick up a hook created earlier | `hook watch stripe --to 3000`        |
| Keep the same URL every time   | `hook --name stripe`                 |
| List and delete hooks          | `hook ls`, `hook rm stripe`          |

For scripts, `hook requests stripe --json` prints every request with its headers and body, and `hook show stripe 12 --body` prints only the exact body bytes.

Fixed names need the owner token, set once with `hook config --token <token>`.

<details>
<summary><strong>Catch webhooks with curl, for scripts and AI agents</strong></summary>

<br>

Create a URL. The response is `{name, url, key, watch, owned}`:

```sh
curl -X POST -H 'Accept: application/json' https://hook.stoff.dev
```

Send it anything. It records the request and replies `ok`:

```sh
curl https://<name>.hook.stoff.dev/stripe -d '{"paid":true}'
```

Read what arrived:

```sh
curl -H 'Authorization: Bearer <key>' https://hook.stoff.dev/<name>
curl -H 'Authorization: Bearer <key>' https://hook.stoff.dev/<name>/requests/<id>
```

Delete it:

```sh
curl -X DELETE -H 'Authorization: Bearer <key>' https://hook.stoff.dev/<name>
```

The full guide, with every response format and limit, is at [hook.stoff.dev/llms.txt](https://hook.stoff.dev/llms.txt). Plain `curl https://hook.stoff.dev` prints the same text.

</details>

## Security

Hook URLs only ever reply `ok`, so anyone can create one and nothing can be served from the domain. Reading a hook's requests needs its key, which stays in the `#` part of the watch link and never appears in server logs. Delivery to localhost happens on your machine, not on the server. Hooks and everything they recorded are deleted 7 days after their last request.

## Limits

| Item          | Limit                 |
| ------------- | --------------------- |
| Lifetime      | 7 days after last use |
| Requests kept | Latest 100 per hook   |
| Body kept     | 1 MB per request      |
| New hooks     | 30 per minute per IP  |

## How it works

```mermaid
sequenceDiagram
    participant Sender as "Stripe, GitHub, …"
    participant Hook as "Worker + Durable Object"
    participant CLI as "hook CLI"
    participant App as "localhost:3000"

    CLI->>Hook: "watch over WebSocket"
    Sender->>Hook: "POST https://k3m9xq2a.hook.stoff.dev/stripe"
    Hook->>Hook: "record request"
    Hook-->>Sender: "ok"
    Hook->>CLI: "new request"
    CLI->>Hook: "fetch headers and body"
    CLI->>App: "POST /stripe"
```

One Cloudflare Worker serves the website, the API and every `*.hook.stoff.dev` URL. Each hook is a Durable Object that stores its latest requests in SQLite and tells anyone watching when a new one arrives. The CLI is a small Rust binary that prints each request and, with `--to`, sends it on to your local server.

## Development

Requires [Vite+](https://viteplus.dev) and Rust.

```sh
vp install
vp dev
cargo run --manifest-path cli/Cargo.toml -- --help
```

| Command        | What it does                                                           |
| -------------- | ---------------------------------------------------------------------- |
| `vp dev`       | Run the Worker locally                                                 |
| `vp run check` | Format, lint and type-check both halves, then run the end-to-end tests |
| `vp test`      | End-to-end tests with the real Worker, the real CLI and local servers  |
| `vp build`     | Build the Worker for deployment                                        |

Pushing to `main` runs the checks, deploys to Cloudflare and smoke-tests production. Pushing a `v*` tag builds the CLI for macOS, Linux and Windows, and the Homebrew tap picks up the new release within the hour.

## License

[MIT](./LICENSE) © Dirk Beukes
