"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * The shell's own chrome, for a feature to place when the shell has nowhere
 * to put it.
 *
 * The account menu and the brand normally live in the app's rail. A build
 * that ships one feature has no rail (see AppFrame): one icon in a column says
 * nothing. Its chrome then moves into that feature's own sidebar, which asks
 * for it here. Null for each piece the shell is still showing itself, and for
 * a frame that has none (a card inside an AI app).
 */
export interface ShellChrome {
  /** The signed-in person, with Settings and Log out. */
  account: ReactNode | null;
  /** The product's mark and name. */
  brand: ReactNode | null;
}

const NONE: ShellChrome = { account: null, brand: null };
const ShellChromeContext = createContext<ShellChrome>(NONE);

export function ShellChromeProvider({ value, children }: { value: ShellChrome; children: ReactNode }) {
  return <ShellChromeContext.Provider value={value}>{children}</ShellChromeContext.Provider>;
}

/** What the shell hands this feature to show. Nothing, outside a provider. */
export function useShellChrome(): ShellChrome {
  return useContext(ShellChromeContext);
}
