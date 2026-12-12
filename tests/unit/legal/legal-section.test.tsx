import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LegalSection } from "@/components/legal/legal-section";

describe("LegalSection auto-linking", () => {
  it("renders https URLs and email addresses as clickable links without capturing trailing punctuation", () => {
    const html = renderToStaticMarkup(
      createElement(LegalSection, {
        section: {
          heading: "Contact and External Resources",
          paragraphs: [
            "Visit https://www.wyrplay.com. You may also contact support@wyrplay.com.",
            "Manage settings at https://adssettings.google.com or email support@wyrplay.com for help.",
            "Plain text without links stays plain text.",
          ],
        },
      }),
    );

    expect(html).toContain('<a href="https://www.wyrplay.com"');
    expect(html).toContain(">https://www.wyrplay.com</a>.");
    expect(html).toContain('<a href="mailto:support@wyrplay.com"');
    expect(html).toContain(">support@wyrplay.com</a>.");
    expect(html).toContain('<a href="https://adssettings.google.com"');
    expect(html).toContain("Plain text without links stays plain text.");
  });
});
