# Changelog

## 0.3.0

The framework is now `web`, an extension of Neo 0.3.0, installed with `neo init --web` or `neo add web`.

- `neo init --web` makes a small application with sign-in, notes stored in the `db` extension and a page that stays current in every open browser. `neo dev` and `neo build` run and build it.
- The standard browser code comes ready-made, so Bun is needed only for an application's own browser modules and for Tailwind.
- Settings are named `NEO_WEB_…`; the `NEOKIT_…` names still work. A project of its own builds into `.web/build`, no longer `.neokit/build`.
- `data-web-live` keeps an element of a page current from an event feed. `web_secret` makes and reads a random key file, and `web_session` checks a cookie's signature once per process.
- Replies that are ready go to the server without a copy, and a save can wait for a disk sync it shares with others.
- `neokit build` refuses a guarded page with a `cache_ttl`. Cached pages are public, so the first visitor's page was served to everyone after.
- Templates: a loop variable keeps its type inside its own loop only. A name used again after or in another loop was checked with the wrong type, so its use in a link or other attribute could be allowed or refused by mistake.
- Templates: an unterminated tag, comment or element is now an error. A script after `&#` or a stray `&` in the text is seen, and gets the same checks as any other.
- A stale section fragment is refreshed in the background, as a stale page is. It was served stale until the page itself was refreshed.
- Public files whose names have spaces, `#`, `%` or accents work in builds, static exports and `neokit dev`.
- A redirect that adds a query puts it before the `#fragment`.
- `neokit dev` keeps showing a failed build after a CSS edit, and sees an edit made during the first build.
- Browser runtime: forms follow a submit button's `formaction` and `formmethod`, and work with a field named `action`. Back and forward between `#` links no longer load the page again, a failed back or forward loads the page in full, and a malformed `#` link no longer stops navigation.
- Browser runtime: a windowed list keeps its place when rows near the end change height.

## 0.1.0-alpha.3

- The SDK and CI now use Neo 0.2.22. The runtime keeps replacement HTTP workers under supervision and grows connection buffers on demand.
- On macOS, the native binary check allows Neo to call `_dladdr` for stack traces. Linux builds still require zero imports and no dynamic loader.

## 0.1.0-alpha.2

- Neo 0.2.14: NeoKit needs it (`http_async_stopping` in std:http_async, `os_name` in std:process), and SDK releases bundle the 0.2.14 archive.
- Event streams end properly when the server stops. A stream that was open at a stop used to be cut off without its last chunk once the grace period ran out, which a proxy reports to the browser as a connection reset; it now ends at once with `: reconnect`, and the server exits without waiting for the grace period. The HTTPS deployment check of the alpha failed on this.
- macOS: the command-line tools now understand the system's own error numbers. An error such as a directory that is not empty showed as `Unknown error 66` and now reads as on Linux (`[Errno 39] Directory not empty`); a symbolic-link loop was not reported; and input piped to a child process stopped after 8 KiB (fixed in Neo 0.2.14).
- Faster pages with Neo 0.2.14: text that is escaped when the page is built (a name from a request or a database) costs about a fifth less CPU on a 1,000-row page, and each server process uses about 0.14 MiB less memory.

## 0.1.0-alpha.1

The first tagged release.

