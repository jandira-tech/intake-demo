// The model behind all calls: DeepSeek V4.1 Flash, through the playbook demo's
// ModelGateway. It holds the key and the monthly budget; this Worker has neither.
export const MODEL = "deepseek/deepseek-v4.1-flash";

export interface ChatInput {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  response_format?: unknown;
}
export type ChatResult =
  | { ok: true; text: string; inputTokens: number; outputTokens: number }
  | { ok: false; status: number; budget: boolean };

/** The service binding (see wrangler.jsonc). */
export interface ModelBinding {
  chat(input: ChatInput): Promise<ChatResult>;
}

export class ModelError extends Error {
  override name = "ModelError";
  constructor(readonly status: number, readonly budget: boolean) {
    super(budget ? "monthly budget spent" : `model call failed (${status})`);
  }
}
