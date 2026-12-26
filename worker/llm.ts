// Structured-LLM calls for client-intake: elicit → finalize → help.
// Workers AI (no API key), strict json_schema, parse → repair → assert → one retry.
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

/** Questions and help: answers in a few seconds. */
export const FAST_MODEL = "@cf/openai/gpt-oss-20b";
/** The record and its conflict-party list, where a missed name matters most. */
export const RECORD_MODEL = "@cf/openai/gpt-oss-120b";

/** The part of the Workers AI binding this module uses. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface Message {
  role: "system" | "user";
  content: string;
}

/** One chat completion. Returns the message text, or "" when the model sent none. */
async function chat(ai: AiBinding, model: string, messages: Message[], schema?: unknown): Promise<string> {
  const out = (await ai.run(model, {
    messages,
    max_completion_tokens: 8000,
    reasoning_effort: "low",
    ...(schema ? { response_format: { type: "json_schema", json_schema: schema } } : {}),
  })) as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = out?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content.trim() : "";
}

function parseJson(raw: string | null | undefined, tag: string): unknown {
  if (!raw) throw new Error(`${tag}: LLM returned no content`);
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`${tag}: invalid JSON (${raw.length} chars): ${(e as Error).message}`);
  }
}

/**
 * Narrative + brief → AI proposes the intake fields (each with ≥2 suggestions)
 * tailored to the matter area + persona. The user confirms/edits before finalize.
 */
export async function elicitIntake(ai: AiBinding, brief: IntakeBrief): Promise<IntakeElicitation> {
  const narrative = cleanNarrative(brief.narrative);
  if (narrative.length < 20) {
    throw new Error(
      "Please describe what's going on in a sentence or two so we can ask the right questions.",
    );
  }

  const system = buildElicitIntakePrompt(brief);
  const user =
    `Persona: ${brief.persona}\n` +
    `Practice area: ${matterAreaLabel(brief.matter_area)}\n` +
    `Name so far: ${brief.contact_name || "(none)"}\n\n` +
    `--- NARRATIVE START ---\n${narrative}\n--- NARRATIVE END ---\n\n` +
    "Return JSON matching IntakeElicitation. Propose the right questions with alternatives.";

  const completion = await chat(ai, FAST_MODEL, [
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
  ai: AiBinding,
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

  const completion = await chat(ai, RECORD_MODEL, [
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
    const retry = await chat(ai, RECORD_MODEL, [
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
  ai: AiBinding,
  brief: Partial<IntakeBrief>,
  question: string,
): Promise<string> {
  const { system, user } = buildHelpPrompt(brief, question);
  const completion = await chat(ai, FAST_MODEL, [
      { role: "system", content: system },
      { role: "user", content: user },
    ]);
  const raw = completion;
  if (!raw) {
    return "Sorry, I couldn't generate an explanation. Try rephrasing your question.";
  }
  return raw;
}
