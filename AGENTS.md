# Agents working on client-intake

A guided legal **client intake** built on the same structured-elicitation engine
as `playbook-from-doc` (a sibling project). A client — or firm staff on their behalf —
describes a matter; the AI elicits the right details (with alternatives to pick),
the user reviews, and we produce a structured `IntakeRecord` for the firm.

## Hard rules for any change

1. **Structured LLM only.** Every model call for elicit/finalize MUST use
   `response_format: { type: "json_schema", json_schema: … }` with strict mode —
   every property under `properties` must also be in `required`.
   `/api/help` is the only free-text exception. The frontend renders structured
   data; it is NOT a chat UI. If the model drifts, fix the schema/prompt — don't
   add string cleaners.
2. **Models through the `MODEL` service binding** (`worker/model.ts`). No API key, no
   secrets: the playbook Worker holds the key and the monthly budget. The whole
   narrative goes to the model: never truncate, sample or summarize it, and never
   limit it by character count. Measure size in tokens (tiktoken) if you must.
3. **Repair + assert** every model response before use (mirror playbook-from-doc's
   `repairExtract`/`assertExtract`).
4. **Never offer invented facts.** Phone numbers, emails, client names and dates the
   person did not write are dropped in `shared/catalog.ts` (`isGrounded`). Required
   name and contact fields may then have fewer than two suggestions; do not invent
   filler details to satisfy the usual ≥2 rule.
5. **D1:** optional `DB` binding, with SQL in `migrations/`. The public demo has none.
6. **Confidentiality first.** This handles sensitive legal facts. Provide a
   data-handling notice, a "discard narrative on save" opt-out, and never log raw
   model output or free-form user text. Parse any uploads client-side.
7. **Conflict check + urgency are load-bearing.** Finalize MUST extract every named
   person/entity into `conflict_parties` and surface an `urgency` flag; emergency /
   urgent levels get an attorney-escalation cue.

## Domain model (do not invent a different shape)

See `shared/types.ts`. Two stages: **elicit** (`IntakeElicitation` → fields with
≥2 suggestions each) then **finalize** (`FinalizeIntakeResponse` → summary,
`conflict_parties`, `urgency`, `next_steps`, jurisdiction, contact). `IntakeRecord`
is the persisted shape.

## Persona gates tone

`client` → plain language, define terms, empathetic. `staff` → efficient, standard
terminology. Never give legal advice; this gathers information only.

## Flow

`start (persona + area + narrative) → elicit → review → saved`

## Testing / deploy

`bun run test` and `bun run typecheck`. Tests live in `test/`. Red-green TDD, stacked
PRs. Deploy with `bun run deploy`. No production DB writes in E2E: stub reads, verify
save out-of-band.
