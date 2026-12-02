import { getCurrentUser } from "@/lib/supabase/server";
import { instanceUrl } from "@/lib/instance-url";
import { parseFeatures, visibleSidebar } from "@markbase/registry/runtime";
import { AppSidebar } from "@/components/app-sidebar";
import { FEATURE_PROVIDERS } from "@/generated/feature-slots";
import { PromptDialogMount } from "@/components/prompt-dialog-mount";
import { NextNavigation } from "@/components/next-navigation";
import { AppFrame } from "@markbase/ui/app-rail";
import { inEmbedFrame } from "@/lib/embed-mode";
import { ReportAppOpen } from "@markbase/ui/report-app-open";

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
      {/* Inside a card's frame (lib/embed-mode) the app is the documents
          surface alone: no rail, no account menu, no settings. Otherwise the
          frame has the rail when the build ships more than one feature, and
          the account menu moves into the feature's sidebar when it does not
          (AppFrame). One layout at every width: a rail shrinks to icons on a
          small screen and nothing else changes. */}
      {embed ? (
        <AppFrame entries={[]} account={null} brand={null}>
          {children}
        </AppFrame>
      ) : (
        <AppSidebar email={email} instanceUrl={url} featureEntries={features}>
          {children}
        </AppSidebar>
      )}
      {/* Once a day per place: browser, desktop app, or a card inside an AI app. */}
      <ReportAppOpen embedded={embed} />
    </PromptDialogMount>
      </NextNavigation>
    </FeatureProviders>
  );
}
