"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import type { SidebarEntry } from "@markbase/registry";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { DreamCreditSettings } from "@markbase/docs/ui/dream-credit";
import { DisplayNameField } from "@markbase/ui/display-name-field";
import { JoinLinkField } from "@markbase/ui/join-link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { AccountMenu } from "@markbase/ui/account-menu";
import { AppRail } from "@markbase/ui/app-rail";
import { useSidebar } from "@markbase/ui/sidebar";
import { FEATURE_SIDEBAR_SLOTS } from "@/generated/feature-slots";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@markbase/ui/dialog";
import { Button } from "@markbase/ui/button";

/**
 * This shell's main sidebar: the shared AppRail, plus what only the website
 * has — the per-feature sidebar sections generated for this build, and what is in
 * its Settings. The footer is the shared AccountMenu. (The API keys page is
 * still at /dashboard/api-keys; it is just not offered from the menu.)
 *
 * Who sees which entry is decided in the dashboard layout, which knows both
 * the viewer and the manifests; by the time entries reach here they are
 * already filtered. Every entry is openable here, so none are tagged.
 */
export function AppSidebar({
  email,
  userName,
  instanceUrl,
  featureEntries,
}: {
  email: string;
  /** What they are called, as the Mac app shows it too. */
  userName: string;
  /** This instance's own address; its join link is in Settings unless this is the hosted app. */
  instanceUrl: string;
  /** Contributed by the features this build shipped. See packages/features. */
  featureEntries: SidebarEntry[];
}) {
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { setOpenMobile } = useSidebar();

  async function logout() {
    await createSupabaseBrowserClient().auth.signOut();
    setSettingsOpen(false);
    router.push("/login");
    router.refresh();
  }

  return (
    <AppRail
      entries={featureEntries}
      slots={FEATURE_SIDEBAR_SLOTS}
      footer={
        <AccountMenu
          name={userName}
          onSettings={() => {
            setSettingsOpen(true);
            // On a phone this menu is in the drawer; Settings takes its place.
            setOpenMobile(false);
          }}
          onLogOut={() => void logout()}
        />
      }
    >
      {/* Settings dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader className="border-b-0">
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Signed in as {email}</DialogDescription>
          </DialogHeader>
          <DisplayNameField />
          {instanceUrl !== DEFAULT_APP_URL && <JoinLinkField />}
          <DreamCreditSettings />
          <div>
            <Button
              variant="outline"
              onClick={logout}
              className="w-full justify-start text-destructive hover:text-destructive"
            >
              <LogOut className="size-4" />
              Log out
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppRail>
  );
}
