"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@markbase/shared/api-client";
import { OnboardingDialog, type OnboardingStep } from "./onboarding-dialog";
import { MountVaultDialog } from "./mount-vault-form";
import { SHARED_SCOPE } from "./scope";
import { OnboardingTour } from "./onboarding-tour";
import type { DefaultOpenerPort, DefaultOpenerStatus, VaultsPort } from "./ports";
import type { VaultMeta } from "./new-vault-modal";

// Which onboarding steps a person gets, where they are, and the vault picker
// the app menu asks for — the documents shell's part of ./onboarding-dialog.
//
// First a vault: "vault" makes one for a new account on the website, without
// asking; "create" asks for its name (and on a Mac its folder); "mount" is for a
// Mac that has no vault as files yet (offered once per machine). On the
// desktop "opener" is next, beside the folder they just chose: opening markdown
// files with the app, asked until answered, once per machine (the host says
// whether there is anything to offer — see DefaultOpenerPort). Then the
// "tour" of the account's first document, before they are asked for an agent, for
// whoever has yet to see the connect step. Then "connect" for an account that has never seen Connect an agent,
// remembered per account (GET /api/v1/me/profile's connect_modal_seen), so
// once per person, not once per device. The tour ends on the agent button, which
// leads straight there ("agents"); what a dream is ("dream") comes before that
// last stop, since connecting an agent takes them out of Markbase. Inside an AI app's card (embed) none of it:
// the person is in their agent already.
//
// Where an agent can chat here (the Mac app, or the website with Markbase's own), all of that after the vault is one
// step: "ask", the first screen (./first-ask), which ends when they ask, start an
// empty page or open a document. The connect step then counts as seen: an agent
// signed in on this Mac works at once, and the others are offered after its first
// change. The "opener" question waits for the next launch, since it would come up
// over the document being written.
//
// Where the person is lives here, for the life of the page, not in the shell's
// state: the shell remounts (a route change, the empty state turning into the
// full one, React's development double mount), and state held there would
// close the modal mid-step or open it a second time.

type Onboarding = {
  steps: OnboardingStep[];
  index: number;
  afterFirstVault: boolean;
  /** What the opener step says, when there is one. */
  opener: DefaultOpenerStatus;
} | null;
let onboardingState: Onboarding = null;
/** Steps have been worked out for this page; never again until a reload. */
let onboardingDecided = false;
/** Whether this account has seen the connect step, once known. */
let connectSeenThisPage: boolean | null = null;
/** This Mac has been told it was offered the "mount" step. */
let mountOfferRecorded = false;
/** The first screen came up on this page: nothing else is asked until a reload. */
let askedHere = false;
/** The first vault has been asked for. */
let makingVault = false;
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

/** Whether the tour is showing: the agent button then opens the panel, and the connect step follows. */
export function useInTour(): boolean {
  const onboarding = useOnboardingState();
  const step = onboarding?.steps[onboarding.index];
  return step === "tour" || step === "agents";
}

/** Show the connect step now, for whoever asked for it. Nothing when a step is showing already. */
export function requestConnect(): void {
  const up = onboardingState;
  // The first screen is not in the way: it is there again afterwards.
  if (up && up.steps[up.index] !== "ask") return;
  setOnboarding({ steps: up ? ["connect", "ask"] : ["connect"], index: 0, afterFirstVault: false, opener: "skip" });
}

/** A fresh page, for tests: nothing decided, nothing seen, nothing open. */
export function resetOnboardingForTests(): void {
  onboardingState = null;
  onboardingDecided = false;
  connectSeenThisPage = null;
  mountOfferRecorded = false;
  makingVault = false;
  askedHere = false;
  listeners.clear();
}

