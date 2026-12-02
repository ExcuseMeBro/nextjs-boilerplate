# Development memory comparison

## Result

Turbopack is the development default again; `bun dev:webpack` is the opt-out.
The earlier Webpack default was a workaround for high Turbopack development memory
reported on Linux with Next.js 16.2.4. Re-measuring the repository on Next.js 16.5.0
on Linux shows Turbopack below Webpack in every sampled metric for both runs, and
both Turbopack runs completed every assertion. Production build/start are unchanged.

## Environment

- Shared Linux worker PC (Kiri container), the machine class where the earlier
  high-memory report originated. 20 shared CPUs, 16 GiB container limit.
- Node.js 22.23.4, Bun 1.4.4, Next.js 16.5.0, `bun install --frozen-lockfile`.
- Base commit `0d1fc82de70f` on `dev`; measurement date 2026-12-03.
- Two runs per bundler in alternating order: Turbopack, Webpack, Webpack,
  Turbopack. Each run was its own worker job, so CPU and memory were not shared
  between runs. `.next` was removed before every run.

## Method

The committed harness is `scripts/measure-dev-memory.mjs` (no dependencies):

```bash
node scripts/measure-dev-memory.mjs turbopack
node scripts/measure-dev-memory.mjs webpack
```

- Start `node node_modules/next/dist/bin/next dev --turbopack|--webpack
  --hostname localhost --port <free port>` with `NEXT_TELEMETRY_DISABLED=1`.
  The bind host is `localhost`, not `127.0.0.1`: Next.js normalizes loopback
  rewrite targets to `localhost`, so a `127.0.0.1` hostname turns the locale
  proxy's default-locale rewrite into an external self-proxy loop (see the i18n
  note in the README). The readiness probe tries IPv4, IPv6 and `localhost`.
- Warm `/` (Uzbek, unprefixed), `/en`, `/ru`, every `/_next/static` JS/CSS asset
  referenced by those documents, and `/api/health`.
- Perform 30 source invalidations by changing a temporary `data-memory-probe`
  attribute on the homepage in `app/[locale]/page.tsx`. After each change request
  the three pages and their referenced assets, asserting HTTP 200, the expected
  `lang`, and the current probe marker. The source file is restored in a
  `finally` block, and also on SIGINT, SIGTERM or SIGHUP, which kill the dev
  server's process group too. A SIGKILL of the harness cannot be handled: check
  `git status` after one. The harness deletes `.next` first, so do not run it
  next to a running `bun dev` or a production build you still need.
- Sample RSS of the whole process tree (CLI, next-server and children) and of the
  `next-server` process every second with `ps`. RSS is resident memory, not
  virtual memory or JS heap.
- After the last cycle, idle for 30 seconds while still sampling, then record the
  end value. Stop at 6 GiB of process-tree RSS or 6 minutes; kill the whole
  process group and restore the page source.

The harness reports `warm`, `peak` and `end` in MiB. `peak` is the maximum of the
one-second samples from server start through the end of the idle period.

## Results

All figures are MiB of RSS. Process-tree totals sum the CLI, `next-server` and
child workers; sums can include shared pages and are not system-wide physical
memory.

| Metric | Turbopack 1 | Turbopack 2 | Webpack 1 | Webpack 2 | Turbopack mean | Webpack mean |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm process tree | 828.55 | 877.71 | 1038.88 | 1053.36 | 853.13 | 1046.12 |
| Peak process tree | 1316.80 | 1369.28 | 1638.67 | 1628.00 | 1343.04 | 1633.34 |
| End process tree (after 30 s idle) | 929.26 | 930.78 | 1261.40 | 1297.45 | 930.02 | 1279.43 |
| Peak next-server | 1088.76 | 1143.04 | 1392.92 | 1408.79 | 1115.90 | 1400.86 |
| End next-server | 759.18 | 758.57 | 1192.13 | 1229.18 | 758.88 | 1210.66 |
| Duration (seconds) | 67.78 | 67.86 | 151.10 | 135.47 | 67.82 | 143.29 |

Turbopack's mean process-tree peak was 17.8% lower and its end value 27.3% lower
than Webpack's. Every next-server figure was lower too, and Turbopack finished in
about half the time. Turbopack served more asset requests (2140 versus 838 per run)
because development mode serves per-module chunks; all of them returned HTTP 200.

All four runs completed 30 of 30 invalidation cycles with every page, asset and
locale assertion passing, and `/api/health` returned `ok: true` during warmup.

Worker jobs: `nextjs-boilerplate-20261203-020544-74653` (Turbopack 1),
`nextjs-boilerplate-20261203-021057-89474` (Webpack 1),
`nextjs-boilerplate-20261203-021348-99211` (Webpack 2),
`nextjs-boilerplate-20261203-021803-10750` (Turbopack 2).

## Decision rule

Switch only if Turbopack's peak and end process-tree RSS are not meaningfully worse
than Webpack's (within about 10%) and both Turbopack runs complete all assertions.
The measured values are 17.8% and 27.3% lower, so Turbopack is the default and
Webpack remains available as `bun dev:webpack`.

## Historical note: Next.js 16.2.4 on macOS

An earlier comparison (macOS, 64 GiB RAM, Node 24.18.0, Next.js 16.2.4, base commit
`2e751543e25b`) measured nearly equal memory: Turbopack 1658.92 peak / 1500.30 end
process tree and 1335.17 / 1230.61 next-server; Webpack 1641.62 / 1316.19 process
tree and 1422.05 / 1240.41 next-server. Webpack became the development default as a
workaround for a reported Linux OOM that did not reproduce locally; it was not proof
of an upstream leak fix. Next.js 16.5 enables Turbopack cache garbage collection
(`experimental.turbopackGc`, which needs the Turbopack filesystem cache) by default;
that change is part of the environment measured above, not isolated by this test.

## Limitations

- No browser, HMR WebSocket, client navigation or long editing session was measured.
  HTTP-triggered recompilation is not equivalent to browser Fast Refresh.
- One Linux worker machine and one application; the numbers do not establish
  behavior on every OS, container limit or project.
- One-second `ps` sampling can miss shorter memory spikes, and RSS sums include
  shared pages.
- This is development-mode memory only. Production build/start memory was not
  compared; use a production build when not actively editing. Verify your own
  long-running edit/browser workload before treating the earlier report as resolved.
