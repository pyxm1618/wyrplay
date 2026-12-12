"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import {
  getConsentSnapshot,
  getServerConsentSnapshot,
  subscribeConsent,
} from "@/platform/consent/consent-adapter";
import { ADSENSE_AD_CLIENT, setAdSenseChildDirectedMode } from "./adsense-site-code";

export const KIDS_TFAT_AD_SLOT = "4280860351";

/**
 * Dedicated child-directed Google AdSense display unit for the Kids collection.
 *
 * Enforces:
 * - Official Google TFAT child age treatment (`data-tag-for-age-treatment="1"`)
 * - Backward-compatible TFCD tag (`data-tag-for-child-directed-treatment="1"`)
 * - Non-personalized ads lock (`window.adsbygoogle.requestNonPersonalizedAds = 1`)
 * - Strict consent gating (pushes only once after advertising consent resolves)
 */
export function KidsAdSlot() {
  const pushedRef = useRef(false);
  const consent = useSyncExternalStore(
    subscribeConsent,
    getConsentSnapshot,
    getServerConsentSnapshot,
  );

  useEffect(() => {
    setAdSenseChildDirectedMode(true);
    if (consent.advertising !== "granted" || pushedRef.current) return;
    pushedRef.current = true;

    try {
      const queue = (window.adsbygoogle = window.adsbygoogle ?? []);
      queue.requestNonPersonalizedAds = 1;
      queue.push({});
    } catch {
      // AdSense script may reject duplicate or blocked fills; fail silently without breaking UI
    }
  }, [consent.advertising]);

  return (
    <aside
      aria-label="Advertisement"
      data-kids-tfat-ad="true"
      style={{
        width: "100%",
        maxWidth: "1120px",
        margin: "0 auto",
        padding: "16px 20px 28px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          fontSize: "12px",
          lineHeight: 1.4,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: "#526071",
          marginBottom: "8px",
        }}
      >
        Advertisement
      </div>
      <ins
        className="adsbygoogle"
        style={{ display: "block", minHeight: "90px" }}
        data-ad-client={ADSENSE_AD_CLIENT}
        data-ad-slot={KIDS_TFAT_AD_SLOT}
        data-ad-format="auto"
        data-full-width-responsive="true"
        data-tag-for-age-treatment="1"
        data-tag-for-child-directed-treatment="1"
      />
    </aside>
  );
}
