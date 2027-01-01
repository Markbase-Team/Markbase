-- Grok is an agent a key can belong to, beside Claude, Codex and Cursor.
-- It only widens what is allowed: every row that is valid stays so.

alter table public.api_keys
  drop constraint if exists api_keys_provider_check,
  add constraint api_keys_provider_check
    check (provider in ('claude_code', 'claude_desktop', 'codex', 'cursor', 'grok', 'unknown'));

alter table public.agent_sessions
  drop constraint if exists agent_sessions_provider_check,
  add constraint agent_sessions_provider_check
    check (provider in ('claude_code', 'claude_desktop', 'codex', 'cursor', 'grok', 'unknown'));
