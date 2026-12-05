"use client";

import { LOCALES, type Locale } from "@/i18n/config";
import { Link, useAppLocale, usePathname, useTranslations } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const localeLabels: Record<Locale, "english" | "uzbek" | "russian"> = {
  en: "english",
  uz: "uzbek",
  ru: "russian",
};

export function LanguageSwitcher() {
  const activeLocale = useAppLocale();
  const pathname = usePathname();
  const t = useTranslations("common");

  return (
    <div className="flex items-center gap-2 rounded-full border bg-background/80 p-1 shadow-xs backdrop-blur-sm">
      <span className="sr-only">{t("language")}</span>
      {LOCALES.map((locale) => (
        <Link
          aria-current={activeLocale === locale ? "true" : undefined}
          aria-label={t(localeLabels[locale])}
          className={cn(
            "rounded-full px-3 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
            activeLocale === locale &&
              "bg-primary text-primary-foreground hover:text-primary-foreground",
          )}
          href={pathname}
          hrefLang={locale}
          key={locale}
          locale={locale}
        >
          {locale.toUpperCase()}
        </Link>
      ))}
    </div>
  );
}
