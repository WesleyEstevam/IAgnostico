import "server-only";
import { z } from "zod";

const integer = (fallback: number, min: number, max: number) => z.coerce.number().int().min(min).max(max).default(fallback);
const schema = z.object({
  AI_PROVIDER: z.literal("openai").default("openai"),
  AI_MODEL: z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{0,99}$/).default("gpt-6-luna"),
  AI_TIMEOUT_MS: integer(20000, 1000, 60000),
  AI_CHAT_MAX_INPUT_TOKENS: integer(8192, 128, 32768),
  AI_CHAT_MAX_OUTPUT_TOKENS: integer(256, 32, 2048),
  AI_DIAGNOSIS_MAX_INPUT_TOKENS: integer(4096, 128, 32768),
  AI_DIAGNOSIS_MAX_OUTPUT_TOKENS: integer(512, 32, 2048),
  AI_REASONING_EFFORT: z.enum(["none", "low", "medium"]).default("none"),
});

export function getAIConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(Object.fromEntries(Object.keys(schema.shape).map((key) => [key, env[key]?.trim() || undefined])));
  if (!parsed.success) throw new Error("Configuração de IA inválida. Revise AI_PROVIDER, AI_MODEL e AI_*_TOKENS no servidor.");
  const value = parsed.data;
  return {
    version: "openai-foundation-v1",
    provider: "openai" as const,
    model: value.AI_MODEL,
    serviceTier: "default" as const,
    reasoningEffort: value.AI_REASONING_EFFORT,
    timeoutMs: value.AI_TIMEOUT_MS,
    limits: {
      chat: { maxInputTokens: value.AI_CHAT_MAX_INPUT_TOKENS, maxOutputTokens: value.AI_CHAT_MAX_OUTPUT_TOKENS },
      diagnosis: { maxInputTokens: value.AI_DIAGNOSIS_MAX_INPUT_TOKENS, maxOutputTokens: value.AI_DIAGNOSIS_MAX_OUTPUT_TOKENS },
    },
  };
}
