import { siteConfig } from "@/config/site.config";

const adsenseRoutes = new Set(["/"]);
// Kids remains ad-free until verified TFCD/TFAT bootstrap is explicitly approved,
// and stays a separate document boundary so ad or analytics context never crosses into Kids.
const childDirectedBoundaryRoutes = new Set(["/would-you-rather-questions-for-kids"]);

function normalizedOrigin(value: string | undefined): string | undefined {
  return value?.replace(/\/+$/, "");
}

export function isAdSenseRoute(pathname: string): boolean {
  return adsenseRoutes.has(pathname);
}

export function isDocumentBoundaryRoute(pathname: string): boolean {
  return adsenseRoutes.has(pathname) || childDirectedBoundaryRoutes.has(pathname);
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
  return (
    target !== pathname && (isDocumentBoundaryRoute(pathname) || isDocumentBoundaryRoute(target))
  );
}
