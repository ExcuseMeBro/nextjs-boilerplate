# Production bundle and request baseline

Measured on macOS arm64, Node 22.23.4, Bun 1.4.4, Next.js 16.2.4,
production Turbopack build, locked dependencies. Baseline source: `ff5f29f`.

Reproduce in an isolated checkout with no private environment files:

```bash
bun install --frozen-lockfile
bun run build
bun run measure:production
```

The dependency-free measurement script starts a production Next handler on an
OS-assigned loopback port, fetches `/en`, `/uz`, `/ru`, deduplicates their declared
static URLs, fetches each resource, and sums raw and locally gzipped JS bytes. It
asserts successful responses and locale HTML attributes, checks unauthenticated
`/api/auth/me` returns 401, and closes the server. The Next standalone warning is
expected for this programmatic measurement; deployment still uses standalone output.

| Per locale (all three identical) | Baseline | Lightweight Motion |
| --- | ---: | ---: |
| HTML-declared JS bytes | 925,544 | 889,492 |
| JS bytes, gzip per resource | 280,973 | 271,691 |
| Unique JS requests | 16 | 16 |
| Document + declared static requests | 18 | 18 |
| Explicit unauthenticated session probe | 1 (401) | 1 (401) |

The synchronous `LazyMotion`/`domAnimation` boundary with `motion/react-m` removes
36,052 raw bytes (3.90%) / 9,282 gzip bytes (3.30%) without adding a feature-download
request. It excludes unused drag/layout-projection features, not gesture/viewport
animation support. All current Motion components use the lightweight entry point;
strict mode detects accidental full `motion` components inside the boundary.

Auth, Query, theme and locale provider scopes are unchanged. `MotionConfig`
retains `reducedMotion="user"`, all animation props and markup are unchanged, and
features load synchronously so SSR/first-frame content is not delayed. Async feature
loading was not adopted: it would add a request and complicate first-frame behavior.
Query provider removal was not adopted: it would remove the starter’s public query
context contract. These alternatives have no claimed measured benefit.

These are asset counts/bytes, **not** browser hydration, cached navigation, network
waterfalls, latency, Lighthouse or Core Web Vitals results. CSS-referenced font/image
fetches and runtime-only requests are outside the count. AuthProvider’s mount-time
session request is unchanged; the script’s session probe is explicit, not evidence
of browser execution. No browser visual/reduced-motion simulation was run. Server
rendering tests exercise provider context and the strict Motion boundary; production
HTTP checks cover each locale. No timing improvement is claimed.

## Next.js 16.5 upgrade check

Re-run after upgrading to Next.js 16.5.0, React 19.3.1, motion 14.14.0 and
next-fast-i18n 0.2.0, on Linux (shared worker, Node 22.23.4, Bun 1.4.4), production
Turbopack build, locked dependencies:

| Per locale (all three identical) | Next.js 16.5 |
| --- | ---: |
| HTML-declared JS bytes | 796,018 |
| JS bytes, gzip per resource | 254,016 |
| Unique JS requests | 13 |
| Document + declared static requests | 15 |
| Explicit unauthenticated session probe | 1 (401) |

This is not a like-for-like comparison with the table above: the host differs and
the i18n library changed (next-intl to next-fast-i18n) between the two runs, so the
difference is not attributed to Next.js 16.5 alone. Same scope limits apply.

## Next.js 16.5 bundle pass: deferred toaster (historical)

These measurements predate removal of the unused toast demo and Sonner provider.

Measured on the same Linux worker image, production Turbopack build, locked
dependencies, by the same script and scope as the table above. Baseline source:
`0d1fc82`; deliverable source: this change. Worker jobs:
`nextjs-boilerplate-20261203-021407-1012` (baseline and candidate variants) and
`nextjs-boilerplate-20261203-021751-10518` (gate on the committed candidate).

| Per locale (all three identical) | Next.js 16.5 baseline | Deferred toaster | Delta |
| --- | ---: | ---: | ---: |
| HTML-declared JS bytes | 796,018 | 765,129 | -30,889 (-3.88%) |
| JS bytes, gzip per resource | 254,016 | 246,733 | -7,283 (-2.87%) |
| Unique JS requests | 13 | 13 | 0 |
| Document + declared static requests | 15 | 15 | 0 |
| Explicit unauthenticated session probe | 1 (401) | 1 (401) | 0 |

