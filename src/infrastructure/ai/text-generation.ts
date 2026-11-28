import "server-only";

import { DIAGNOSIS_RESPONSE_FORMAT, parseDiagnosisResponse } from "@/core/ai/diagnosis-response";
import { getAIConfig } from "@/core/ai/config";
import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import { estimateAICost } from "@/core/ai/pricing";
import type { AIGenerationInput, AIGenerationResult, AIUsage } from "@/core/ai/contracts";

export class AIUnavailableError extends Error {
  constructor(public readonly result?: AIGenerationResult) {
    super("O serviço de IA está indisponível.");
    this.name = "AIUnavailableError";
  }
}

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const identifier = (value: unknown): string | null => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,200}$/.test(value) ? value : null;

export function readOpenAIUsage(value: unknown): AIUsage {
  const usage = object(value);
  const inputDetails = object(usage.input_tokens_details);
  const outputDetails = object(usage.output_tokens_details);
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const total = count(usage.total_tokens);
  const cached = count(inputDetails.cached_tokens);
  const written = count(inputDetails.cache_write_tokens);
  const reasoning = count(outputDetails.reasoning_tokens);
  const consistent = input !== null && output !== null && Number.isSafeInteger(input + output)
    && (total === null || total === input + output)
    && (cached === null || cached <= input) && (written === null || written <= input)
    && (cached === null || written === null || cached + written <= input)
    && (reasoning === null || reasoning <= output);
  return {
    status: consistent ? "known" : "unknown",
    inputTokens: input, outputTokens: output, totalTokens: total,
    cachedInputTokens: cached, cacheWriteTokens: written, reasoningTokens: reasoning,
    raw: Object.keys(usage).length ? {
      input_tokens: input, output_tokens: output, total_tokens: total,
      input_tokens_details: { cached_tokens: cached, cache_write_tokens: written },
      output_tokens_details: { reasoning_tokens: reasoning },
    } : null,
  };
}

function readText(payload: Record<string, unknown>) {
  const output = Array.isArray(payload.output) ? payload.output : [];
  const contents = output.flatMap((item: unknown) => {
    const message = object(item);
    // Never surface reasoning or tool output as a patient reply.
    return message.type === "message" && message.role === "assistant" && Array.isArray(message.content) ? message.content : [];
  }).map(object);
  return {
    refused: contents.some((part) => part.type === "refusal"),
    text: contents.filter((part) => part.type === "output_text" && typeof part.text === "string").map((part) => String(part.text).trim()).filter(Boolean).join("\n"),
  };
}

/** One generation attempt, no automatic retry. The token-count preflight is separate.
 * Production callers must reserve a durable event and provide beforeDispatch. */