/** The steps for what is known about the account and this machine. */
export function planOnboarding(input: {
  noVaults: boolean;
  connectSeen: boolean;
  /** Desktop only; null in a browser. */
  machine: { mountedCount: number; offered: boolean } | null;
  mountChoices: number;
  /** Desktop only; "skip" in a browser. */
  opener: DefaultOpenerStatus;
  /** An agent can chat beside the documents here. */
  agentHere: boolean;
  /** Only documents shared with them, and no vault of their own for an agent to write in. */
  onlyShared: boolean;
}): OnboardingStep[] {
  const offerMount =
    input.machine !== null && !input.machine.offered && input.machine.mountedCount === 0 && input.mountChoices > 0;
  if (input.agentHere && !input.connectSeen && !input.onlyShared) return [...(input.noVaults ? ([input.machine === null ? "vault" : "create"] as const) : offerMount ? (["mount"] as const) : []), "ask"];
  const connect: OnboardingStep[] = input.connectSeen ? [] : ["tour", "dream", "agents", "connect"];
  const opener: OnboardingStep[] = input.opener === "skip" ? [] : ["opener"];
  // On the website there is nothing to ask about a first vault. One who has been
  // here before and has none deleted it, and is asked.
  if (input.noVaults) return [input.machine === null && !input.connectSeen ? "vault" : "create", ...opener, ...connect];
  return [...(offerMount ? (["mount"] as const) : []), ...opener, ...connect];
}

