"use client";

import { Button } from "@/components/ui/button";
import { useTranslations } from "@/i18n/navigation";
import { showToaster } from "@/lib/customToaster";

export default function ToasterDemo() {
  const t = useTranslations("client");

  return <Button onClick={() => showToaster(t("toastMessage"))}>{t("toastButton")}</Button>;
}