export async function generateText(input: AIGenerationInput, lifecycle: { beforeDispatch: () => Promise<void>; clientRequestId: string }): Promise<AIGenerationResult> {
  const started = Date.now();
  const config = getAIConfig();
  const limits = config.limits[input.feature];
  const result: AIGenerationResult = {
    provider: "openai", feature: input.feature, promptVersion: input.promptVersion,
    modelRequested: config.model, modelReturned: null, serviceTier: null,
    providerRequestId: null, responseId: null, status: "not_sent", text: null,
    errorCode: null, httpStatus: null, generationSent: false, preflightInputTokens: null,
    startedAt: new Date(started).toISOString(), completedAt: "", latencyMs: 0,
    usage: readOpenAIUsage(null),
    cost: { status: "not_sent", amountUsd: "0.000000000000", pricingVersionId: null, reason: "generation_not_sent" },
  };
  const finish = () => {
    result.completedAt = new Date().toISOString();
    result.latencyMs = Date.now() - started;
    if (result.generationSent) result.cost = estimateAICost(result.usage, result.modelReturned, result.serviceTier, result.startedAt);
    return result;
  };
  if (!lifecycle || typeof lifecycle.beforeDispatch !== "function" || !identifier(lifecycle.clientRequestId)) { result.errorCode = "instrumentation_required"; return finish(); }
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) { result.errorCode = "api_key_missing"; return finish(); }
  if (!limits || !input.promptVersion || !input.instructions || !Array.isArray(input.messages) || !input.messages.length || input.messages.length > AI_TEXT_LIMITS.messages
    || input.messages.some((message) => !["user", "assistant"].includes(message.role) || typeof message.content !== "string")
    || Buffer.byteLength(JSON.stringify({ instructions: input.instructions, messages: input.messages }), "utf8") > AI_TEXT_LIMITS.requestBytes) {
    result.errorCode = "invalid_input"; return finish();
  }
  const request = { model: config.model, instructions: input.instructions, input: input.messages,
    ...(input.feature === "diagnosis" ? { text: { format: DIAGNOSIS_RESPONSE_FORMAT } } : {}),
  };
  const signal = AbortSignal.timeout(config.timeoutMs);
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...(process.env.OPENAI_PROJECT_ID ? { "OpenAI-Project": process.env.OPENAI_PROJECT_ID.trim() } : {}) };
  try {
    // Exact server-side input limit; never silently truncate clinical context.
    const preflight = await fetch("https://api.openai.com/v1/responses/input_tokens", {
      method: "POST", headers, signal, cache: "no-store", body: JSON.stringify(request),
    });
    if (!preflight.ok) { result.httpStatus = preflight.status; result.errorCode = "token_count_failed"; return finish(); }
    const measured = count(object(await preflight.json()).input_tokens);
    if (measured === null) { result.errorCode = "invalid_token_count"; return finish(); }
    result.preflightInputTokens = measured;
    if (measured > limits.maxInputTokens) { result.errorCode = "input_token_limit"; return finish(); }
    signal.throwIfAborted();
    await lifecycle.beforeDispatch();
    signal.throwIfAborted();
    result.generationSent = true;
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { ...headers, ...(lifecycle ? { "X-Client-Request-Id": lifecycle.clientRequestId } : {}), ...(process.env.OPENAI_PROJECT_ID ? { "OpenAI-Project": process.env.OPENAI_PROJECT_ID.trim() } : {}) }, signal, cache: "no-store",
      body: JSON.stringify({ ...request, max_output_tokens: limits.maxOutputTokens,
        reasoning: { effort: config.reasoningEffort }, service_tier: config.serviceTier,
        store: false, truncation: "disabled", tools: [],
      }),
    });
    result.httpStatus = response.status;
    result.providerRequestId = identifier(response.headers.get("x-request-id"));
    const payload = object(await response.json());
    result.modelReturned = identifier(payload.model);
    result.serviceTier = identifier(payload.service_tier);
    result.responseId = identifier(payload.id);
    result.usage = readOpenAIUsage(payload.usage);
    if (!response.ok) {
      result.status = "error";
      // Keep only error codes, not provider messages that might echo sensitive input.
      result.errorCode = identifier(object(payload.error).code) ?? `http_${response.status}`;
      return finish();
    }
    if (payload.status === "incomplete") {
      result.status = "incomplete";
      result.errorCode = identifier(object(payload.incomplete_details).reason) ?? "incomplete_response";
      return finish();
    }
    if (payload.status !== "completed") { result.status = "error"; result.errorCode = "response_not_completed"; return finish(); }
    const content = readText(payload);
    if (content.refused) { result.status = "refused"; result.errorCode = "provider_refusal"; return finish(); }
    const maxCharacters = input.feature === "chat" ? AI_TEXT_LIMITS.patientReplyCharacters : AI_TEXT_LIMITS.feedbackCharacters;
    if (!content.text || Array.from(content.text).length > maxCharacters) {
      result.status = "error"; result.errorCode = content.text ? "output_character_limit" : "empty_response"; return finish();
    }
    if (input.feature === "diagnosis" && parseDiagnosisResponse(content.text) === null) {
      result.status = "error"; result.errorCode = "invalid_or_uncertain_diagnosis"; return finish();
    }
    result.status = "success";
    result.text = content.text;
    return finish();
  } catch {
    result.status = result.generationSent ? (signal.aborted ? "timeout" : "error") : "not_sent";
    result.errorCode = signal.aborted ? "request_timeout" : "transport_or_payload_error";
    return finish();
  }
}
