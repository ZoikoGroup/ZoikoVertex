import ComingSoon from "@/components/ui/ComingSoon";
import { useTranslations } from "next-intl";

export default function UnitsPage() {
  const t = useTranslations("accessUnits");
  return <ComingSoon title={t("title")} />;
}
