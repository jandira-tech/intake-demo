import type { D1Database } from "@cloudflare/workers-types";
import type { IntakeRecord, IntakeRow, IntakeSummary } from "../shared/types.ts";

// Stored in D1. The table is created by migrations/0000_intakes.sql.
const TABLE = "intakes_v1";

export interface SaveIntakeResult {
  id: number;
  reference: string;
}

/**
 * Persist a reviewed intake. Honors `record.discard_narrative` (privacy opt-out):
 * when true, the stored payload has `narrative` blanked to "" — the raw narrative
 * is never written in that case. The summary columns are denormalized from the
 * record for the firm's list view; the full record lives in `payload`.
 */
export async function saveIntake(db: D1Database, record: IntakeRecord): Promise<SaveIntakeResult> {
  const payload: IntakeRecord = record.discard_narrative
    ? { ...record, narrative: "" }
    : record;

  const result = await db
    .prepare(
      `INSERT INTO ${TABLE}
      (reference, persona, matter_area, jurisdiction, urgency_level,
       conflict_count, contact_name, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      record.reference,
      record.persona,
      record.matter_area,
      record.jurisdiction || null,
      record.urgency?.level ?? null,
      record.conflict_parties.length,
      record.contact_name || null,
      JSON.stringify(payload),
    )
    .run();
  return { id: Number(result.meta.last_row_id ?? 0), reference: record.reference };
}

function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

const SUMMARY_COLS =
  "id, reference, created_at, persona, matter_area, jurisdiction, urgency_level, conflict_count, contact_name";

type Row = Record<string, unknown>;

function mapSummary(r: Row): IntakeSummary {
  return {
    id: Number(r.id),
    reference: String(r.reference),
    created_at: String(r.created_at),
    persona: strOrEmpty(r.persona),
    matter_area: strOrEmpty(r.matter_area),
    jurisdiction: strOrEmpty(r.jurisdiction),
    urgency_level: strOrEmpty(r.urgency_level),
    conflict_count: Number(r.conflict_count ?? 0),
    contact_name: strOrEmpty(r.contact_name),
  };
}

/** Firm list view: newest intakes first (no payload). */
export async function listIntakes(db: D1Database, limit = 200): Promise<IntakeSummary[]> {
  const { results } = await db
    .prepare(`SELECT ${SUMMARY_COLS} FROM ${TABLE} ORDER BY id DESC LIMIT ?`)
    .bind(limit)
    .all<Row>();
  return results.map(mapSummary);
}

/** Full stored intake by id, or null if none. */
export async function getIntake(db: D1Database, id: number): Promise<IntakeRow | null> {
  const r = await db
    .prepare(`SELECT ${SUMMARY_COLS}, payload FROM ${TABLE} WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<Row>();
  if (!r) return null;
  return { ...mapSummary(r), payload: JSON.parse(String(r.payload)) as IntakeRecord };
}