- Relocatable source SDK with the Neo compiler, locked libraries, browser runtime, and installer.
- Standalone app scaffolding and a read-only Meridian deployment behind HTTPS.
- Native SSR, static exports, typed templates and actions, async loaders, streamed sections, and same-host SSE replay.
- NeoKit no longer needs Python. The CLI is native Neo (`cli/`): the `neokit` sh launcher builds it with Neo on first use and caches it under `${XDG_CACHE_HOME:-~/.cache}/neokit/cli`. It needs Neo 0.2.13. Commands, options, output and exit statuses are unchanged; `cli/README.md` lists the few differences from the former Python CLI. Image variants need libvips (`vips` and `vipsheader`) instead of Pillow. Precompressed assets are gzip only (no Brotli). `examples/run.ts` and `tests/tools/alpha_*.ts` replace the Python scripts.
- Neo 0.2.13: on x86-64 Linux the server now runs on io_uring by default (lower tail latency, about 0.3 MiB more memory). `NEO_HTTP_URING=0` keeps epoll.
- Neo 0.2.12 escapes text that is fixed in the source when the application is built, so `html_escape` of a literal costs nothing per request.
- Neo 0.2.11 builds page text in place again: since Neo 0.2.0 every part of a concatenated text got a buffer of its own, which made a 1,000-row page cost twice the CPU. No NeoKit source changed.
- Neo 0.2.13: NeoKit needs it (`fs_mkdir_mode` in std:fs, SIGINT in `process_signal`), and SDK releases bundle the 0.2.13 archive. `neokit serve` passes SIGINT on to the server as SIGINT instead of SIGTERM. Interval timers started before serving, such as Meridian's live updates, keep running with `NEO_THREADS` of 2 or more; with Neo 0.2.5 to 0.2.7 they stopped after the first tick.
- Neo 0.2.6: SDK releases expect the 0.2.6 archive. Streamed async pages now send a `Date` header.
- Neo 0.2.5: the runtime is compiled once per machine, and SDK releases expect the 0.2.5 archive. The server now times out slow clients, answers bad requests with 400/413/431, restarts crashed workers and reads trusted `X-Forwarded-For`.
- Responses carry a `Date` header. `[security] csp` in `web.toml` sets the site's Content-Security-Policy, and exports write it to `_headers`. The README lists the `NEO_HTTP_*` connection limit and timeouts.
- `[security] csp` now covers streamed responses: async pages (`web_stream_page`), other `stream=true` handlers and event streams, which used to send Neo's default policy (or, for event streams, none). The generated server replaces Neo's default in the head a handler returns, or adds the site policy where the head has none (`neokit_stream_policy` in `src/security.neo`); a stream's own policy, `-Report-Only` and the body are left as they are. Their 405 replies and the 503 sent when async capacity runs out carry it too. The 504 and 503 that Neo's runtime writes for a failed or late async render still carry Neo's default. `tests/security_test.neo` and `tests/core/stream_policy.test.ts` cover it.
- Libraries come from neo-libs 0.1.0 (`../neo-libs`, formerly axon-libs); every package is named `neo-*`. NeoKit no longer looks for a toolchain in `../axon`.
- Sessions: `web_session_read` takes a revocation directory. The dashboard's logout revokes all of a user's sessions, including copied cookies.
- Login is rate-limited per client address (`web_rate_limit_client`) with an account-wide ceiling. Set `NEO_TRUSTED_PROXIES` behind a proxy.
- The page cache is bounded to 4,096 slot files, and the revalidation worker sweeps expired entries. Upgrading: empty `NEOKIT_CACHE_DIR`, since files in the old format are never read or removed.
- Static export renders every page in one process and writes `404.html`, `_redirects` and dotted files such as `feed.xml`.
- Server builds swap executables atomically. Development serves assets from disk, so CSS and browser edits skip the native rebuild.
- Routing: `(group)` folders, dotted segments, page `guard`, build-time `paths_fn`, `[[redirects]]` and CORS for API routes.
- Templates: `elif`, comparisons, text and list truthiness, loop indexes and `@type` records. Layout substitution no longer rewrites string literals. More URL attributes and meta refresh are checked.
- Caching: `cache_query` keys, a query bypass without it, `Vary: X-Web-Fragment`, and `cache_control` for uncached pages.
- Assets: weak ETag matching, 304 replies that keep cache headers, q-value-aware gzip and optional Brotli, revalidated static pages, and a content cache for responsive images. `public/` sitemap and robots files take precedence.
- Metadata from loader props, including JSON-LD, through a `head:html` layout prop.
- Browser runtime: redirect-aware navigation, hash scrolling, generic `aria-current` and `data-web-sync`, configurable form status text, deduplicated prefetch, lazy widgets and optional view transitions. Studio-specific strings were removed.
- CLI: `serve` uses every CPU, dev reports server crashes and detects deleted files, `stop` escalates to SIGKILL, `migrate` and `revalidate` default to the current app, and `test --extended`.
- Tests: `tests/core/audit_features.test.ts` compiles one app that uses every routing, template, caching and metadata option above, then checks its server and export. `./neokit test` runs it.
- Tests: the integration suites are Bun tests that drive only the `neokit` CLI: `./neokit test` runs `tests/core`, `--extended` adds `tests/extended`, and the new `--postgres` runs `tests/postgres` in a private PostgreSQL cluster (`tests/tools/postgres.ts`). The browser, empty-root and container tools are in `tests/tools`.
- Deploy: pinned Caddy, compression and security headers, HSTS for public domains, log rotation, memory limits, a Docker healthcheck, Pillow and Brotli in the image, and a CI unit-test workflow.
