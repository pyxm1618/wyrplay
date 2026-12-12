"use client";

import { useState } from "react";

import { showPrivacySettings } from "@/platform/consent/consent-adapter";

export function PrivacySettingsButton() {
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleClick = () => {
    const result = showPrivacySettings();
    if (result === "unavailable") {
      setFeedback(
        "Privacy dialog is not available in this region or browser session. You can manage cookies in your browser settings.",
      );
    } else {
      setFeedback(null);
    }
  };

  return (
    <li>
      <button
        type="button"
        onClick={handleClick}
        className="text-left text-sm leading-relaxed text-muted transition-colors hover:text-foreground"
      >
        Privacy &amp; cookie settings
      </button>
      {feedback ? (
        <p role="status" className="mt-1.5 max-w-xs text-xs leading-relaxed text-muted">
          {feedback}
        </p>
      ) : null}
    </li>
  );
}
