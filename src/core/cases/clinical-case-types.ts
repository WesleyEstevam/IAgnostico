export type CaseSpecialty = "cardiologia" | "clinica-geral" | "infectologia" | "pediatria" | "ginecologia-obstetricia" | "anestesiologia" | "ortopedia" | "radiologia" | "oncologia" | "dermatologia";
export type CaseDifficulty = "facil" | "intermediario" | "dificil";
export type ClinicalExamVisualKind = "ecg" | "radiografia" | "tomografia" | "ressonancia" | "ultrassonografia";

/**
 * Metadados obrigatórios para qualquer exame visual usado no jogo.
 * O arquivo só é entregue ao jogador quando origem, anonimização e revisão
 * clínica tiverem sido aprovadas.
 */
export type ClinicalExamVisual = {
  examId: string;
  kind: ClinicalExamVisualKind;
  imageUrl: string;
  thumbnailUrl?: string;
  alt?: string;
  sourceName: string;
  sourceUrl: string;
  licenseName: string;
  licenseUrl: string;
  deidentified: true;
  medicalReviewStatus: "approved" | "pending" | "rejected";
  reviewedBy?: string;
  reviewedAt?: string;
};
export const FREE_PATIENT_CHAT_MESSAGES = 3;
export const PRO_PATIENT_CHAT_MESSAGES = 10;
export const PRO_CASE_SPECIALTIES: CaseSpecialty[] = ["pediatria", "ginecologia-obstetricia", "anestesiologia", "ortopedia", "radiologia", "oncologia", "dermatologia"];

export type ClinicalCaseDocument = {
  schemaVersion: 1;
  plan?: "free" | "pro";
  status: "draft" | "published" | "archived";
  specialty: CaseSpecialty;
  difficulty: CaseDifficulty;
  title: string;
  setting: string;
  summary: string;
  patient: { name: string; age: number; avatar: string };
  initialMessages: Array<{ who: "patient" | "you"; text: string }>;
  fallbackReply: string;
  exams: Array<{ name: string; result: string; kind?: "relevant" | "neutral" | "distractor"; highlighted?: boolean }>;
  /** Arquivos visuais vinculados aos exames, nunca usados como laudo. */
  examVisuals?: ClinicalExamVisual[];
  durationSeconds: number;
  maxXp: number;
  diagnosis: string;
  diagnosisAliases: string[];
  partialDiagnosisAliases: string[];
  feedback: string;
  sourceRefs: string[];
};

export type PublicClinicalCase = Omit<ClinicalCaseDocument, "diagnosis" | "diagnosisAliases" | "partialDiagnosisAliases" | "feedback" | "status" | "schemaVersion" | "exams" | "examVisuals"> & {
  id: string;
  specialtyLabel: string;
  requestedSpecialty: CaseSpecialty | "aleatorio";
  remainingSeconds: number;
  chatMessages: Array<{ who: "patient" | "you"; text: string }>;
  remainingChatMessages: number;
  exams: import("./exam-catalog").PublicExam[];
};
