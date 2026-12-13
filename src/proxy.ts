import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

import { isAdSenseRoute, isAdSenseRuntimeEnabled } from "@/platform/advertising/adsense-routes";
import { featuresConfig } from "@/config/features.config";
import { buildContentSecurityPolicy } from "@/platform/security/content-security-policy";
import { STATIC_INLINE_HASHES } from "@/platform/security/static-inline-hashes";

const isDevelopment = process.env.NODE_ENV === "development";
const isProduction = process.env.APP_ENV === "production";

function createNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

const dynamicPathPatterns = [
  /^\/$/,
  /^\/leaderboards(?:\/.*)?$/,
  /^\/test-bench(?:\/.*)?$/,
  /^\/account(?:\/.*)?$/,
  /^\/sign-in(?:\/.*)?$/,
  /^\/sign-up(?:\/.*)?$/,
  /^\/auth(?:\/.*)?$/,
  /^\/checkout(?:\/.*)?$/,
  /^\/api(?:\/.*)?$/,
];

function isDynamicRoute(pathname: string): boolean {
  if (isDevelopment) return true;
  return dynamicPathPatterns.some((pattern) => pattern.test(pathname));
}

let cachedHashes: readonly string[] | null = null;

function readRuntimeHashArtifact(filePath: string): readonly string[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const data = JSON.parse(raw) as { all?: unknown };
    if (!Array.isArray(data.all)) return null;
    const hashes = data.all.filter((hash): hash is string => typeof hash === "string");
    return hashes.length > 0 ? hashes : null;
  } catch {
    return null;
  }
}

function getStaticInlineHashes(): readonly string[] {
  if (cachedHashes) return cachedHashes;

  const runtimePaths = [
    path.resolve(process.cwd(), ".runtime/static-inline-hashes.json"),
    path.resolve(process.cwd(), ".next/static-inline-hashes.json"),
  ];

  for (const filePath of runtimePaths) {
    const runtimeHashes = readRuntimeHashArtifact(filePath);
    if (runtimeHashes) {
      cachedHashes = runtimeHashes;
      return cachedHashes;
    }
  }

  if (isProduction) {
    console.error(
      "[proxy] Failed to load runtime CSP hash artifact (.runtime/static-inline-hashes.json); falling back to bundled STATIC_INLINE_HASHES.",
    );
  }

  // Safe fallback for environments that do not package the runtime artifact.
  // The normal Cloudflare production path is the generated JSON above.
  cachedHashes = STATIC_INLINE_HASHES;
  return cachedHashes;
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isAdSensePage = isAdSenseRoute(pathname);
  const adsense = isAdSenseRuntimeEnabled() && isAdSensePage;
  const isDynamic = isDynamicRoute(pathname) || isAdSensePage;
  const nonce = isDynamic ? createNonce() : undefined;
  const hashes = !isDynamic ? getStaticInlineHashes() : undefined;

  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce,
    hashes,
    adsense,
    development: isDevelopment,
    production: isProduction,
    analytics: {
      ga4: featuresConfig.analytics.enabled && featuresConfig.analytics.ga4,
      clarity: featuresConfig.analytics.enabled && featuresConfig.analytics.clarity,
    },
    turnstile: isDynamic && featuresConfig.auth.enabled && featuresConfig.auth.magicLink,
  });

  const requestHeaders = new Headers(request.headers);
  if (nonce) {
    requestHeaders.set("x-nonce", nonce);
  } else {
    requestHeaders.delete("x-nonce");
  }
  requestHeaders.set("content-security-policy", contentSecurityPolicy);

  if (isProduction && (pathname === "/test-bench" || pathname.startsWith("/test-bench/"))) {
    const response = new NextResponse(null, { status: 404 });
    response.headers.set("content-security-policy", contentSecurityPolicy);
    return response;
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", contentSecurityPolicy);
  return response;
}

export const config = {
  matcher: [
    {
      source:
        "/((?!_next/static|_next/image|favicon\\.ico|favicon-.*\\.png|apple-touch-icon\\.png|android-chrome-.*\\.png|brand/|og/).*)",
    },
  ],
};
