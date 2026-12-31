A team's documents form a graph: each plan, note and guide feeds other pages that repeat what it says. When one changes, the pages that repeat it go out of date. The picture below draws that graph for a team with 1,200 docs, which is more than anyone can keep in sync by hand.

## How to read the graph

- **Purple and orange circles are what people and agents write.** 1,200 knowledge docs: plans and notes in purple, guides and references in orange.
- **Blue circles are what Markbase writes.** 300 dream docs, each a short page on one subject, such as the roadmap, the sales playbook or the help center. The more docs that feed a page, the bigger its circle.
- **Thin lines are agent threads.** Each one carries what a knowledge doc says to a dream doc that needs it. There are thousands.
- **Lime lines start at the index.** It lists every dream doc by area, so an agent can find the right page without opening 1,200 files.

This is a model of one team, not a customer's workspace. The 1,200 docs and 300 pages are our estimate for a company with all seven of those areas.

## Why do team docs go out of date?

Because one fact lives in many documents, and an edit changes only one of them.

Say finance cuts the annual discount from 20% to 15% and updates the pricing doc. The sales playbook still says 20%. So do the objections sheet, a help center article and the demo script. Nobody did anything wrong. The person who made the edit had no way to see the other four.

With a few dozen docs, someone on the team remembers where else a number lives. With 1,200, nobody does.

Agents raise the stakes twice. They write plans, specs and notes all day, so the pile grows faster than anyone can read it. They also believe what they read. A person might notice that the playbook looks old. An agent quotes the 20% to a customer.

## Who keeps a team's docs up to date?

Some companies hire for this. A knowledge manager keeps the internal wiki accurate, and a technical writer keeps the public docs in step with the product. Most teams have neither, so the upkeep falls to whoever notices, and that stops working when things move this fast.

Markbase does that upkeep. We call it a dream, because it does for a team's documents what sleep is thought to do for a day: go back over what happened and keep what matters.

- **It reads what your team already writes.** Working docs and the notes your agents save go in as they are. There is no separate wiki to fill in.
- **It writes short pages, with sources.** Each fact on a dream doc quotes the passage it came from, so you can check it.
- **It fixes old text where you can see it.** When a newer doc replaces what an older one says, the old passage is corrected as a tracked change. You can reject it.
- **It asks when it can't tell.** If two docs disagree and nothing says which is right, both passages are marked and a person picks.
- **It stays out of private files.** Anything in a vault's Private folder is never read.

Public docs get one more safeguard. A page you have published to the web stays as it is until you publish it again, and changes nobody has accepted are left out.

## Where this stands today

*Updated December 30, 2026: dreams are now on in Markbase. When we first published this post, they were still in testing.*

You can start a dream whenever you like, or let a vault dream overnight when something in it has changed. Every account gets a free credit to try it; [Pricing](/pricing) has the details.

Underneath, Markbase keeps your team's docs as markdown files that people and agents edit together, with a history of who wrote each line. [Start a vault](https://markbase.so) with the docs you have, then start its first dream.

## Frequently asked questions

### What is a team knowledge graph?

A map of how a team's documents depend on each other. Each document is a point, and each line shows that one page uses what another one says. It shows which pages to check when a fact changes, which a list of files does not.

### Why does documentation go out of date?

The same fact is written in several places, and the person who changes it in one rarely knows about the others. The more documents a team has, the more copies get missed. Agents that write documents all day add to the pile.

### How do you keep team documentation up to date?

Keep each fact in one document and link to it instead of copying it. Give every document an owner. When a decision changes, search for the old value and fix every page that repeats it. Tell your agents to update the document they worked from before they finish. These habits help, and they get harder to keep as the number of documents grows.

### Can AI agents keep a company wiki up to date?

They can do much of the work: read what changed, find the pages it affects and propose the edit. Two things keep that safe. Each fact should point to its source, and a person should be able to see and reject any change. Agents should not guess when two documents disagree.

### Does Markbase update docs automatically today?

Yes, when a dream runs. It corrects text that a newer document has replaced, as a tracked change you can accept or reject. When two documents disagree and nothing says which is right, it marks both passages and a person picks. You start a dream yourself, or a vault can dream overnight.

### Is the graph real data?

No. It is a model of one team, and the 1,200 documents and 300 pages in it are estimates.

## Related reading

[Shared memory for AI agents](/blog/shared-memory-for-ai-agents) covers how several agents can work from the same documents, and [Institutional memory for AI agents is not memory](/blog/institutional-memory-for-ai-agents) explains why the written record matters more than recall. To connect your own agents, see [Agents](/docs/agents) in the docs.
