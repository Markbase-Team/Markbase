import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The root layout hands Google Analytics the property id; the component decides
// whether to load it (test/google-analytics.test.tsx).

vi.mock("next/font/local", () => ({ default: () => ({ variable: "font-sans" }) }));
vi.mock("@/components/google-analytics", () => ({
  GoogleAnalytics: ({ id }: { id: string }) => <i data-ga={id} />,
}));
vi.mock("@/components/signup-source-capture", () => ({ SignupSourceCapture: () => null }));
vi.mock("@markbase/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/lib/instance-info", () => ({ serverInstanceConfig: () => null }));
const { default: RootLayout } = await import("../src/app/layout");

describe("RootLayout", () => {
  it("renders the page with Google Analytics for the Markbase property", async () => {
    const html = renderToStaticMarkup(await RootLayout({ children: <p>page</p> }));
    expect(html).toContain("<p>page</p>");
    expect(html).toContain('data-ga="G-0BYMHHF3LY"');
  });
});