export function useOnboardingFlow({
  vaultsPort,
  defaultOpenerPort,
  vaults,
  loadingVaults,
  sharedExists,
  embed,
  isDesktop,
  agentHere,
  addCreatedVault,
  userId,
  tourDoc,
  openTourDoc,
  onTourDoc,
  playTourEdit,
}: {
  vaultsPort: VaultsPort | null;
  defaultOpenerPort: DefaultOpenerPort | null;
  vaults: VaultMeta[];
  loadingVaults: boolean;
  sharedExists: boolean;
  embed: boolean;
  isDesktop: boolean;
  /** An agent can chat beside the documents here (the agent port). */
  agentHere: boolean;
  /** Put a vault made in the create step into the shell's list. */
  addCreatedVault: (vault: VaultMeta) => void;
  userId: string | null;
  /** The document the tour happens in; null when the vault has none, undefined until its documents are known. */
  tourDoc: { id: string; title: string } | null | undefined;
  openTourDoc: (doc: { id: string; title: string }) => void;
  /** It is the document on the screen. */
  onTourDoc: boolean;
  /** Have its agent make the edit it kept for the tour. */
  playTourEdit: (docId: string) => Promise<void>;
}): {
  /** The account's first vault is on its way: a moment of nothing to show. */
  settingUp: boolean;
  /** What had to be asked on this page has been, and nothing is being asked now. */
  settled: boolean;
  /** The step about dreams is up, for the shell to show; `nextStep` once it is over. */
  dreamStep: boolean;
  nextStep: () => void;
  /** The first screen is up, for the workspace to show; `endAsk` once they have answered it. */
  askStep: boolean;
  endAsk: () => void;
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

  // Desktop: is there anything to offer about opening markdown files here?
  // null until the host answers; a host that cannot answer has nothing to
  // offer, and a browser never does.
  const [opener, setOpener] = useState<DefaultOpenerStatus | null>(null);
  useEffect(() => {
    if (!defaultOpenerPort || embed) return;
    let live = true;
    defaultOpenerPort.status().then(
      (status) => {
        if (live) setOpener(status);
      },
      () => {
        if (live) setOpener("skip");
      }
    );
    return () => {
      live = false;
    };
  }, [defaultOpenerPort, embed]);

  const [settled, setSettled] = useState(onboardingDecided);
  const noVaults = !loadingVaults && vaults.length === 0 && !sharedExists;
  const mountChoices = vaults.filter((v) => v.id !== SHARED_SCOPE && !machine?.mounted.has(v.id));

  // Worked out once per page, when everything it depends on is known.
  useEffect(() => {
    if (embed || onboardingDecided || loadingVaults || connectSeen === null) return;
    if (vaultsPort && machine === null) return;
    if (defaultOpenerPort && opener === null) return;
    onboardingDecided = true;
    // A browser, or an AI app's card: nothing to offer about files.
    const openerStatus: DefaultOpenerStatus = opener ?? "skip";
    const steps = planOnboarding({
      noVaults,
      connectSeen,
      machine: vaultsPort && machine ? { mountedCount: machine.mounted.size, offered: machine.offered } : null,
      mountChoices: mountChoices.length,
      opener: openerStatus,
      agentHere,
      onlyShared: vaults.length === 0 && sharedExists,
    });
    if (steps.length > 0) setOnboarding({ steps, index: 0, afterFirstVault: noVaults, opener: openerStatus });
    setSettled(true);
  }, [embed, loadingVaults, connectSeen, machine, noVaults, mountChoices.length, vaultsPort, defaultOpenerPort, opener, agentHere, vaults.length, sharedExists]);

  const recordConnectSeen = useCallback(() => {
    if (connectSeenThisPage === true) return;
    connectSeenThisPage = true;
    setConnectSeen(true);
    void api.json("/api/v1/me/connect-modal", { method: "POST" }).catch(() => {});
  }, []);

  // Recorded as each step comes up, not as it closes: seen is seen, however
  // it ends. The opener step is the exception, recorded by its answer
  // (OpenerStep): someone who quit the app in front of it has not said no.
  useEffect(() => {
    if (step === "connect") recordConnectSeen();
    if (step === "ask") askedHere = true;
    if (step === "mount" && !mountOfferRecorded && vaultsPort) {
      mountOfferRecorded = true;
      void vaultsPort.markFirstMountOffered().catch(() => {});
    }
  }, [step, vaultsPort, recordConnectSeen]);

  const next = useCallback(() => {
    const o = onboardingState;
    if (!o) return;
    setOnboarding(o.index + 1 < o.steps.length ? { ...o, index: o.index + 1 } : null);
  }, []);

  // Recorded as it ends, not as it comes up: someone who quit in front of it
  // has not started yet, and gets it again.
  const endAsk = useCallback(() => {
    if (onboardingState?.steps[onboardingState.index] !== "ask") return;
    recordConnectSeen();
    next();
  }, [next, recordConnectSeen]);

  // The vault a new account on the website gets. If it cannot be made, they are
  // asked to make it, where what went wrong can be said.
  useEffect(() => {
    if (step !== "vault" || makingVault) return;
    makingVault = true;
    api.json<{ vault: VaultMeta }>("/api/v1/me/first-vault", { method: "POST" }).then(
      ({ vault }) => {
        addCreatedVault(vault);
        next();
      },
      () => {
        const o = onboardingState;
        if (o) setOnboarding({ ...o, steps: o.steps.map((s) => (s === "vault" ? "create" : s)) });
      }
    );
  }, [step, addCreatedVault, next]);

  // The tour needs its document. An account from before it, or one that
  // deleted it, goes straight on.
  const tourDocId = tourDoc?.id;
  useEffect(() => {
    if ((step !== "tour" && step !== "agents") || tourDoc === undefined) return;
    if (!tourDoc) next();
    else if (step === "tour") openTourDoc(tourDoc);
    // Once per document, not each time the list is read again: they may have opened another since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, tourDoc === undefined, tourDocId, next]);

  const onCreatedVault = useCallback(
    (vault: VaultMeta) => {
      addCreatedVault(vault);
      if (connectSeenThisPage === false && !embed && !onboardingState) {
        setOnboarding({ steps: agentHere ? ["ask"] : ["dream", "connect"], index: 0, afterFirstVault: true, opener: "skip" });
      }
    },
    [addCreatedVault, embed, agentHere]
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
      {(step === "tour" || step === "dream" || step === "agents") && tourDoc && (
        <OnboardingTour userId={userId} surface={isDesktop ? "desktop" : "web"} docTitle={tourDoc.title} onDoc={onTourDoc} playEdit={() => playTourEdit(tourDoc.id)} part={step === "tour" ? "document" : step === "dream" ? "waiting" : "all"} onLast={next} onDone={next} />
      )}
      <OnboardingDialog
        steps={onboarding?.steps ?? null}
        index={onboarding?.index ?? 0}
        onNext={next}
        isDesktop={isDesktop}
        afterFirstVault={onboarding?.afterFirstVault ?? false}
        mountChoices={mountChoices}
        onVaultCreated={addCreatedVault}
        openerStatus={onboarding?.opener === "already" ? "already" : "ask"}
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

  const settingUp = !embed && noVaults && vaultsPort === null && (step === "vault" || (!onboardingDecided && connectSeen === null));
  return { dialogs, onCreatedVault, settingUp, settled: settled && onboarding === null && !askedHere, dreamStep: step === "dream", nextStep: next, askStep: step === "ask", endAsk };
}
