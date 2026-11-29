import { getTranslations } from "@/i18n/server";

export default async function Loading() {
  const t = await getTranslations("common");

  return (
    <main className="flex min-h-screen items-center justify-center bg-background text-foreground">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-muted border-t-primary" />
      <span className="sr-only">{t("loading")}</span>
    </main>
  );
}
