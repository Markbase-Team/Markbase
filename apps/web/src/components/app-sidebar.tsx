"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ChevronRight, LogOut, Settings } from "lucide-react";
import type { SidebarEntry } from "@markbase/registry";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { DisplayNameField } from "@markbase/ui/display-name-field";
import { JoinLinkField } from "@markbase/ui/join-link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { AppFrame } from "@markbase/ui/app-rail";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@markbase/ui/sidebar";
import { FEATURE_SIDEBAR_SLOTS } from "@/generated/feature-slots";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@markbase/ui/dialog";
import { Button } from "@markbase/ui/button";

/**
 * This shell's frame around the dashboard pages: the shared AppFrame, plus
 * what only the website has — the per-feature sidebar sections generated for
 * this build, the brand, and the signed-in user's row with Settings (where Log
 * out is). The row sits in the rail's footer, or at the foot of the feature's
 * own sidebar when the build has no rail. (The API keys page is still at
 * /dashboard/api-keys; it is just not offered from the menu.)
 *
 * Every shipped entry is openable here, so none are tagged.
 */
export function AppSidebar({
  email,
  instanceUrl,
  featureEntries,
  children,
}: {
  email: string;
  /** This instance's own address; its join link is in Settings unless this is the hosted app. */
  instanceUrl: string;
  /** Contributed by the features this build shipped. See packages/features. */
  featureEntries: SidebarEntry[];
  /** The page. */
  children: ReactNode;
}) {
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const initial = email.trim().charAt(0).toUpperCase() || "?";

  async function logout() {
    await createSupabaseBrowserClient().auth.signOut();
    setSettingsOpen(false);
    router.push("/login");
    router.refresh();
  }

  return (
    <AppFrame
      entries={featureEntries}
      slots={FEATURE_SIDEBAR_SLOTS}
      brand={
        <span className="flex items-center gap-2">
          <Image src="/markbase-logo.png" alt="" width={24} height={24} className="size-6 rounded-md" />
          <span className="text-sm font-bold tracking-tight">Markbase</span>
        </span>
      }
      account={
        // Signed-in user → drop-up → Settings (with Log out). Not modal, and
        // Settings lets the menu close: it used to hold the menu open behind
        // the dialog, so closing Settings left a modal menu that swallowed the
        // page's next click. The desktop's menu is built the same way.
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
                  <div className="flex size-8 items-center justify-center rounded-full border bg-background text-xs font-semibold">
                    {initial}
                  </div>
                  <span className="flex-1 min-w-0 truncate text-left text-[12px] group-data-[collapsible=icon]:hidden">
                    {email}
                  </span>
                  <ChevronRight className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="start"
                sideOffset={8}
                className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
              >
                <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                  <Settings className="size-4" />
                  Settings
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      }
      dialogs={
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader className="border-b-0">
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Signed in as {email}</DialogDescription>
          </DialogHeader>
          <DisplayNameField />
          {instanceUrl !== DEFAULT_APP_URL && <JoinLinkField />}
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
      }
    >
      {children}
    </AppFrame>
  );
}
