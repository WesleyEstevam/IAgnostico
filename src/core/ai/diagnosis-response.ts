import { z } from "zod";
export const DIAGNOSIS_RESPONSE_FORMAT = {
  type: "json_schema", name: "diagnosis_evaluation", strict: true,
  schema: { type: "object", properties: {
    evaluation: { type: "string", enum: ["correct", "partial", "incorrect", "uncertain"] },
  }, required: ["evaluation"], additionalProperties: false },
} as const;
const schema = z.object({ evaluation: z.enum(["correct", "partial", "incorrect", "uncertain"]) }).strict();
export function parseDiagnosisResponse(text: string) {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.evaluation !== "uncertain" ? parsed.data.evaluation : null;
  } catch { return null; }
}
