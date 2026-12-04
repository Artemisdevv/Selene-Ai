import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MessageContent from "@/components/MessageContent";

describe("message rendering", () => {
  it("renders GFM tables, LaTeX, and syntax-highlighted fenced code", () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: [
      "| Name | Value |",
      "| --- | ---: |",
      "| answer | 42 |",
      "",
      "Equation: $\\frac{1}{2}$",
      "",
      "```js",
      "const answer = 42;",
      "```",
    ].join("\n") }));
    expect(html).toContain("<table");
    expect(html).toContain("answer");
    expect(html).toContain("katex");
    expect(html).toContain("hljs");
    expect(html).toContain("hljs-keyword");
  });

  it("keeps unsafe links non-navigable and allows normal web sources", () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: "[safe](https://example.com) [unsafe](javascript:alert(1))" }));
    expect(html).toContain('href="https://example.com/"');
    expect(html).not.toContain("href=\"javascript:");
    expect(html).toContain("unsafe");
  });
});
