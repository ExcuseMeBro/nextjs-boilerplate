import type { Metadata } from "next";
import { Manrope, Oswald } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-fast-i18n";
import { I18nProvider } from "next-fast-i18n/client";
import type React from "react";
import { CLIENT_NAMESPACES, DEFAULT_LOCALE, LOCALES, TRAILING_SLASH } from "@/i18n/config";
import { getClientMessages, getTranslations, setRequestLocale } from "@/i18n/server";
import { cn } from "@/lib/utils";
import { AppProviders } from "./providers";
import "@/styles/globals.css";

const fontSans = Manrope({
  subsets: ["latin", "cyrillic"],
  variable: "--font-sans",
  display: "swap",
});

const fontDisplay = Oswald({
  subsets: ["latin", "cyrillic"],
  variable: "--font-display",
  display: "swap",
});

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "metadata" });

  return {
    title: t("title"),
    description: t("description"),
    icons: {
      icon: "/icon.svg",
      shortcut: "/icon.svg",
      apple: "/icon.svg",
    },
    metadataBase: new URL("https://craftly.uz"),
    openGraph: {
      title: t("title"),
      description: t("description"),
      type: "website",
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;

  if (!hasLocale(LOCALES, locale)) {
    notFound();
  }

  setRequestLocale(locale);
  const messages = await getClientMessages(locale, CLIENT_NAMESPACES);

  return (
    <html lang={locale} suppressHydrationWarning>
      <body
        className={cn(
          "min-h-screen bg-background font-sans antialiased",
          fontSans.variable,
          fontDisplay.variable,
        )}
      >
        <I18nProvider
          defaultLocale={DEFAULT_LOCALE}
          locale={locale}
          locales={LOCALES}
          messages={messages}
          trailingSlash={TRAILING_SLASH}
        >
          <AppProviders>{children}</AppProviders>
        </I18nProvider>
      </body>
    </html>
  );
}
