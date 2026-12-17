import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "../supabaseClient";

/**
 * AI security assistant client (Phase 9). Calls the ai-assist Edge Function
 * with the signed-in user's JWT — never a service-role key — so RLS decides
 * which findings the assistant may read.
 */

export interface AssistAnswer {
  mode: "local" | "provider";
  model?: string;
  answer: string;
  finding_id: string;
}

export class AiQueryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AiQueryError";
    this.code = code;
  }
}

export async function askAssistant(
  input: { orgId: string; findingId: string; question: string },
  client: SupabaseClient = supabase,
): Promise<AssistAnswer> {
  const { data, error } = await client.functions.invoke("ai-assist", {
    body: { org_id: input.orgId, finding_id: input.findingId, question: input.question },
  });
  if (error) throw new AiQueryError("assist_failed", error.message);
  const d = data as Partial<AssistAnswer> | null;
  if (!d || typeof d.answer !== "string" || (d.mode !== "local" && d.mode !== "provider")) {
    throw new AiQueryError("invalid_response", "Assistant returned an unexpected response.");
  }
  return d as AssistAnswer;
}
