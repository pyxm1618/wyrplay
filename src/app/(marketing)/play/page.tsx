import type { Metadata } from "next";
import { connection } from "next/server";

import { AdSenseSiteCode } from "@/components/advertising/adsense-site-code";
import { playConfig } from "@/config/play.config";
import { routeRegistry } from "@/config/routes.config";
import { isKidsCollectionQuestion, QUESTIONS_DATABASE } from "@/modules/would-you-rather";
import { isAdSenseRuntimeEnabled } from "@/platform/advertising/adsense-routes";
import { currentSeoEnvironment } from "@/platform/seo/environment-policy";
import { metadataForRoute } from "@/platform/seo/metadata";
import "./play.css";

export const metadata: Metadata = metadataForRoute(routeRegistry, "/play", currentSeoEnvironment());

type PlayPageProps = {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function hasKidsQuestionInSetParam(setParam: string | string[] | undefined): boolean {
  const raw = Array.isArray(setParam) ? setParam[0] : setParam;
  if (!raw) return false;
  const tokens = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;

  const ids = new Set(
    tokens.map((token) =>
      /^\d+$/.test(token) ? `wyr-${token.padStart(6, "0")}` : token.toLowerCase(),
    ),
  );
  return QUESTIONS_DATABASE.some((q) => ids.has(q.id) && isKidsCollectionQuestion(q));
}

export default async function Page({ searchParams }: PlayPageProps) {
  await connection();
  const params = searchParams ? await searchParams : undefined;
  const childDirectedDeck = hasKidsQuestionInSetParam(params?.set);
  return (
    <main>
      {isAdSenseRuntimeEnabled() && <AdSenseSiteCode childDirected={childDirectedDeck} />}
      {playConfig.surface}
    </main>
  );
}
