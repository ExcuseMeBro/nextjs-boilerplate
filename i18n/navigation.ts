"use client";

import { createNavigation, createTypedTranslations, useLocale } from "next-fast-i18n/client";
import { DEFAULT_LOCALE, type Locale, LOCALES, type Messages, TRAILING_SLASH } from "./config";

export const useTranslations = createTypedTranslations<Messages>();
export const useAppLocale = () => useLocale<Locale>();

export const { getPathname, Link, localizeHref, stripLocalePrefix, usePathname, useRouter } =
  createNavigation({
    defaultLocale: DEFAULT_LOCALE,
    locales: LOCALES,
    trailingSlash: TRAILING_SLASH,
  });
