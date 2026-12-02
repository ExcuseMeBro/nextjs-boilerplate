#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { constants as osConstants } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

// Dependency-free dev-memory harness. Reproduces the method in docs/dev-memory.md:
// warm the localized homepage, then invalidate the homepage source 30 times while
// sampling RSS of the Next.js process tree and of the next-server process.
//
// Usage: node scripts/measure-dev-memory.mjs <turbopack|webpack>
//
// The dev server binds "localhost" (not 127.0.0.1): Next.js normalizes loopback
// rewrite targets to localhost, so a 127.0.0.1 hostname makes the locale proxy's
// default-locale rewrite proxy to itself and loop. See README.md, i18n section.
//
// It deletes `.next` before starting, so do not run it while `bun dev` is running or
// when you still need an existing production build. Interrupts (SIGINT, SIGTERM,
// SIGHUP) restore the page source and kill the dev server's process group; a SIGKILL
// of this script cannot be handled, so check `git status` after one.

const execFileAsync = promisify(execFile);

const BUNDLERS = new Set(["turbopack", "webpack"]);
const PROBE_ATTRIBUTE = "data-memory-probe";
const PAGE_SOURCE = "app/[locale]/page.tsx";
const MAX_TREE_MIB = 6 * 1024;
const MAX_DURATION_MS = 6 * 60 * 1000;
const CYCLE_COUNT = 30;
const IDLE_MS = 30 * 1000;
const READY_TIMEOUT_MS = 180 * 1000;
const RECOMPILE_TIMEOUT_MS = 45 * 1000;
const SAMPLE_INTERVAL_MS = 1000;

const bundler = process.argv[2];
if (!BUNDLERS.has(bundler)) {
  console.error("Usage: node scripts/measure-dev-memory.mjs <turbopack|webpack>");
  process.exit(2);
}

const hostname = process.env.DEV_MEMORY_HOSTNAME ?? "localhost";
const root = process.cwd();
const pagePath = resolve(root, PAGE_SOURCE);
const nextBin = resolve(root, "node_modules/next/dist/bin/next");
const nextVersion = JSON.parse(
  readFileSync(resolve(root, "node_modules/next/package.json"), "utf8"),
).version;

const delay = (ms) => new Promise((done) => setTimeout(done, ms));

class LimitError extends Error {}

// Cleanup state for interrupts: the page source to restore and the dev server's
// process group to kill. Each field is cleared once the normal path has handled it.
const pending = { originalSource: null, pid: null };

function emergencyCleanup() {
  if (pending.originalSource !== null) {
    try {
      writeFileSync(pagePath, pending.originalSource);
    } catch (error) {
      console.error(`could not restore ${PAGE_SOURCE}: ${error.message}`);
    }
    pending.originalSource = null;
  }
  if (pending.pid !== null) {
    try {
      process.kill(-pending.pid, "SIGKILL");
    } catch {
      // Group already gone.
    }
    pending.pid = null;
  }
}

process.on("exit", emergencyCleanup);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    emergencyCleanup();
    process.exit(128 + osConstants.signals[signal]);
  });
}

function checkDeadline(deadline, limitState) {
  if (limitState.aborted) throw new LimitError(limitState.aborted);
  if (Date.now() > deadline) {
    limitState.aborted = "duration limit reached (6 minutes)";
    throw new LimitError(limitState.aborted);
  }
}

async function freePort() {
  const server = createServer();
  server.unref();
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address();
  await new Promise((done, fail) => server.close((error) => (error ? fail(error) : done())));
  return port;
}

function readProbeSource(source, marker) {
  const attribute = `${PROBE_ATTRIBUTE}="${marker}"`;
  if (source.includes(PROBE_ATTRIBUTE)) {
    return source.replace(/data-memory-probe="[^"]*"/, attribute);
  }
  return source.replace("<main ", `<main ${attribute} `);
}

// Linux procps. RSS is in KiB.
async function readProcessTable() {
  const { stdout } = await execFileAsync("ps", ["-eo", "pid=,ppid=,rss=,args="], {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 10 * 1000,
  });
  const rows = [];
  for (const line of stdout.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      rssKiB: Number(match[3]),
      args: match[4],
    });
  }
  return rows;
}

function treePids(rows, rootPid) {
  const children = new Map();
  for (const row of rows) {
    const list = children.get(row.ppid) ?? [];
    list.push(row.pid);
    children.set(row.ppid, list);
  }
  const seen = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return seen;
}

function findNextServer(rows, descendants) {
  let best = null;
  for (const row of rows) {
    if (!descendants.has(row.pid)) continue;
    if (!/next-server|next\/dist\/server\/lib\/start-server/.test(row.args)) continue;
    if (best === null || row.rssKiB > best.rssKiB) best = row;
  }
  return best;
}

