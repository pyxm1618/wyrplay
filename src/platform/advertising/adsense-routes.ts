import { siteConfig } from "@/config/site.config";

// Strictly general-audience editorial/discovery pages eligible for Google AdSense Auto Ads.
// Interactive mixed-pool tools (/find-questions, /play, /print) remain ad-free so child age
// filters and Kids question decks can never be served untagged general Auto Ads.
const generalAdSenseRoutes = new Set([
  "/",
  "/leaderboards",
  "/questions",
  "/funny-would-you-rather-questions",
  "/hard-would-you-rather-questions",
  "/would-you-rather-questions-for-friends",
  "/would-you-rather-questions-for-couples",
]);

// Kids uses a dedicated child-directed TFAT/TFCD manual ad unit (Auto Ads excluded)
// and stays on a separate document boundary so general ad/analytics context never crosses into Kids.
const childDirectedAdSenseRoutes = new Set(["/would-you-rather-questions-for-kids"]);

type DocumentPolicyBucket = "general_adsense" | "kids_tfat" | "no_ads";

function normalizedOrigin(value: string | undefined): string | undefined {
  return value?.replace(/\/+$/, "");
}

function policyBucket(pathname: string): DocumentPolicyBucket {
  if (childDirectedAdSenseRoutes.has(pathname)) return "kids_tfat";
  if (generalAdSenseRoutes.has(pathname)) return "general_adsense";
  return "no_ads";
}

export function isGeneralAdSenseRoute(pathname: string): boolean {
  return generalAdSenseRoutes.has(pathname);
}

export function isChildDirectedAdSenseRoute(pathname: string): boolean {
  return childDirectedAdSenseRoutes.has(pathname);
}

export function isAdSenseRoute(pathname: string): boolean {
  return generalAdSenseRoutes.has(pathname) || childDirectedAdSenseRoutes.has(pathname);
}

export function isDocumentBoundaryRoute(pathname: string): boolean {
  return isAdSenseRoute(pathname);
}

export function isAdSenseRuntimeEnabled(): boolean {
  const enabledTestRuntime =
    process.env.APP_ENV === "test" && process.env.CREAT_WEB_E2E_ENABLED_FEATURES === "1";
  if (enabledTestRuntime) return true;

  return (
    process.env.APP_ENV === "production" &&
    normalizedOrigin(process.env.APP_ORIGIN) === normalizedOrigin(siteConfig.canonicalOrigin)
  );
}

export function crossesDocumentBoundary(pathname: string, href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//")) return false;
  const target = href.split(/[?#]/)[0] || "/";
  if (target === pathname) return false;
  return policyBucket(pathname) !== policyBucket(target);
}
