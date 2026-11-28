export type DiagnosisEvaluation = "correct" | "partial" | "incorrect";
export type DiagnosisOutcome = DiagnosisEvaluation | "unavailable";
export const DIAGNOSIS_PROMPT_VERSION = "diagnosis-evaluation-v1";

export function normalizeDiagnosis(value: string) {
  return value.normalize("NFKC").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]+/g, " ").trim();
}
/** null means undecidable locally. Never accept a diagnosis merely contained in a sentence. */
export function classifyDiagnosisLocally(hypothesis: string, correctAliases: string[], partialAliases: string[] = []): DiagnosisEvaluation | null {
  if (/[?？]/.test(hypothesis)) return null;
  const value = normalizeDiagnosis(hypothesis);
  if (!value) return hypothesis.trim() ? null : "incorrect";
  const correct = new Set(correctAliases.map(normalizeDiagnosis).filter(Boolean));
  const partial = new Set(partialAliases.map(normalizeDiagnosis).filter(Boolean));
  if (correct.has(value) && partial.has(value)) return null;
  if (correct.has(value)) return "correct";
  if (partial.has(value)) return "partial";
  const negated = value.replace(/^(?:nao e|nao se trata de|descarto|excluo|sem) /, "");
  if (negated !== value && correct.has(negated)) return "incorrect";
  return null;
}