async function measureTree(rootPid) {
  const rows = await readProcessTable();
  const descendants = treePids(rows, rootPid);
  let treeKiB = 0;
  for (const row of rows) {
    if (descendants.has(row.pid)) treeKiB += row.rssKiB;
  }
  const nextServer = findNextServer(rows, descendants);
  return {
    treeMiB: treeKiB / 1024,
    nextServerMiB: nextServer === null ? 0 : nextServer.rssKiB / 1024,
    alive: descendants.size > 0,
  };
}

async function getBody(url, timeoutMs = 30 * 1000) {
  const response = await fetch(url, {
    headers: { accept: "text/html,application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: response.status, body: await response.text() };
}

function staticAssets(html, origin) {
  const assets = new Set();
  for (const match of html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^"]+)"/g)) {
    const url = new URL(match[1], origin);
    // Only same-origin assets count; an absolute off-origin URL is not this server's.
    if (url.origin === origin) assets.add(url.href);
  }
  return [...assets];
}

const pages = [
  { path: "/", locale: "uz" },
  { path: "/en", locale: "en" },
  { path: "/ru", locale: "ru" },
];

async function requestAssets(html, origin, counters, deadline, limitState) {
  const assets = staticAssets(html, origin);
  for (const asset of assets) {
    checkDeadline(deadline, limitState);
    const { status } = await getBody(asset);
    if (status !== 200) throw new Error(`asset ${asset} returned HTTP ${status}`);
    counters.requests++;
  }
  return assets.length;
}

async function fetchPage(page, origin, marker, deadline, limitState) {
  let last = "no attempt";
  const stop = Math.min(Date.now() + RECOMPILE_TIMEOUT_MS, deadline);
  while (Date.now() < stop) {
    checkDeadline(deadline, limitState);
    try {
      const { status, body } = await getBody(`${origin}${page.path}`);
      if (status !== 200) {
        last = `HTTP ${status}`;
      } else if (!body.includes(`lang="${page.locale}"`)) {
        last = `missing lang="${page.locale}"`;
      } else if (marker !== null && !body.includes(marker)) {
        last = `missing marker ${marker}`;
      } else {
        return body;
      }
    } catch (error) {
      last = error.message;
    }
    await delay(100);
  }
  throw new Error(`${page.path}: ${last} after ${RECOMPILE_TIMEOUT_MS / 1000}s`);
}

async function findReadyOrigin(port, child, deadline, limitState, probeErrors) {
  // The dev server binds a hostname; the client may need IPv4 or IPv6 loopback.
  const candidates = [
    `http://127.0.0.1:${port}`,
    `http://[::1]:${port}`,
    `http://localhost:${port}`,
  ];
  const seen = new Set();
  const noteProbeError = (message) => {
    if (seen.has(message)) return;
    seen.add(message);
    probeErrors.push(message);
    console.error(`ready probe: ${message}`);
  };
  while (Date.now() < deadline) {
    // `deadline` here is the startup window, so only the global abort state is checked;
    // running out of the window falls through to the startup error below.
    if (limitState.aborted) throw new LimitError(limitState.aborted);
    if (child.exitCode !== null) throw new Error(`dev server exited with code ${child.exitCode}`);
    for (const candidate of candidates) {
      try {
        const { status, body } = await getBody(`${candidate}/api/health`, 5000);
        if (status === 200 && JSON.parse(body).ok === true) return candidate;
        noteProbeError(`${candidate}: HTTP ${status}`);
      } catch (error) {
        noteProbeError(`${candidate}: ${error.cause?.code ?? error.message}`);
      }
    }
    await delay(500);
  }
  throw new Error("dev server did not become ready within its startup window");
}

async function stopProcessGroup(child) {
  if (child === null) return;
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    return;
  }
  const exited = await Promise.race([
    once(child, "exit").then(() => true),
    delay(10 * 1000).then(() => false),
  ]);
  if (!exited) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Group already gone.
    }
    await Promise.race([once(child, "exit"), delay(5 * 1000)]);
  }
}

