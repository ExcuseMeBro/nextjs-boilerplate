import { localizeHref as localizeHrefFor } from "next-fast-i18n";
import type enMessages from "../messages/en.json";

export const LOCALES = ["en", "uz", "ru"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "uz";
export const TRAILING_SLASH = false;

/** Namespaces serialized to the browser; everything else stays on the server. */
export const CLIENT_NAMESPACES = ["common", "auth", "client"] as const;

export type Messages = typeof enMessages;

/** Server-safe href localization: the default locale has no URL prefix. */
export function localizeHref(href: string, locale: string) {
  return localizeHrefFor(href, locale, DEFAULT_LOCALE, TRAILING_SLASH);
}
