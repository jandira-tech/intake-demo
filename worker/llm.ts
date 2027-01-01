// Structured-LLM calls for client-intake: elicit → finalize → help.
// Strict json_schema, parse → repair → assert → one retry.
import {
  assertFinalizeIntake,
  buildElicitIntakePrompt,
  buildFinalizeIntakePrompt,
  buildHelpPrompt,
  ELICIT_INTAKE_SCHEMA,
  FINALIZE_INTAKE_SCHEMA,
  matterAreaLabel,
  repairElicitIntake,
  repairFinalizeIntake,
  cleanNarrative,
} from "../shared/catalog.ts";
import type {
  FinalizeIntakeResponse,
  IntakeBrief,
  IntakeElicitation,
} from "../shared/types.ts";
import { type ChatInput, MODEL, type ModelBinding, ModelError } from "./model.ts";

type Message = ChatInput["messages"][number];

/** One chat completion. A failed, empty or cut-off answer throws. */
async function chat(ai: ModelBinding, messages: Message[], schema?: unknown): Promise<string> {
  const result = await ai.chat({
    model: MODEL,
    messages,
    ...(schema ? { response_format: { type: "json_schema", json_schema: schema } } : {}),
  });
  if (!result.ok) throw new ModelError(result.status, result.budget);
  // Counts only. The text itself is never logged.
  console.log("[model] tokens in=", result.inputTokens, "out=", result.outputTokens);
  return result.text;
}

function parseJson(raw: string, tag: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`${tag}: invalid JSON: ${(e as Error).message}`);
  }
}

/**
 * Narrative + brief → AI proposes the intake fields (each with ≥2 suggestions)
 * tailored to the matter area + persona. The user confirms/edits before finalize.
 */
export async function elicitIntake(ai: ModelBinding, brief: IntakeBrief): Promise<IntakeElicitation> {
  const narrative = cleanNarrative(brief.narrative);

  const system = buildElicitIntakePrompt(brief);
  const user =
    `Persona: ${brief.persona}\n` +
    `Practice area: ${matterAreaLabel(brief.matter_area)}\n` +
    `Name so far: ${brief.contact_name || "(none)"}\n\n` +
    `--- NARRATIVE START ---\n${narrative}\n--- NARRATIVE END ---\n\n` +
    "Return JSON matching IntakeElicitation. Propose the right questions with alternatives.";

  const completion = await chat(ai, [
      { role: "system", content: system },
      { role: "user", content: user },
    ], ELICIT_INTAKE_SCHEMA);

  const parsed = parseJson(completion, "elicit-intake");
  return repairElicitIntake(parsed, brief);
}

/**
 * Confirmed answers → structured intake: firm-facing summary, exhaustive
 * conflict_parties, urgency flag, and plain-language next steps. Locked-output
 * discipline: strict json_schema → repair → assert (one retry).
 */
export async function finalizeIntake(
  ai: ModelBinding,
  brief: IntakeBrief,
  answers: Record<string, string>,
): Promise<FinalizeIntakeResponse> {
  const narrative = cleanNarrative(brief.narrative);
  const answerLines = Object.entries(answers ?? {})
    .filter(([, v]) => typeof v === "string" && v.trim())
    .map(([k, v]) => `- ${k}: ${v}`)
    .join("\n");

  const system = buildFinalizeIntakePrompt(brief);
  const user =
    `Persona: ${brief.persona}\n` +
    `Practice area: ${matterAreaLabel(brief.matter_area)}\n` +
    `Client name on file: ${brief.contact_name || "(from answers)"}\n\n` +
    `--- NARRATIVE START ---\n${narrative}\n--- NARRATIVE END ---\n\n` +
    `--- CONFIRMED ANSWERS ---\n${answerLines || "(none)"}\n--- END ANSWERS ---\n\n` +
    "Return JSON matching FinalizeIntake. Extract EVERY named party for the conflict check.";

  const completion = await chat(ai, [
      { role: "system", content: system },
      { role: "user", content: user },
    ], FINALIZE_INTAKE_SCHEMA);

  const parsed = parseJson(completion, "finalize-intake");
  const repaired = repairFinalizeIntake(parsed, brief, answers);
  try {
    assertFinalizeIntake(repaired);
    return repaired;
  } catch (e) {
    console.warn("finalize-intake assert failed, retrying:", (e as Error).message);
    const retry = await chat(ai, [
        { role: "system", content: system },
        {
          role: "system",
          content:
            `Your previous output was rejected: "${(e as Error).message}". ` +
            "Re-emit a valid FinalizeIntake. summary MUST be a non-empty neutral " +
            "paragraph, and conflict_parties MUST list every named person/entity " +
            "(including the client). Do not invent facts.",
        },
        { role: "user", content: user },
      ], FINALIZE_INTAKE_SCHEMA);
    const parsed2 = parseJson(retry, "finalize-intake retry");
    const repaired2 = repairFinalizeIntake(parsed2, brief, answers);
    assertFinalizeIntake(repaired2);
    return repaired2;
  }
}

/** Plain-language help for an intake term/question. Persona-aware, never advice. */
export async function explain(
  ai: ModelBinding,
  brief: Partial<IntakeBrief>,
  question: string,
): Promise<string> {
  const { system, user } = buildHelpPrompt(brief, question);
  return chat(ai, [
    { role: "system", content: system },
    { role: "user", content: user },
  ]);
}
