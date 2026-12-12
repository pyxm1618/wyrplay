import type { Metadata } from "next";
import { connection } from "next/server";

import { AdSenseSiteCode } from "@/components/advertising/adsense-site-code";
import { finderConfig } from "@/config/finder.config";
import { routeRegistry } from "@/config/routes.config";
import { isAdSenseRuntimeEnabled } from "@/platform/advertising/adsense-routes";
import { currentSeoEnvironment } from "@/platform/seo/environment-policy";
import { metadataForRoute } from "@/platform/seo/metadata";
import "./finder.css";

export const metadata: Metadata = metadataForRoute(
  routeRegistry,
  "/find-questions",
  currentSeoEnvironment(),
);

export default async function FindQuestionsPage() {
  await connection();
  return (
    <main>
      {isAdSenseRuntimeEnabled() && <AdSenseSiteCode />}
      {finderConfig.surface}
    </main>
  );
}