async function main() {
  const originalSource = readFileSync(pagePath, "utf8");
  pending.originalSource = originalSource;
  const port = await freePort();
  let origin = null;
  const startedAt = Date.now();
  const deadline = startedAt + MAX_DURATION_MS;
  const limitState = { aborted: null };
  const counters = { requests: 0, cycles: 0 };
  const outputTail = [];
  const probeErrors = [];
  const samples = [];
  const peak = { treeMiB: 0, nextServerMiB: 0 };
  let sampler = null;
  let sampling = Promise.resolve();
  let warm = null;
  let end = null;
  let failure = null;

  const takeSample = (label) => {
    sampling = sampling.then(async () => {
      try {
        const value = await measureTree(child.pid);
        samples.push({ label, atMs: Date.now() - startedAt, ...value });
        peak.treeMiB = Math.max(peak.treeMiB, value.treeMiB);
        peak.nextServerMiB = Math.max(peak.nextServerMiB, value.nextServerMiB);
        if (value.treeMiB >= MAX_TREE_MIB && limitState.aborted === null) {
          limitState.aborted = `process tree reached ${value.treeMiB.toFixed(1)} MiB (6 GiB limit)`;
        }
        return value;
      } catch (error) {
        limitState.aborted = `RSS sampling failed: ${error.message}`;
        return null;
      }
    });
    return sampling;
  };

  rmSync(resolve(root, ".next"), { recursive: true, force: true });

  // Fail before compiling if the Linux procps probe is unavailable.
  await readProcessTable();

  const child = spawnDev(port, outputTail);
  pending.pid = child.pid ?? null;
  sampler = setInterval(() => {
    if (limitState.aborted === null) void takeSample("sample");
  }, SAMPLE_INTERVAL_MS);

  try {
    origin = await findReadyOrigin(
      port,
      child,
      Math.min(deadline, Date.now() + READY_TIMEOUT_MS),
      limitState,
      probeErrors,
    );

    // Warm every page and its referenced JS/CSS assets, plus the health endpoint.
    for (const page of pages) {
      checkDeadline(deadline, limitState);
      const body = await fetchPage(page, origin, null, deadline, limitState);
      counters.requests++;
      await requestAssets(body, origin, counters, deadline, limitState);
    }
    const health = await getBody(`${origin}/api/health`);
    if (health.status !== 200 || JSON.parse(health.body).ok !== true) {
      throw new Error(`/api/health returned HTTP ${health.status}`);
    }
    counters.requests++;

    warm = await takeSample("warm");

    for (let cycle = 1; cycle <= CYCLE_COUNT; cycle += 1) {
      checkDeadline(deadline, limitState);
      const marker = `dev-memory-probe-${bundler}-${cycle}`;
      writeFileSync(pagePath, readProbeSource(originalSource, marker));
      for (const page of pages) {
        checkDeadline(deadline, limitState);
        const body = await fetchPage(page, origin, marker, deadline, limitState);
        counters.requests++;
        await requestAssets(body, origin, counters, deadline, limitState);
      }
      counters.cycles = cycle;
    }

    // Idle for 30 seconds, still sampling, then record the final reading.
    const idleUntil = Date.now() + IDLE_MS;
    while (Date.now() < idleUntil) {
      checkDeadline(deadline, limitState);
      await takeSample("idle");
      await delay(Math.min(SAMPLE_INTERVAL_MS, idleUntil - Date.now()));
    }
    end = await takeSample("end");
  } catch (error) {
    failure = error;
  } finally {
    if (sampler !== null) clearInterval(sampler);
    try {
      // A hung `ps` must not block cleanup; `ps` itself also has a timeout.
      await Promise.race([sampling, delay(15 * 1000)]);
      writeFileSync(pagePath, originalSource);
      pending.originalSource = null;
    } finally {
      // Stop the dev server even if restoring the source failed.
      await stopProcessGroup(child);
      pending.pid = null;
    }
  }

  const summary = {
    bundler,
    environment: {
      platform: process.platform,
      node: process.version,
      next: nextVersion,
      hostname,
    },
    completed: failure === null && limitState.aborted === null,
    aborted: limitState.aborted,
    error: failure === null ? null : failure.message,
    readyProbe: origin,
    readyErrors: failure === null ? [] : probeErrors,
    durationSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
    cycles: counters.cycles,
    requests: counters.requests,
    processTree: {
      warmMiB: warm === null ? null : Number(warm.treeMiB.toFixed(2)),
      peakMiB: Number(peak.treeMiB.toFixed(2)),
      endMiB: end === null ? null : Number(end.treeMiB.toFixed(2)),
    },
    nextServer: {
      warmMiB: warm === null ? null : Number(warm.nextServerMiB.toFixed(2)),
      peakMiB: Number(peak.nextServerMiB.toFixed(2)),
      endMiB: end === null ? null : Number(end.nextServerMiB.toFixed(2)),
    },
    samples: samples.length,
  };

  if (!summary.completed) {
    console.error("--- dev server output tail ---");
    console.error(outputTail.slice(-40).join(""));
    process.exitCode = 1;
  }
  console.log(JSON.stringify(summary, null, 2));
}

function spawnDev(port, outputTail) {
  const args = [
    nextBin,
    "dev",
    bundler === "turbopack" ? "--turbopack" : "--webpack",
    "--hostname",
    hostname,
    "--port",
    String(port),
  ];
  const child = spawn(process.execPath, args, {
    cwd: root,
    detached: true,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      outputTail.push(chunk);
      if (outputTail.length > 200) outputTail.shift();
    });
  }
  return child;
}

await main();
