"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
  getConsentSnapshot,
  getServerConsentSnapshot,
  subscribeConsent,
} from "@/platform/consent/consent-adapter";

export const ADSENSE_PUBLISHER_ID = "pub-2804737462866511";
export const ADSENSE_AD_CLIENT = `ca-${ADSENSE_PUBLISHER_ID}`;

const siteCodeUrl = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_AD_CLIENT}`;
const fundingChoicesCmpUrl = `https://fundingchoicesmessages.google.com/i/${ADSENSE_PUBLISHER_ID}?ers=1`;

type AdSenseQueue = unknown[] & {
  pauseAdRequests?: number;
  requestNonPersonalizedAds?: number;
};

declare global {
  interface Window {
    adsbygoogle?: AdSenseQueue;
    __wyrplay_ad_pause_state?: number;
    __wyrplay_ad_child_directed?: number;
  }
}

let currentAdPauseState = 1;
let currentChildDirectedMode = false;

export function getAdSensePauseState(): number {
  return currentAdPauseState;
}

export function setAdSenseChildDirectedMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  currentChildDirectedMode = enabled;
  if (enabled) {
    const queue = (window.adsbygoogle = (window.adsbygoogle ?? []) as AdSenseQueue);
    queue.requestNonPersonalizedAds = 1;
    window.__wyrplay_ad_child_directed = 1;
  }
}

export function setAdSensePauseState(paused: boolean): void {
  if (typeof window === "undefined") return;
  currentAdPauseState = paused ? 1 : 0;
  // Official Google AdSense API: pause ad serving until advertising consent is granted
  const queue = (window.adsbygoogle = (window.adsbygoogle ?? []) as AdSenseQueue);
  if (currentChildDirectedMode) {
    queue.requestNonPersonalizedAds = 1;
  }
  queue.pauseAdRequests = currentAdPauseState;
  window.__wyrplay_ad_pause_state = currentAdPauseState;
}

// Immediately synchronize pause state whenever consent adapter notifies outside React cycle
if (typeof window !== "undefined") {
  setAdSensePauseState(getConsentSnapshot().advertising !== "granted");
  subscribeConsent(() => {
    setAdSensePauseState(getConsentSnapshot().advertising !== "granted");
  });
}

function getScriptNonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  for (const s of Array.from(document.scripts)) {
    if (s.nonce) return s.nonce;
  }
  return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
}

export function AdSenseSiteCode({
  childDirected = false,
}: Readonly<{ childDirected?: boolean }> = {}) {
  const consent = useSyncExternalStore(
    subscribeConsent,
    getConsentSnapshot,
    getServerConsentSnapshot,
  );

  // Synchronize AdSense ad-request pause state and child-directed non-personalized lock
  useEffect(() => {
    setAdSenseChildDirectedMode(childDirected);
    setAdSensePauseState(consent.advertising !== "granted");
  }, [childDirected, consent.advertising]);

  // Bootstrap Google Funding Choices CMP independently of pauseAdRequests so consent
  // resolves without deadlocking, then bootstrap AdSense site script.
  useEffect(() => {
    setAdSenseChildDirectedMode(childDirected);
    setAdSensePauseState(getConsentSnapshot().advertising !== "granted");

    const nonce = getScriptNonce();
    if (!nonce) return;

    if (!document.querySelector(`script[src="${fundingChoicesCmpUrl}"]`)) {
      const cmpScript = document.createElement("script");
      cmpScript.nonce = nonce;
      cmpScript.src = fundingChoicesCmpUrl;
      cmpScript.async = true;
      document.head.appendChild(cmpScript);
    }

    if (!document.querySelector(`script[src="${siteCodeUrl}"]`)) {
      const adScript = document.createElement("script");
      adScript.nonce = nonce;
      adScript.src = siteCodeUrl;
      adScript.async = true;
      adScript.crossOrigin = "anonymous";
      if (childDirected) {
        adScript.setAttribute("data-tag-for-age-treatment", "1");
        adScript.setAttribute("data-tag-for-child-directed-treatment", "1");
      }
      document.head.appendChild(adScript);
    }
  }, [childDirected]);

  return null;
}
