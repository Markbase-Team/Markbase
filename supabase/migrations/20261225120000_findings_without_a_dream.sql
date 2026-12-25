-- A disagreement between two documents belongs to their vault, not to the
-- vault's dream: a new account's first documents arrive with one, before any
-- dream has run. Only the row it hangs off changes (docs.dreams, which holds a
-- Zeroth project's id, for docs.vaults). Every vault with a dream has a vault
-- row, so no finding is lost, and the code before this one writes the same rows.

alter table docs.dream_findings
  drop constraint dream_findings_vault_id_fkey,
  add constraint dream_findings_vault_id_fkey
    foreign key (vault_id) references docs.vaults (id) on delete cascade;