Adopted — the toaster leaves the providers' initial chunk
(`app/[locale]/providers.tsx`): `components/ui/sonner.tsx` is now loaded with
`next/dynamic` and `ssr: false`, so the 35,839 raw / 9,654 gzip byte Sonner chunk is
no longer declared in the HTML of any page and is fetched after hydration instead.
Sonner renders an empty live region until a toast exists, so no visible markup
changes; its `subscribe` replays toasts created before the toaster mounts
("Replay whatever is still active so it doesn't get lost" in sonner 2.0.8), so a
toast fired before the chunk lands still appears. The cost is one extra async
request after hydration, which the count above does not include because the script
only counts HTML-declared assets.

Rejected, each measured on the same build:

- Removing `tailwind-merge` from the two client components (`landing-motion.tsx`,
  `language-switcher.tsx`) in favour of `clsx`: 807,789 bytes / 258,533 gzip, i.e.
  11,771 bytes / 4,517 gzip worse than baseline. Only the chunk graph changed (the
  server-rendered `cn` users still pull `tailwind-merge` into a client chunk via the
  error boundary); not pursued further.
- The same dynamic toaster without `ssr: false`: 800,961 bytes / 256,453 gzip and
  14 JS requests, because the boundary's chunk then becomes an HTML-declared preload.
- `reactCompiler: true` with `babel-plugin-react-compiler@1.0.x`: 780,258 bytes /
  252,845 gzip on top of the adopted change, i.e. 3,358 bytes larger, and the build
  took 14 s wall against 6 s for the same tree without it.
- Dropping `experimental.optimizePackageImports`: byte-identical output, so the
  option was left as it was.
- `next/dynamic` for `components/client/ToasterDemo.tsx` and
  `components/auth/auth-card.tsx`: neither is imported by the app (only by tests), so
  neither ships on any route and a change would move no bytes.
- `<Link prefetch="navigation">`: it adds per-user server renders on viewport entry
  and is a browser navigation behaviour, so it neither reduces these bytes/requests
  nor is it measurable here without a browser run.

Not measured: runtime timing, hydration cost, the post-hydration async request, and
browser behaviour; no visual/reduced-motion simulation was run for this pass.

## Tailwind CSS v4 / Motion 15 dependency refresh

JS rows: same script and scope; stylesheet row: `wc -c` and `gzip -c | wc -c` of the
single `.next/static/**/*.css` file. Production Turbopack build, locked dependencies, run on the
Mac (Node 26.14.0, Bun 1.4.5) because the shared worker did not answer; baseline
`b40dd51` and candidate built on the same host.

| Per locale (all three identical) | Baseline | Refresh | Delta |
| --- | ---: | ---: | ---: |
| HTML-declared JS bytes | 765,129 | 768,332 | +3,203 (+0.42%) |
| JS bytes, gzip per resource | 246,127 | 248,063 | +1,936 (+0.79%) |
| Unique JS requests | 13 | 13 | 0 |
| Document + declared static requests | 15 | 15 | 0 |
| Global stylesheet, raw / gzip | 37,597 / 9,476 | 44,963 / 10,650 | +7,366 / +1,174 |

The JS delta is Motion 15: the same candidate with `motion@14.14.0` measures
765,147 / 246,145. Motion 15's async `layout`/`drag` split does not apply here (the
app only uses `LazyMotion` + `domAnimation`, `m` and value hooks), so its runtime
improvements are kept at that cost. The CSS delta is Tailwind v4's theme variables
and `@property` registrations. No timing improvement is claimed.

Intended visual change: in v4 the `font-sans` utility compiles to `var(--font-sans)`,
the variable `next/font` sets on `<body>` for Manrope, so pages outside `.craftly-site`
(404, error, loading) now render in Manrope instead of the v3 system stack. Other v3
defaults are kept in `styles/globals.css` (border colour, button pointer cursor).
