"use client";

import "./kids.css";

import { KidsAdSlot } from "@/components/advertising/kids-ad-slot";
import { KidsPage, type Question } from "@/modules/would-you-rather";

export function KidsRouteShell({
  questions,
  showChildDirectedAd = false,
}: Readonly<{
  questions: readonly Question[];
  showChildDirectedAd?: boolean;
}>) {
  return (
    <>
      <KidsPage questions={questions} />
      {showChildDirectedAd && <KidsAdSlot />}
    </>
  );
}
