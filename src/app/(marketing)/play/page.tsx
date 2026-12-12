import type { Metadata } from "next";
import { connection } from "next/server";

import { AdSenseSiteCode } from "@/components/advertising/adsense-site-code";
import { playConfig } from "@/config/play.config";
import { routeRegistry } from "@/config/routes.config";
import { isAdSenseRuntimeEnabled } from "@/platform/advertising/adsense-routes";
import { currentSeoEnvironment } from "@/platform/seo/environment-policy";
import { metadataForRoute } from "@/platform/seo/metadata";
import "./play.css";

export const metadata: Metadata = metadataForRoute(routeRegistry, "/play", currentSeoEnvironment());

export default async function Page() {
  await connection();
  return (
    <main>
      {isAdSenseRuntimeEnabled() && <AdSenseSiteCode />}
      {playConfig.surface}
    </main>
  );
}
