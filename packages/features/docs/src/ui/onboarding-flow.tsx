"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@markbase/shared/api-client";
import { OnboardingDialog, type OnboardingStep } from "./onboarding-dialog";
import { MountVaultDialog } from "./mount-vault-form";
import { SHARED_SCOPE } from "./scope";
import type { VaultsPort } from "./ports";
import type { VaultMeta } from "./new-vault-modal";

// Which onboarding steps a person gets, where they are, and the vault picker
// the app menu asks for — the documents shell's part of ./onboarding-dialog.
//
// One modal, in steps. First a vault: "create" for an account with none,
// "mount" on a Mac that has no vault as files yet (offered once per machine).
// Then "connect" for an account that has never seen Connect an agent,
// remembered per account (GET /api/v1/me/profile's connect_modal_seen), so
// once per person, not once per device. Inside an AI app's card (embed) none
// of it: the person is in their agent already.
//
// Where the person is lives here, for the life of the page, not in the shell's
// state: the shell remounts (a route change, the empty state turning into the
// full one, React's development double mount), and state held there would
// close the modal mid-step or open it a second time.

type Onboarding = { steps: OnboardingStep[]; index: number; afterFirstVault: boolean } | null;
let onboardingState: Onboarding = null;
/** Steps have been worked out for this page; never again until a reload. */
let onboardingDecided = false;
/** Whether this account has seen the connect step, once known. */
let connectSeenThisPage: boolean | null = null;
/** This Mac has been told it was offered the "mount" step. */
let mountOfferRecorded = false;
const listeners = new Set<() => void>();

function setOnboarding(next: Onboarding): void {
  onboardingState = next;
  listeners.forEach((l) => l());
}

function useOnboardingState(): Onboarding {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => onboardingState,
    () => null
  );
}

/** A fresh page, for tests: nothing decided, nothing seen, nothing open. */
export function resetOnboardingForTests(): void {
  onboardingState = null;
  onboardingDecided = false;
  connectSeenThisPage = null;
  mountOfferRecorded = false;
  listeners.clear();
}

/** The steps for what is known about the account and this machine. */
export function planOnboarding(input: {
  noVaults: boolean;
  connectSeen: boolean;
  /** Desktop only; null in a browser. */
  machine: { mountedCount: number; offered: boolean } | null;
  mountChoices: number;
}): OnboardingStep[] {
  const connect: OnboardingStep[] = input.connectSeen ? [] : ["connect"];
  if (input.noVaults) return ["create", ...connect];
  const offerMount =
    input.machine !== null && !input.machine.offered && input.machine.mountedCount === 0 && input.mountChoices > 0;
  return [...(offerMount ? (["mount"] as const) : []), ...connect];
}

