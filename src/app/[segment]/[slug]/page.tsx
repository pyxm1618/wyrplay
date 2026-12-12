import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getQuestionsByCollection } from "@/modules/would-you-rather";

import { LandingPage } from "@/components/landing/landing-page";
import { Breadcrumbs } from "@/components/navigation/breadcrumbs";
import { JsonLd } from "@/components/seo/json-ld";
import { container } from "@/components/ui/styles";
import { localeBundle } from "@/config/locales.config";
import { routeRegistry } from "@/config/routes.config";
import { seoLandingPages } from "@/config/seo-landings.config";
import { siteConfig } from "@/config/site.config";
import { localizeLandingSections } from "@/platform/i18n/landing-sections";
import { isSupportedLocale, localePath } from "@/platform/i18n/routing";
import { currentSeoEnvironment } from "@/platform/seo/environment-policy";
import { metadataForLocalizedRoute } from "@/platform/seo/metadata";
import { articleJsonLd, webApplicationJsonLd } from "@/platform/seo/structured-data";

import { KidsRouteShell } from "../kids-route-shell";

type LocalizedLandingProps = {
  readonly params: Promise<{ readonly segment: string; readonly slug: string }>;
};

function localizedRoute(segment: string, slug: string) {
  if (segment === siteConfig.defaultLocale || !isSupportedLocale(siteConfig, segment)) {
    return undefined;
  }
  const route = `/${slug}`;
  const configured = seoLandingPages.some((page) => page.route === route);
  return configured ? { locale: segment, route } : undefined;
}

export function generateStaticParams() {
  return siteConfig.supportedLocales
    .filter((locale) => locale !== siteConfig.defaultLocale)
    .flatMap((segment) =>
      seoLandingPages.map((page) => ({
        segment,
        slug: page.route.replace(/^\//, ""),
      })),
    );
}

export async function generateMetadata({ params }: LocalizedLandingProps): Promise<Metadata> {
  const { segment, slug } = await params;
  const target = localizedRoute(segment, slug);
  if (!target) notFound();
  const bundle = localeBundle(target.locale);
  const copy = bundle?.seo[target.route];
  const isKidsRoute = target.route === "/would-you-rather-questions-for-kids";
  if (!bundle || !copy || (!isKidsRoute && !bundle.landingSections[target.route])) notFound();
  return metadataForLocalizedRoute(
    routeRegistry,
    target.route,
    target.locale,
    copy,
    currentSeoEnvironment(),
  );
}

export default async function LocalizedLandingPage({ params }: LocalizedLandingProps) {
  const { segment, slug } = await params;
  const target = localizedRoute(segment, slug);
  if (!target) notFound();
  const bundle = localeBundle(target.locale);
  const copy = bundle?.seo[target.route];
  const isKidsRoute = target.route === "/would-you-rather-questions-for-kids";
  const configuredSections = bundle?.landingSections[target.route];
  if (!bundle || !copy || (!isKidsRoute && !configuredSections)) notFound();

  const definition = routeRegistry.get(target.route);
  if (definition.class !== "public_indexable") notFound();
  const url = `${routeRegistry.site.canonicalOrigin}${localePath(siteConfig, target.locale, target.route)}`;
  const structuredData =
    definition.pageType === "Article"
      ? articleJsonLd({ headline: copy.h1, url, dateModified: definition.lastModified })
      : webApplicationJsonLd({ name: copy.title, url, description: copy.description });

  if (isKidsRoute) {
    return (
      <>
        <JsonLd value={structuredData} />
        {/* Keep Kids ad-free until verified child-directed advertising protection is explicitly authorized. */}
        <KidsRouteShell questions={getQuestionsByCollection("kids")} />
      </>
    );
  }

  const sections = localizeLandingSections(
    configuredSections!,
    siteConfig,
    target.locale,
    new Set(Object.keys(bundle.seo)),
  );
  const localizedHomeHref = localePath(siteConfig, target.locale, "/");

  return (
    <main>
      <JsonLd value={structuredData} />
      <div className="border-b border-border bg-surface-muted/70">
        <div className={`${container} py-3`}>
          <Breadcrumbs items={[{ label: "Home", href: localizedHomeHref }, { label: copy.h1 }]} />
        </div>
      </div>
      <LandingPage sections={sections} />
    </main>
  );
}
