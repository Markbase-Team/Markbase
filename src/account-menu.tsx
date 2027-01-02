"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, LogOut, Settings } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./sidebar";

/** How long the menu stays when the pointer leaves it: enough to cross the gap between it and its row. */
const GRACE_MS = 150;

/**
 * The foot of the main sidebar (AppRail's `footer`), on the website and in the
 * Mac app: who is signed in, and a menu with Settings and Log out. What Settings
 * holds and how to log out are the shell's.
 */
export function AccountMenu({ name, onSettings, onLogOut }: { name: string; onSettings: () => void; onLogOut: () => void }) {
  // It opens when a mouse is on it, and stays while the mouse is on the menu or its row.
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => clearTimeout(closing.current), []);
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(closing.current);
      setOpen(true);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(closing.current);
      closing.current = setTimeout(() => setOpen(false), GRACE_MS);
    },
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
          <DropdownMenuTrigger
            asChild
            ref={trigger}
            {...hover}
            // The mouse has opened it by being here: a click must not close it again.
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && open) e.preventDefault();
            }}
          >
            <SidebarMenuButton size="lg" tooltip={`Signed in as ${name}`} className="data-[state=open]:bg-sidebar-accent">
              <div className="flex size-8 items-center justify-center rounded-full border bg-background text-xs font-semibold">
                {name.trim().charAt(0).toUpperCase() || "?"}
              </div>
              <span className="flex-1 min-w-0 truncate text-left text-[12px] group-data-[collapsible=icon]:hidden">{name}</span>
              <ChevronRight className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            sideOffset={8}
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
            {...hover}
            onPointerDownOutside={(e) => {
              const { pointerType, target } = e.detail.originalEvent;
              if (pointerType === "mouse" && trigger.current?.contains(target as Node)) e.preventDefault();
            }}
          >
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Signed in as <span className="font-medium text-foreground">{name}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onSettings}>
              <Settings className="size-4" />
              Settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onLogOut}>
              <LogOut className="size-4" />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
