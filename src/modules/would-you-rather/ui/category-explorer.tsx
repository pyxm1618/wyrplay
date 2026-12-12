import { DocumentBoundaryLink as Link } from "@/components/navigation/document-boundary-link";
import { AUDIENCE_CATEGORIES, OCCASION_CATEGORIES, STYLE_CATEGORIES } from "../data/collections";

export function CategoryExplorer() {
  return (
    <section className="border-t border-border bg-surface-muted/50 py-16 sm:py-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        {/* Heading */}
        <div className="mb-12 text-center">
          <h2 className="font-serif text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Find the Right Would You Rather Questions
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-muted sm:text-base">
            Browse by audience, social setting, or conversational tone.
          </p>
        </div>

        {/* Three-Dimensional Taxonomy */}
        <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
          {/* Dimension 1: By Audience */}
          <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2 border-b border-border pb-3">
              <span className="flex size-7 items-center justify-center rounded-md bg-[#e27d32]/15 text-xs font-bold text-[#9c4307] dark:text-[#f0893f]">
                01
              </span>
              <h3 className="font-serif text-lg font-bold text-foreground">By Audience</h3>
            </div>
            <p className="mb-4 text-xs text-muted">
              Targeted age-appropriate dilemmas for every group dynamic.
            </p>
            <div className="space-y-2.5">
              {AUDIENCE_CATEGORIES.map((item) => (
                <div key={item.id} className="group flex items-start justify-between gap-2">
                  {item.href ? (
                    item.href === "/would-you-rather-questions-for-kids" ? (
                      <a
                        href={item.href}
                        className="text-sm font-semibold text-foreground underline-offset-4 transition hover:text-[#9c4307] dark:hover:text-[#f0893f] hover:underline"
                      >
                        {item.name} →
                      </a>
                    ) : (
                      <Link
                        href={item.href}
                        className="text-sm font-semibold text-foreground underline-offset-4 transition hover:text-[#9c4307] dark:hover:text-[#f0893f] hover:underline"
                      >
                        {item.name} →
                      </Link>
                    )
                  ) : (
                    <Link
                      href={`/find-questions?${new URLSearchParams({ [["teens", "adults"].includes(item.id) ? "age" : "relationship"]: item.id })}`}
                      className="text-sm font-medium text-foreground underline-offset-4 transition hover:text-[#9c4307] dark:hover:text-[#f0893f] hover:underline"
                    >
                      {item.name} →
                    </Link>
                  )}
                  <span className="line-clamp-2 text-right text-[11px] text-muted">
                    {item.description}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Dimension 2: By Occasion */}
          <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2 border-b border-border pb-3">
              <span className="flex size-7 items-center justify-center rounded-md bg-[#19a4b8]/15 text-xs font-bold text-[#0e6d7c] dark:text-[#38c4d8]">
                02
              </span>
              <h3 className="font-serif text-lg font-bold text-foreground">By Occasion</h3>
            </div>
            <p className="mb-4 text-xs text-muted">
              Perfect conversation starters tailored for specific settings.
            </p>
            <div className="space-y-2.5">
              {OCCASION_CATEGORIES.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-2">
                  <Link
                    href={`/find-questions?${new URLSearchParams({ occasion: item.id === "icebreaker" ? "icebreakers" : item.id })}`}
                    className="text-sm font-medium text-foreground underline-offset-4 transition hover:text-[#0e6d7c] dark:hover:text-[#38c4d8] hover:underline"
                  >
                    {item.name} →
                  </Link>
                  <span className="line-clamp-2 text-right text-[11px] text-muted">
                    {item.description}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Dimension 3: By Style */}
          <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2 border-b border-border pb-3">
              <span className="flex size-7 items-center justify-center rounded-md bg-[#e27d32]/15 text-xs font-bold text-[#9c4307] dark:text-[#f0893f]">
                03
              </span>
              <h3 className="font-serif text-lg font-bold text-foreground">By Style</h3>
            </div>
            <p className="mb-4 text-xs text-muted">
              Filter by the energy and intensity level you want.
            </p>
            <div className="space-y-2.5">
              {STYLE_CATEGORIES.map((item) => (
                <div key={item.id} className="group flex items-start justify-between gap-2">
                  {item.href ? (
                    <Link
                      href={item.href}
                      className="text-sm font-semibold text-foreground underline-offset-4 transition hover:text-[#0e6d7c] dark:hover:text-[#38c4d8] hover:underline"
                    >
                      {item.name} →
                    </Link>
                  ) : item.id === "clean" ? (
                    <Link
                      href="/would-you-rather-questions-for-kids"
                      className="text-sm font-medium text-foreground underline-offset-4 transition hover:text-[#0e6d7c] dark:hover:text-[#38c4d8] hover:underline"
                    >
                      {item.name} →
                    </Link>
                  ) : (
                    <Link
                      href={`/find-questions?${new URLSearchParams({ [item.id === "easy" ? "difficulty" : "tone"]: item.id })}`}
                      className="text-sm font-medium text-foreground underline-offset-4 transition hover:text-[#0e6d7c] dark:hover:text-[#38c4d8] hover:underline"
                    >
                      {item.name} →
                    </Link>
                  )}
                  <span className="line-clamp-2 text-right text-[11px] text-muted">
                    {item.description}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
