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

type FindQuestionsPageProps = {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const CHILD_AGE_PARAMS = new Set(["kids", "4-6", "7-9", "10-12"]);

function isChildDirectedFinderQuery(
  params: Record<string, string | string[] | undefined> | undefined,
): boolean {
  if (!params) return false;
  const age = (Array.isArray(params.age) ? params.age[0] : params.age)?.toLowerCase();
  const collection = (
    Array.isArray(params.collection) ? params.collection[0] : params.collection
  )?.toLowerCase();
  return Boolean((age && CHILD_AGE_PARAMS.has(age)) || collection === "kids");
}

export default async function FindQuestionsPage({ searchParams }: FindQuestionsPageProps) {
  await connection();
  const params = searchParams ? await searchParams : undefined;
  const childDirectedQuery = isChildDirectedFinderQuery(params);
  return (
    <main>
      {isAdSenseRuntimeEnabled() && <AdSenseSiteCode childDirected={childDirectedQuery} />}
      {finderConfig.surface}
    </main>
  );
}
