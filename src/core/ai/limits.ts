// Safe to share with form validation. Secrets and environment stay server-side.
export const AI_TEXT_LIMITS = Object.freeze({
  questionCharacters: 300,
  patientReplyCharacters: 350,
  diagnosisCharacters: 300,
  feedbackCharacters: 500,
  messages: 32,
  requestBytes: 131072,
});
