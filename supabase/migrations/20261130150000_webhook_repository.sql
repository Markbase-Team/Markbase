-- The repository a vault's GitHub connection is for, as its owner typed it
-- ("owner/name"). Set from the Connections section of a vault's settings;
-- null for a Grafana webhook, and for a GitHub webhook made before this
-- column existed. Read by the timeline to link a merged PR or a commit whose
-- event carries no URL of its own, and by the Properties panel to know that
-- the vault has a repository to offer paths from.
--
-- Like the rest of docs.webhooks, the API's alone: no grants, no policies.
alter table docs.webhooks add column repository text;
