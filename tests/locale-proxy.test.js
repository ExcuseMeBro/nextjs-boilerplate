import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import proxy from "../proxy";

const ORIGIN = "https://craftly.uz";
const run = (path, headers) => proxy(new NextRequest(`${ORIGIN}${path}`, { headers }));
const target = (value) => {
  const url = new URL(value);
  return { origin: url.origin, path: `${url.pathname}${url.search}` };
};

describe("locale proxy (next-fast-i18n)", () => {
  test.each([
    ["/", "/uz"],
    ["/pricing?tier=pro", "/uz/pricing?tier=pro"],
    ["/english", "/uz/english"],
  ])("%s rewrites to the default locale %s on the same origin", (path, rewritten) => {
    const res = run(path);
    expect(res.status).toBe(200);
    expect(target(res.headers.get("x-middleware-rewrite"))).toEqual({
      origin: ORIGIN,
      path: rewritten,
    });
    expect(res.headers.get("x-middleware-request-x-locale")).toBe("uz");
  });

  test.each([
    ["/uz", "/"],
    ["/uz/pricing?tier=pro", "/pricing?tier=pro"],
    ["//evil.com", "/evil.com"],
    ["/uz//evil.com", "/evil.com"],
  ])("%s redirects 308 to same-origin %s", (path, redirected) => {
    const res = run(path);
    expect(res.status).toBe(308);
    expect(target(res.headers.get("location"))).toEqual({ origin: ORIGIN, path: redirected });
  });

  test.each([
    "en",
    "ru",
  ])("prefixed %s passes through and overrides a spoofed x-locale", (locale) => {
    const res = run(`/${locale}/about`, { "x-locale": "uz" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-middleware-request-x-locale")).toBe(locale);
  });
});
