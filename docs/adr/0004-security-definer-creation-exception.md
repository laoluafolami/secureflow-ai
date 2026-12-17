# ADR 0004: Narrow SECURITY DEFINER exception for organisation creation

Status: Accepted
Date: 2026-12-13

## Context

`AGENTS.md` §4 and ADR 0003 Decision 2 require every SECURITY DEFINER
function to verify tenant membership itself. Organisation *creation* has no
pre-existing tenant to be a member of, so a membership check is impossible
for the creation path (Phase 2 plan §8.1). The project owner approved the
narrow exception below and directed that all modules be built progressively.

## Decision

`app.provision_organisation(text, boolean)` runs as SECURITY DEFINER and is
the only function permitted to insert into `public.organisations` and
`public.organisation_members` on a client's behalf. It is exposed to clients
only through `public.create_organisation()` and
`public.ensure_personal_organisation()`. The §8.1 conditions hold:

- the migration owner is granted only the specific INSERT privileges the
  provisioning path needs (as function owner); no client-writable definer
  path exists;
- the function body is fixed, `set search_path = ''` is pinned, and
  `execute` is revoked from `public` and `anon`;
- identity comes solely from `auth.uid()`; role (`owner`), status
  (`active`), `created_by` and `is_personal` semantics are hard-coded —
  the caller supplies only a display name;
- every creation writes one `audit_logs` row in the same transaction;
- pgTAP proves a non-member sees zero rows, direct table writes are
  refused, and no privilege escalation is possible through inputs.

The membership-administration RPCs (P2.8) follow the normal rule: each one
verifies the caller's active membership and rank itself before mutating.
