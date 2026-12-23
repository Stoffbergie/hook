Contract notes for this repo:

- hook is one Cloudflare Worker, one Durable Object per hook, and a Rust CLI. Keep it that way: no accounts, no database beyond each Durable Object's SQLite.
- hook.stoff.dev serves the homepage, the API and the live viewer. Every `<name>.hook.stoff.dev` URL is routed to the Durable Object named after it. The managed certificate for the hook.stoff.dev custom domain also covers `*.hook.stoff.dev`; removing that custom domain would remove the wildcard certificate too.
- Hook URLs record the request and reply `ok`, nothing else, so anyone can create one. Choosing a name needs the owner token (`HOOK_TOKEN` secret).
- Reading or deleting a hook needs its key or the owner token. Browsers carry the key in the URL fragment and the WebSocket subprotocol, never in a query string.
- Watchers get one JSON `request` event per new request. The CLI fetches the full request over HTTP and delivers it to localhost itself; after a reconnect it lists what it missed with `?after=`. Watchers detect a silently dead socket themselves: the CLI sends WebSocket protocol pings, the browser viewer sends the text `ping`, which the Durable Object answers with `pong` through its WebSocket auto-response without waking.
- Each hook keeps its latest 100 requests with bodies up to 1 MB and deletes itself with an alarm 7 days after its last use.
- The usage rows in `src/pages.ts` are the documentation: the homepage, its hidden descriptions for agents, `/llms.txt` and the text that curl gets come from them. Keep that text under 4,000 characters, because many agents cut a page there.
- Pages are monospace, monotone and framework-free, with system fonts only, matching keep.stoff.dev and reach.stoff.dev.
- Tests are end-to-end in `tests/e2e` against the real Worker with the real CLI and real local servers. Cover user workflows, not internals.
- `tests/e2e/properties.test.ts` checks invariants with generated inputs (fast-check) against the same Worker: byte-for-byte capture, limits, key isolation, hook hosts only recording, and the viewer never running a requested name as script. Its method list is what Cloudflare accepts; it skips OPTIONS and backslashes because the local Vite server answers those itself.

## CI runs on Jog

Jobs whose `runs-on` is `jog`, `jog-4vcpu`, `jog-8vcpu`, `jog-16vcpu`, or `jog-32vcpu` run on Jog (`https://usejog.com`), not on GitHub-hosted machines.
Keep them on Jog: never switch a failing job back to `ubuntu-latest` to make it pass.
If a job fails because a tool is missing, add a step that installs it.
Sizes, prices, and preinstalled tools: https://usejog.com/llms.txt