export function useOnboardingFlow({
  vaultsPort,
  vaults,
  loadingVaults,
  sharedExists,
  embed,
  isDesktop,
  addCreatedVault,
}: {
  vaultsPort: VaultsPort | null;
  vaults: VaultMeta[];
  loadingVaults: boolean;
  sharedExists: boolean;
  embed: boolean;
  isDesktop: boolean;
  /** Put a vault made in the create step into the shell's list. */
  addCreatedVault: (vault: VaultMeta) => void;
}): {
  /** The onboarding modal and the menu's vault picker, for the shell to render. */
  dialogs: ReactNode;
  /** For the "New vault" dialog: a vault made there brings the connect step. */
  onCreatedVault: (vault: VaultMeta) => void;
} {
  const onboarding = useOnboardingState();
  const step = onboarding?.steps[onboarding.index] ?? null;

  // null until the profile answers; one that cannot be read counts as seen, so
  // a failed request never shows the step on every load.
  const [connectSeen, setConnectSeen] = useState<boolean | null>(connectSeenThisPage);
  useEffect(() => {
    if (embed || connectSeenThisPage !== null) return;
    let live = true;
    api.json<{ connect_modal_seen?: boolean }>("/api/v1/me/profile").then(
      (p) => {
        connectSeenThisPage ??= p.connect_modal_seen === true;
        if (live) setConnectSeen(connectSeenThisPage);
      },
      () => {
        if (live) setConnectSeen(true);
      }
    );
    return () => {
      live = false;
    };
  }, [embed]);

  // Desktop: which vaults are here as files, and whether this Mac was offered
  // one before. A failed read counts as offered: never ask on every launch.
  const [machine, setMachine] = useState<{ mounted: Set<string>; offered: boolean } | null>(null);
  useEffect(() => {
    if (!vaultsPort || embed) return;
    let live = true;
    Promise.all([vaultsPort.mounted(), vaultsPort.firstMountOffered()]).then(
      ([mounted, offered]) => {
        if (live) setMachine({ mounted: new Set(mounted.map((m) => m.vaultId)), offered });
      },
      () => {
        if (live) setMachine({ mounted: new Set(), offered: true });
      }
    );
    return () => {
      live = false;
    };
  }, [vaultsPort, embed]);

  const noVaults = !loadingVaults && vaults.length === 0 && !sharedExists;
  const mountChoices = vaults.filter((v) => v.id !== SHARED_SCOPE && !machine?.mounted.has(v.id));

  // Worked out once per page, when everything it depends on is known.
  useEffect(() => {
    if (embed || onboardingDecided || loadingVaults || connectSeen === null) return;
    if (vaultsPort && machine === null) return;
    onboardingDecided = true;
    const steps = planOnboarding({
      noVaults,
      connectSeen,
      machine: vaultsPort && machine ? { mountedCount: machine.mounted.size, offered: machine.offered } : null,
      mountChoices: mountChoices.length,
    });
    if (steps.length > 0) setOnboarding({ steps, index: 0, afterFirstVault: noVaults });
  }, [embed, loadingVaults, connectSeen, machine, noVaults, mountChoices.length, vaultsPort]);

  // Recorded as each step comes up, not as it closes: seen is seen, however
  // it ends.
  useEffect(() => {
    if (step === "connect" && connectSeenThisPage !== true) {
      connectSeenThisPage = true;
      setConnectSeen(true);
      void api.json("/api/v1/me/connect-modal", { method: "POST" }).catch(() => {});
    }
    if (step === "mount" && !mountOfferRecorded && vaultsPort) {
      mountOfferRecorded = true;
      void vaultsPort.markFirstMountOffered().catch(() => {});
    }
  }, [step, vaultsPort]);

  const next = useCallback(() => {
    const o = onboardingState;
    if (!o) return;
    setOnboarding(o.index + 1 < o.steps.length ? { ...o, index: o.index + 1 } : null);
  }, []);
  const close = useCallback(() => setOnboarding(null), []);

  const onCreatedVault = useCallback(
    (vault: VaultMeta) => {
      addCreatedVault(vault);
      if (connectSeenThisPage === false && !embed && !onboardingState) {
        setOnboarding({ steps: ["connect"], index: 0, afterFirstVault: true });
      }
    },
    [addCreatedVault, embed]
  );

  // The app menu's "Mount a Vault…" (desktop): the vault picker, for the
  // vaults not on this Mac yet.
  const [mountRequest, setMountRequest] = useState<{ choices: VaultMeta[]; first: boolean } | null>(null);
  const vaultsRef = useRef(vaults);
  vaultsRef.current = vaults;
  useEffect(() => {
    if (!vaultsPort) return;
    return vaultsPort.onMountRequest(() => {
      void vaultsPort.mounted().then((mounted) => {
        const here = new Set(mounted.map((m) => m.vaultId));
        setMountRequest({
          choices: vaultsRef.current.filter((v) => v.id !== SHARED_SCOPE && !here.has(v.id)),
          first: mounted.length === 0,
        });
      });
    });
  }, [vaultsPort]);

  const dialogs = (
    <>
      <OnboardingDialog
        steps={onboarding?.steps ?? null}
        index={onboarding?.index ?? 0}
        onNext={next}
        onClose={close}
        isDesktop={isDesktop}
        afterFirstVault={onboarding?.afterFirstVault ?? false}
        mountChoices={mountChoices}
        onVaultCreated={addCreatedVault}
      />
      <MountVaultDialog
        open={mountRequest !== null}
        onOpenChange={(o) => {
          if (!o) setMountRequest(null);
        }}
        choices={mountRequest?.choices ?? []}
        isFirstMount={mountRequest?.first ?? false}
      />
    </>
  );

  return { dialogs, onCreatedVault };
}
