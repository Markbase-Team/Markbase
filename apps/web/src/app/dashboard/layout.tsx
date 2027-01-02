import { getCurrentUser } from "@/lib/supabase/server";
import { ownerDisplayName } from "@markbase/docs/server";
import { instanceUrl } from "@/lib/instance-url";
import { parseFeatures, visibleSidebar } from "@markbase/registry/runtime";
import { AppSidebar } from "@/components/app-sidebar";
import { FEATURE_PROVIDERS } from "@/generated/feature-slots";
import { PromptDialogMount } from "@/components/prompt-dialog-mount";
import { NextNavigation } from "@/components/next-navigation";
import { SidebarInset, SidebarProvider } from "@markbase/ui/sidebar";
import { inEmbedFrame } from "@/lib/embed-mode";
import { ReportAppOpen } from "@markbase/ui/report-app-open";
import { PartnerPerkBanner } from "@/components/partner";

/**
 * Whatever the shipped features contributed, wrapped outermost-first.
 *
 * The layout used to mount ProjectsProvider by name and seed it with a
 * server-side query — which meant a release that dropped projects would not
 * compile. It now knows only that features may need providers, and the
 * generated map says which.
 */
function FeatureProviders({ children }: { children: React.ReactNode }) {
  return FEATURE_PROVIDERS.reduceRight(
    (tree, P) => <P>{tree}</P>,
    children as React.ReactNode
  );
}

export default async function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Middleware guarantees a signed-in user here; fall back gracefully.
  const [user, url, embed] = await Promise.all([getCurrentUser(), instanceUrl(), inEmbedFrame()]);
  const email = user?.email ?? "";
  const userName = user && !embed ? await ownerDisplayName(user.id, email) : "";

  // Which features this build shipped, and what they put in the sidebar.
  // next.config.ts inlined the set at build time; nothing here touches disk.
  // Shipped decides what is listed; an entry naming a feature flag is then
  // shown by the rail only to the people the flag is on for.
  const features = visibleSidebar(parseFeatures(process.env.MARKBASE_FEATURES_JSON));

  return (
    <FeatureProviders>
      {/* Feature packages navigate through this port rather than importing
          next/navigation — see @markbase/ui/navigation. */}
      <NextNavigation>
      <PromptDialogMount>
      {/* Always an icon rail: held closed, so nothing expands it, and each
          icon names itself in a tooltip on hover (AppRail). `--app-header-h`
          offsets the rail's fixed top so it begins below the full-width
          AppHeader. On a phone the rail is a drawer, and
          `--menu-button-inset` keeps room for the button that opens it at the
          start of each page's top bar (MenuButtonRoom); in a card there is
          no button. */}
      <SidebarProvider
        open={false}
        style={{ "--app-header-h": "2.75rem", ...(!embed && { "--menu-button-inset": "2.25rem" }) } as React.CSSProperties}
      >
        {/* Inside a card's frame (lib/embed-mode) the app is the documents
            surface alone: no rail, no account menu, no settings. */}
        {!embed && <AppSidebar email={email} userName={userName} instanceUrl={url} featureEntries={features} />}
        {/* One layout at every width: on a phone the rail beside it becomes a
            drawer behind a menu button (AppRail) and nothing else changes. */}
        <SidebarInset className="min-w-0">{children}</SidebarInset>
        {/* An account a partner sent sees its perk, until it dismisses it.
            It floats: the pages below fill the window exactly. */}
        {!embed && <PartnerPerkBanner />}
        {/* Once a day per place: browser, desktop app, or a card inside an AI app. */}
        <ReportAppOpen embedded={embed} />
      </SidebarProvider>
    </PromptDialogMount>
      </NextNavigation>
    </FeatureProviders>
  );
}
