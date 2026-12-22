import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The create step's title and its form answer "can this host give the vault a
// folder?" the same way — by the vaults port — whatever `isDesktop` says. The
// dev desktop app once showed "choose where it lives on your Mac" above a
// "Download for Mac" button, because the two used different tests.

vi.mock("@markbase/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { Dialog: Pass, DialogContent: Pass, DialogDescription: Pass, DialogHeader: Pass, DialogTitle: Pass };
});

const { OnboardingDialog } = await import("../src/ui/onboarding-dialog");
const { DocsPortsProvider, browserDocsPorts } = await import("../src/ui/ports");
type Ports = Parameters<typeof DocsPortsProvider>[0]["value"];

function render(ports: Ports, isDesktop: boolean): string {
  return renderToStaticMarkup(
    <DocsPortsProvider value={ports}>
      <OnboardingDialog
        steps={["create"]}
        index={0}
        onNext={() => {}}
        isDesktop={isDesktop}
        afterFirstVault={false}
        mountChoices={[]}
        onVaultCreated={() => {}}
      />
    </DocsPortsProvider>
  );
}

describe("onboarding: create your first vault", () => {
  it("without a vaults port, says nothing about the Mac, even when told it is the desktop", () => {
    const html = render(browserDocsPorts, true);
    expect(html).not.toContain("on your Mac");
    expect(html).toContain("Give it a name.");
    expect(html).not.toContain("Local folder");
    // Nor sends a new account off to download the Mac app.
    expect(html).not.toContain("Download for Mac");
  });

  it("with a vaults port, asks where it lives and offers the folder", () => {
    const vaults = {} as NonNullable<Ports["vaults"]>;
    const html = render({ ...browserDocsPorts, vaults }, false);
    expect(html).toContain("Name it and choose where it lives on your Mac.");
    expect(html).toContain("Local folder");
  });
});
