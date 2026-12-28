"use client";

import { CopyButton } from "@markbase/ui/copy-button";

// How a developer runs a dream over documents of their own, from nothing to
// what it found. The calls are the ones the app makes (handlers/dream-runs.ts).

interface Step {
  /** Whether it fills the vault, or dreams over it. */
  part: "documents" | "dream";
  title: string;
  /** What to know before running it. */
  about: string;
  command: string;
}

/** The steps for an instance at `base`, each a command to paste in a terminal with curl and jq. */
export function dreamApiSteps(base: string): Step[] {
  const api = `${base}/api/v1`;
  const json = `-H "$AUTH" -H 'content-type: application/json'`;
  return [
    {
      part: "documents",
      title: "Make a vault",
      about: "A vault holds the documents a dream reads. Leaving out the Welcome document keeps it out of your results.",
      command: `export MARKBASE="${api}" AUTH="Authorization: Bearer YOUR_KEY"\nVAULT=$(curl -s "$MARKBASE/vaults" ${json} -d '{"name":"Support","welcome":false}' | jq -r .vault.id)`,
    },
    {
      part: "documents",
      title: "Add your documents to it",
      about: "One call each, as markdown. Keep the id you get back: it is how you change that document later.",
      command: `curl -s "$MARKBASE/docs" ${json} -d '{"vault_id":"'$VAULT'","title":"Refund policy","content":"Refunds take 30 days."}' | jq -r .doc.id\ncurl -s "$MARKBASE/docs" ${json} -d '{"vault_id":"'$VAULT'","title":"FAQ","content":"Refunds take 14 days."}' | jq -r .doc.id`,
    },
    {
      part: "dream",
      title: "Start a run",
      about: "It reads what is new or changed since the last run, and takes minutes to hours.",
      command: `RUN=$(curl -s -X POST "$MARKBASE/vaults/$VAULT/runs" -H "$AUTH" | jq -r .id)`,
    },
    {
      part: "dream",
      title: "Follow it",
      about: "Ask until status is completed. The answer then lists the documents, pages and findings the run changed.",
      command: `curl -s "$MARKBASE/vaults/$VAULT/runs/$RUN" -H "$AUTH" | jq`,
    },
    {
      part: "dream",
      title: "Read what it found",
      about: "Findings are where two documents disagree, with the exact passages. Pages gather what the vault says about each subject, with sources.",
      command: `curl -s "$MARKBASE/vaults/$VAULT/findings" -H "$AUTH" | jq\ncurl -s "$MARKBASE/vaults/$VAULT/pages" -H "$AUTH" | jq`,
    },
  ];
}

const PARTS: Record<Step["part"], string> = { documents: "Put your documents in a vault", dream: "Dream over the vault" };

export function DreamApiGuide({ base }: { base: string }) {
  const steps = dreamApiSteps(base);
  return (
    <section className="mt-8" data-testid="dream-api-guide">
      <h3 className="text-base font-semibold">Run your first dream</h3>
      <p className="mt-1 text-sm text-muted-foreground">Paste these in a terminal, in order, with your key in the first one. They need curl and jq.</p>
      <ol className="mt-4 space-y-4">
        {steps.map((step, i) => (
          <li key={step.title}>
            {step.part !== steps[i - 1]?.part && <h4 className="mb-2 pt-2 text-sm font-semibold">{PARTS[step.part]}</h4>}
            <p className="text-sm font-medium">
              {i + 1}. {step.title}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">{step.about}</p>
            <div className="mt-2 flex items-start gap-1 rounded-md border bg-card p-2">
              <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-5">{step.command}</pre>
              <CopyButton text={step.command} label={`Copy: ${step.title}`} iconOnly />
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-sm text-muted-foreground">
        A dream corrects outdated text as a tracked change you can accept or reject. Edits your key makes to an existing document are tracked changes too. Until one is accepted, the dream does not correct other documents from it. Accept yours with <code className="font-mono">POST /docs/:id/revisions/accept</code>.
      </p>
    </section>
  );
}
