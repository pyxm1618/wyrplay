"use client";

import "./kids.css";

import { KidsPage, type Question } from "@/modules/would-you-rather";

export function KidsRouteShell({ questions }: Readonly<{ questions: readonly Question[] }>) {
  return <KidsPage questions={questions} />;
}
