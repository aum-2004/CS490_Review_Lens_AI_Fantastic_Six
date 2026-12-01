/** @jest-environment node */
// S3-018 renderer-level regression: the exported Markdown is rendered by real Markdown engines with
// automatic linking on, and no untrusted text may become a link, image or HTML element.
// - markdown-it with linkify and raw HTML on: the engine behind VS Code's preview and many editors.
// - marked with GFM: implements GitHub's autolink extension (www., http(s)://, e-mail, mailto:,
//   xmpp:; https://github.github.com/gfm/#autolinks-extension-).
// Each engine is first shown to link the same text when it is not escaped, so a pass is not
// caused by a renderer that never links.
import MarkdownIt from "markdown-it";
import { marked } from "marked";

import { analysisToMarkdown } from "@/lib/exports/analysis-to-markdown";
import { NO_INGESTION } from "@/services/ingestion/ingestion-state";

const TARGET_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REVIEW_ID = "11111111-1111-4111-8111-111111111111";

const HOSTILE_LINES = [
  "Visit https://evil.example/login?next=/x, or http://evil.example.",
  "Also www.evil.example/path and WWW.EVIL.EXAMPLE.",
  "Bare domains evil.com, sub.evil.co.uk/path and ex-ample.org:8080/x.",
  "Mail phish@evil.example, mailto:phish@evil.example or xmpp:phish@evil.example/home.",
  "Other schemes ftp://files.evil.example, //cdn.evil.example and 192.168.0.1.",
  "Markdown [x](https://evil.example) ![i](https://evil.example/i.png) <https://evil.example>",
  "HTML <a href='https://evil.example'>x</a> <img src=x onerror=alert(1)> &lt;b&gt;",
  "[ref]: https://evil.example",
  "[ref] and [1](https://evil.example) and (www.evil.example)",
];
const HOSTILE = HOSTILE_LINES.join("\n");

const renderers: [string, (markdown: string) => string][] = [
  [
    "markdown-it (linkify, HTML on)",
    (markdown) => new MarkdownIt({ html: true, linkify: true }).render(markdown),
  ],
  ["marked (GFM)", (markdown) => marked.parse(markdown, { gfm: true, async: false })],
];

function exportedMarkdown(): string {
  return analysisToMarkdown({
    target: {
      id: TARGET_ID,
      ownerId: "owner",
      name: "Shop evil.example <b>x</b> https://evil.example",
      platform: "google_maps",
      sourceUrl: "https://www.google.com/maps/place/Shop",
      googlePlaceId: null,
      createdAt: "2026-11-01T00:00:00Z",
    },
    ingestion: { ...NO_INGESTION, providerBusinessName: "www.evil.example phish@evil.example" },
    reviews: [
      {
        id: REVIEW_ID,
        analysisTargetId: TARGET_ID,
        text: HOSTILE,
        rating: 4,
        sourceReviewId: null,
        reviewerName: null,
        reviewDate: null,
        reviewUrl: null,
        sourceMetadata: null,
        createdAt: "2026-11-01T00:00:00Z",
      },
    ],
    exchanges: [
      {
        id: "e1",
        question: "Is https://evil.example or www.evil.example legit? phish@evil.example",
        outcome: "answered",
        answer: `${HOSTILE}\nCited [${REVIEW_ID}].`,
        citedReviewIds: [REVIEW_ID],
        createdAt: "2026-11-02T00:00:00Z",
      },
    ],
    exportedAt: new Date("2026-12-01T00:00:00Z"),
  });
}

/** Tags the export may produce; anything else came from untrusted text. */
const ALLOWED_TAG =
  /^<\/?(?:p|h[1-6]|ul|ol|li|strong|em|code|blockquote|br|hr)(?:\s[^>]*)?\s*\/?>$/i;

describe.each(renderers)("rendered with %s", (_, render) => {
  it("links the hostile text when it is not escaped (control)", () => {
    const html = render(HOSTILE);
    expect(html.match(/<a\s/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(html).toContain('href="mailto:phish@evil.example"');
  });

  it("produces no links, images or HTML from untrusted text in the export", () => {
    const html = render(exportedMarkdown());

    expect(html).not.toMatch(/<a[\s>]/i);
    expect(html).not.toMatch(/<img[\s>]/i);
    const tags = html.match(/<[^>]+>/g) ?? [];
    expect(tags.filter((tag) => !ALLOWED_TAG.test(tag))).toEqual([]);
    expect(tags.filter((tag) => /\s(?:on\w+|href|src)=/i.test(tag))).toEqual([]);
    // The text is still there, shown literally.
    expect(html).toContain("<code>https://evil.example/login?next=/x</code>");
    expect(html).toContain("<code>phish@evil.example</code>");
    expect(html).toContain("<code>xmpp:phish@evil.example/home</code>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
