export type AIFeature = "chat" | "diagnosis";
export type AIMessage = { role: "user" | "assistant"; content: string };
export type AIUsage = {
  status: "known" | "unknown";
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  // Only numeric usage fields, never prompts, outputs or reasoning text.
  raw: Record<string, unknown> | null;
};
export type AICost = {
  status: "estimated" | "partial" | "unavailable" | "not_sent";
  amountUsd: string | null;
  pricingVersionId: string | null;
  reason: string | null;
};
export type AIGenerationInput = {
  feature: AIFeature;
  instructions: string;
  messages: AIMessage[];
  promptVersion: string;
};
export type AIGenerationResult = {
  provider: "openai";
  feature: AIFeature;
  promptVersion: string;
  modelRequested: string;
  modelReturned: string | null;
  serviceTier: string | null;
  providerRequestId: string | null;
  responseId: string | null;
  status: "success" | "not_sent" | "error" | "timeout" | "incomplete" | "refused";
  text: string | null;
  errorCode: string | null;
  httpStatus: number | null;
  generationSent: boolean;
  preflightInputTokens: number | null;
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  usage: AIUsage;
  cost: AICost;
};
