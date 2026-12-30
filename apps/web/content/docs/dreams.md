# Dreams from the API

A dream reads the documents in a vault, corrects text that is out of date, marks
where documents disagree, and keeps one index of what is where. Your documents
stay in your Markbase vault: a dream reads and corrects them there.

[Get a key](/docs/api#get-a-key) first, and put your documents in a vault. The
key needs Editor or Owner access, and the vault has to be your own. The
examples use the `MARKBASE`, `AUTH` and `VAULT` values from
[Use the API](/docs/api).

## What it costs

Every account gets a free credit for dreams. It lasts 7 days from the
account's first dream. The Pro and Team plans have a number of documents that
dreams read each month instead. See [Pricing](https://markbase.so/pricing).

`GET /vaults/:id/runs` says what is left, in `credit` or `monthly`.

## Start a run

```bash
RUN=$(curl -s -X POST "$MARKBASE/vaults/$VAULT/runs" -H "$AUTH" | jq -r .id)
```

A run reads what is new or changed since the last one, and nothing in the
vault's Private folder. It takes minutes to hours.

## Follow it

```bash
curl -s "$MARKBASE/vaults/$VAULT/runs/$RUN" -H "$AUTH" | jq
```

Ask every minute or so while `status` is `running`. Once it is `completed`,
`changes` lists the documents, pages and findings the run changed. A run can
also end as `failed` or `stopped`.

To stop a run, send `DELETE` to the same address.

## Read what it found

```bash
curl -s "$MARKBASE/vaults/$VAULT/findings" -H "$AUTH" | jq
```

Findings are where two documents disagree, with the exact passages.

The dream keeps one file of its own: `__index__.md`, the vault's index. Under
"Where to look" it says which document holds what, so an agent reads it first. Under that it lists what needs you. It is never published or shared.

```bash
curl -s "$MARKBASE/vaults/$VAULT/pages/__index__" -H "$AUTH" | jq -r .page.content
```

## Files it fills in

You decide which other files there are. Put a file in `dream/Template` with
the headings you want, and under each a quoted line that says what belongs
there. In a team's vault everyone can open and edit it:

```markdown
---
readers: team
---

## Plans

> Each plan with its price and limits.

## Trial

> How long it is, and what happens after it.
```

A dream fills `dream/Template/Pricing.md` in as `dream/Pricing.md`, one short
line a fact, each with its source. It never changes the template. A section no
document says anything about is left out until one does. Later dreams change
only what your documents changed, as tracked changes. Change the template, and
the next dream looks at every section again.

Leave out `readers: team` when people outside your team will read the file: it
then leaves out what only your team can use. Agents are sent to these files
first.

In the app, press New template in the Dream window. Say what the file should
keep and Markbase writes the template for you to check, or leave that empty for
an example to write over. Decisions made is ready to add, and keeps each decision
with its date and its reason.

Folders in `dream/Template` are kept, so one can hold templates of a kind: a
dream fills `dream/Template/Runbooks/Deploy.md` in as `dream/Runbooks/Deploy.md`.

A section has at most 12 lines. For a file that lists things, set another number
at the top, such as `lines: 60`, up to 100. What was replaced goes under a
heading called `History`, when the template has one.

## What it changes in your documents

A dream corrects outdated text as a tracked change, which you can accept or
reject. Edits your key makes to an existing document are tracked changes too.
Until one is accepted, the dream does not correct other documents from it, so
[accept your own edits](/docs/api#change-a-document) first.

## Dream every night

A vault can dream by itself at night, but only when a document the dream reads
was added, edited or deleted since the last run. On other nights nothing runs.
A run you start here does not turn that on. This does, and needs a key with
Owner access:

```bash
curl -s -X PATCH "$MARKBASE/vaults/$VAULT/dream-settings" -H "$AUTH" \
  -H "content-type: application/json" \
  -d '{"automatic": true, "time_zone": "America/Los_Angeles"}'
```

## When a run does not start

The answer has an `error` to read, and a `code` your program can check.

| Status | Code | What it means |
| --- | --- | --- |
| 402 | `credit_used` | The free credit is used up |
| 402 | `credit_over` | The free credit has expired |
| 402 | `month_used` | The plan's documents for this month are used up. `renews_at` says when there are more |
| 409 | `already_running` | A run of this vault is going. `run_id` says which |
| 409 | `other_run_going` | A run of another of your vaults is going |
| 409 | `nothing_to_read` | The vault has no documents to read |
| 409 | `nothing_new` | Nothing has changed since the last run |
| 429 | `too_many_today` | Today's free dreams are used up. Try again tomorrow |

Every call is in the [API reference](/docs/api-reference#dreams).
