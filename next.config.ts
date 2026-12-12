import path from "node:path";
import type { NextConfig } from "next";
import { getBuildId } from "./src/platform/build/build-id";

const isProduction = process.env.APP_ENV === "production";

const baselineSecurityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-site" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=31536000; includeSubDomains",
        },
      ]
    : []),
] as const;

const sensitiveHeaders = [
  { key: "Cache-Control", value: "no-store, max-age=0" },
  { key: "Pragma", value: "no-cache" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
] as const;

const nextConfig: NextConfig = {
  generateBuildId: async () => getBuildId(),
  poweredByHeader: false,
  reactStrictMode: true,
  // Let the deployment adapter resolve Postgres.js for its target runtime.
  serverExternalPackages: ["postgres"],
  trailingSlash: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  experimental: {
    globalNotFound: true,
    sri: {
      algorithm: "sha256",
    },
  },
  images: {
    minimumCacheTTL: 2678400,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "media.wyrplay.com",
        pathname: "/questions/v1/**",
        search: "",
      },
    ],
    formats: ["image/avif", "image/webp"],
    ...(process.env.APP_ENV === "test" ? { dangerouslyAllowLocalIP: true } : {}),
  },
  outputFileTracingIncludes: {
    "/*": ["./.runtime/static-inline-hashes.json"],
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.module.rules.push({
        test: /[\\/]zod[\\/].*util\.(js|cjs|mjs)$/,
        use: [
          {
            loader: path.resolve(__dirname, "scripts/webpack-zod-csp-loader.cjs"),
          },
        ],
      });
    }
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...baselineSecurityHeaders,
          ...(!isProduction ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : []),
        ],
      },
      {
        source: "/kids-art/optimized/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/home-art/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=2678400, stale-while-revalidate=86400",
          },
        ],
      },
      {
        source: "/home-fonts/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=2678400, stale-while-revalidate=86400",
          },
        ],
      },
      ...["/finder/fonts/:path*", "/leaderboard-fonts/:path*"].map((source) => ({
        source,
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=2678400, stale-while-revalidate=86400",
          },
        ],
      })),
      ...[
        "/account/:path*",
        "/sign-in",
        "/sign-up",
        "/auth/:path*",
        "/checkout/:path*",
        "/api/account/:path*",
        "/api/auth/:path*",
        "/api/commerce/:path*",
        "/api/webhooks/:path*",
        "/api/wyr/:path*",
        "/api/cron/:path*",
        "/api/internal/:path*",
        "/api/health/:path*",
        "/api/test/:path*",
      ].map((source) => ({ source, headers: [...sensitiveHeaders] })),
      {
        source: "/auth/magic-link/confirm",
        headers: [...sensitiveHeaders, { key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
