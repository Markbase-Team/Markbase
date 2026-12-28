# Use the API

Read and write your documents from your own code, with the same calls agents
use.

Every address starts with `https://markbase.so/api/v1`. On your own instance
it is `/api/v1` on your address.

## Get a key

Open [API keys](https://markbase.so/dashboard/api-keys) in the dashboard, name
the key after the program that will use it, and choose how much it may do. The
key is shown once, so copy it then.

| Access | What the key can do |
| --- | --- |
| Viewer | Read documents |
| Commenter | Read and comment |
| Editor | Read, comment and edit |
| Owner | Everything, including sharing and deleting |

Send it with every request:

```bash
export MARKBASE="https://markbase.so/api/v1"
export AUTH="Authorization: Bearer YOUR_KEY"

curl -s "$MARKBASE/me" -H "$AUTH"
```

The answer says whose key it is. Keep a key out of your code and out of your
repository. If one gets out, remove it on the same page and it stops working
at once.

## Your first document

Bodies and answers are JSON, and a document's text is markdown. These examples
use [jq](https://jqlang.org) to pick the id out of an answer.

Make a vault, and put a document in it:

```bash
VAULT=$(curl -s "$MARKBASE/vaults" -H "$AUTH" \
  -H "content-type: application/json" \
  -d '{"name": "Support", "welcome": false}' | jq -r .vault.id)

DOC=$(curl -s "$MARKBASE/docs" -H "$AUTH" \
  -H "content-type: application/json" \
  -d '{"vault_id": "'$VAULT'", "title": "Refund policy", "content": "Refunds take 30 days."}' \
  | jq -r .doc.id)
```

`"welcome": false` leaves out the Welcome document. Without a `vault_id`, the
document goes to your default vault.

Read it back, or search for it:

```bash
curl -s "$MARKBASE/docs/$DOC" -H "$AUTH" | jq -r .doc.content

curl -s "$MARKBASE/docs/search?q=refund" -H "$AUTH" | jq .hits
```

Every document in an answer has a `url`, which opens it in Markbase.

## Change a document

You change a passage, not the whole text, so an edit never overwrites what
someone else is writing. `quote` is the text as a reader sees it, without
markdown signs. `insert` is the markdown that replaces it.

```bash
curl -s "$MARKBASE/docs/$DOC/edits" -H "$AUTH" \
  -H "content-type: application/json" \
  -d '{"quote": "30 days", "insert": "14 days"}'
```

The document changes at once, and the change stays marked until someone
accepts or rejects it. People do that in the document. A program can do it
with the `revisions_base` it read:

```bash
BASE=$(curl -s "$MARKBASE/docs/$DOC" -H "$AUTH" | jq -r .revisions_base)

curl -s "$MARKBASE/docs/$DOC/revisions/accept" -H "$AUTH" \
  -H "content-type: application/json" \
  -d '{"all": true, "base": "'$BASE'"}'
```

## When a call fails

The answer has an `error` that says what went wrong.

| Status | What it means |
| --- | --- |
| 401 | The key is missing, mistyped or removed |
| 403 | The key's access is too low for this call, or the vault is someone else's |
| 404 | There is no such document or vault, or you cannot open it |
| 409 | The text changed since you read it. Read it again, then retry. Also the answer when the account has no room left |
| 413 | The document or the file is too big |
| 422 | The passage you quoted is not in the document. Read it again |
| 429 | The key made more than 180 requests in a minute. Wait the seconds that `Retry-After` says |
| 500, 502, 503 | Something failed on the server. Try again later |

## Next

Have a vault keep itself up to date: see [Dreams from the API](/docs/dreams).

Every call is in the [API reference](/docs/api-reference). To give an agent
these calls as tools instead, see [Agents](/docs/agents).
