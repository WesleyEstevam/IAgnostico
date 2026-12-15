import type { ClinicalExamVisual, ClinicalExamVisualKind } from "./clinical-case-types";

export type ExamCategory =
  | "Laboratório"
  | "Cardiovascular e respiratório"
  | "Imagem"
  | "Microbiologia e sorologia"
  | "Procedimentos e especializados";

export type ExamResultState = "normal" | "alterado" | "inespecifico";

export type ExamCatalogItem = {
  id: string;
  name: string;
  category: ExamCategory;
  aliases?: string[];
  normalResult: string;
};

export type CaseExamResult = {
  name: string;
  result: string;
  kind?: "relevant" | "neutral" | "distractor";
};

export type PublicExam = Pick<ExamCatalogItem, "id" | "name" | "category"> & {
  result: string;
  state: ExamResultState;
  visual?: PublicExamVisual;
};

export type PublicExamVisual = {
  kind: ClinicalExamVisualKind;
  imageUrl: string;
  thumbnailUrl?: string;
  alt: string;
  sourceName: string;
  sourceUrl: string;
  licenseName: string;
  licenseUrl: string;
};

export const EXAM_CATALOG: readonly ExamCatalogItem[] = [
  { id: "hemograma", name: "Hemograma completo", category: "Laboratório", aliases: ["hemograma", "plaquetas"], normalResult: "Sem alterações relevantes." },
  { id: "eletrólitos", name: "Eletrólitos", category: "Laboratório", aliases: ["sódio", "potássio"], normalResult: "Sódio e potássio dentro da faixa de referência." },
  { id: "funcao-renal", name: "Função renal", category: "Laboratório", aliases: ["função renal", "creatinina", "ureia"], normalResult: "Sem alterações relevantes." },
  { id: "funcao-hepatica", name: "Função hepática", category: "Laboratório", aliases: ["função hepática", "transaminases"], normalResult: "Sem alterações relevantes." },
  { id: "glicemia", name: "Glicemia", category: "Laboratório", aliases: ["glicemia capilar", "glicemia"], normalResult: "Dentro da faixa de referência." },
  { id: "pcr", name: "Proteína C reativa", category: "Laboratório", aliases: ["proteína c reativa", "pcr"], normalResult: "Dentro da faixa de referência." },
  { id: "lactato", name: "Lactato", category: "Laboratório", aliases: ["lactato"], normalResult: "Dentro da faixa de referência." },
  { id: "gasometria", name: "Gasometria arterial", category: "Laboratório", aliases: ["gasometria"], normalResult: "Sem distúrbio ácido-base ou alteração gasométrica relevante." },
  { id: "troponina", name: "Troponina", category: "Laboratório", aliases: ["troponina"], normalResult: "Dentro da faixa de referência." },
  { id: "bnp", name: "BNP", category: "Laboratório", aliases: ["bnp", "nt-probnp"], normalResult: "Dentro da faixa de referência." },
  { id: "ddimero", name: "D-dímero", category: "Laboratório", aliases: ["d-dímero", "d dimero"], normalResult: "Dentro da faixa de referência para a idade." },
  { id: "lipase", name: "Lipase", category: "Laboratório", aliases: ["lipase"], normalResult: "Dentro da faixa de referência." },
  { id: "urina", name: "Urina tipo 1", category: "Laboratório", aliases: ["urina tipo 1", "eas"], normalResult: "Sem achados infecciosos ou hemáticos relevantes." },
  { id: "beta-hcg", name: "Beta-hCG", category: "Laboratório", aliases: ["beta-hcg", "beta hcg"], normalResult: "Resultado sem alteração relevante para o contexto clínico." },
  { id: "coagulograma", name: "Coagulograma", category: "Laboratório", aliases: ["coagulograma", "inr", "tapa"], normalResult: "Sem alterações relevantes." },
  { id: "ecg", name: "Eletrocardiograma", category: "Cardiovascular e respiratório", aliases: ["ecg", "eletrocardiograma"], normalResult: "Ritmo sinusal, sem alterações agudas relevantes." },
  { id: "oximetria", name: "Oximetria de pulso", category: "Cardiovascular e respiratório", aliases: ["oximetria", "saturação"], normalResult: "Saturação adequada em ar ambiente." },
  { id: "ecocardiograma", name: "Ecocardiograma", category: "Cardiovascular e respiratório", aliases: ["ecocardiograma"], normalResult: "Sem alterações estruturais relevantes para o caso." },
  { id: "rx-torax", name: "Radiografia de tórax", category: "Imagem", aliases: ["radiografia de tórax", "raio x de tórax"], normalResult: "Sem alterações cardiopulmonares agudas." },
  { id: "tc-torax", name: "Tomografia de tórax", category: "Imagem", aliases: ["tc de tórax", "tomografia de tórax"], normalResult: "Sem achados agudos relevantes." },
  { id: "tc-cranio", name: "Tomografia de crânio", category: "Imagem", aliases: ["tc de crânio", "tomografia de crânio", "tc de cranio"], normalResult: "Sem achados agudos relevantes." },
  { id: "rm-cranio", name: "Ressonância magnética de crânio", category: "Imagem", aliases: ["rm de crânio", "ressonância de crânio", "ressonancia de cranio"], normalResult: "Sem achados relevantes para o contexto clínico." },
  { id: "us-abdome", name: "Ultrassom de abdome", category: "Imagem", aliases: ["ultrassom de abdome", "ultrassonografia abdominal"], normalResult: "Sem achados relevantes para o quadro." },
  { id: "us-transvaginal", name: "Ultrassom transvaginal", category: "Imagem", aliases: ["ultrassom transvaginal"], normalResult: "Sem achados relevantes para o quadro." },
  { id: "doppler", name: "Doppler vascular", category: "Imagem", aliases: ["doppler", "doppler venoso"], normalResult: "Sem trombose ou obstrução relevante." },
  { id: "us-partes-moles", name: "Ultrassom de partes moles", category: "Imagem", aliases: ["ultrassom de partes moles"], normalResult: "Sem coleção ou alteração relevante." },
  { id: "rx-membro", name: "Radiografia de membro", category: "Imagem", aliases: ["radiografia de membro", "radiografia"], normalResult: "Sem alteração óssea aguda relevante." },
  { id: "hemocultura", name: "Hemoculturas", category: "Microbiologia e sorologia", aliases: ["hemocultura", "hemoculturas"], normalResult: "Sem crescimento até o momento." },
  { id: "cultura", name: "Cultura de material clínico", category: "Microbiologia e sorologia", aliases: ["cultura", "urocultura"], normalResult: "Sem crescimento relevante." },
  { id: "microscopia", name: "Microscopia e colorações", category: "Microbiologia e sorologia", aliases: ["gram", "baciloscopia", "tinta da china", "exame micológico"], normalResult: "Sem microrganismos identificados na amostra." },
  { id: "teste-molecular", name: "Teste molecular direcionado", category: "Microbiologia e sorologia", aliases: ["pcr", "rt-pcr", "teste molecular", "hiv rna"], normalResult: "Não detectável na amostra analisada." },
  { id: "sorologia", name: "Sorologias", category: "Microbiologia e sorologia", aliases: ["vdrl", "treponêmico", "teste hiv", "igg", "antígeno criptocócico"], normalResult: "Sem marcador reagente relevante para o contexto." },
  { id: "gota-espessa", name: "Gota espessa", category: "Microbiologia e sorologia", aliases: ["gota espessa", "malária"], normalResult: "Sem hemoparasitas visualizados." },
  { id: "liquor", name: "Análise do líquor", category: "Procedimentos e especializados", aliases: ["líquor", "liquor", "pressão de abertura"], normalResult: "Sem padrão inflamatório ou infeccioso relevante." },
  { id: "exame-especular", name: "Exame especular", category: "Procedimentos e especializados", aliases: ["exame especular"], normalResult: "Sem achados relevantes." },
  { id: "avaliacao-dermatologica", name: "Avaliação dermatológica", category: "Procedimentos e especializados", aliases: ["avaliação dermatológica"], normalResult: "Sem achados específicos além do descrito no exame físico." },
  { id: "exame-direcionado", name: "Exame direcionado da especialidade", category: "Procedimentos e especializados", normalResult: "Sem achado adicional relevante." },
];

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function resolveExamCatalogId(name: string) {
  const normalized = normalize(name);
  const exact = EXAM_CATALOG.find((exam) =>
    [exam.name, ...(exam.aliases ?? [])].some((alias) => normalize(alias) === normalized),
  );
  if (exact) return exact.id;
  if (/pcr|teste molecular|hiv rna/.test(normalized)) return "teste-molecular";
  if (/cultura/.test(normalized)) return "cultura";
  if (/gram|baciloscopia|tinta da china|micologic/.test(normalized)) return "microscopia";
  if (/liquor|pressao de abertura/.test(normalized)) return "liquor";
  if (/radiografia.*torax/.test(normalized)) return "rx-torax";
  if (/tc.*torax|tomografia.*torax/.test(normalized)) return "tc-torax";
  if (/tc.*cranio|tomografia.*cranio/.test(normalized)) return "tc-cranio";
  if (/rm.*cranio|ressonancia.*cranio/.test(normalized)) return "rm-cranio";
  if (/ultrassom.*transvaginal/.test(normalized)) return "us-transvaginal";
  if (/ultrassom.*partes moles/.test(normalized)) return "us-partes-moles";
  if (/ultrassom|ultrassonografia/.test(normalized)) return "us-abdome";
  if (/doppler/.test(normalized)) return "doppler";
  if (/hemograma|plaquetas/.test(normalized)) return "hemograma";
  if (/sodio|potassio|eletrolit/.test(normalized)) return "eletrólitos";
  if (/creatinina|ureia|funcao renal/.test(normalized)) return "funcao-renal";
  if (/glicemia/.test(normalized)) return "glicemia";
  if (/troponina/.test(normalized)) return "troponina";
  if (/bnp/.test(normalized)) return "bnp";
  if (/d.?dimero/.test(normalized)) return "ddimero";
  if (/lipase/.test(normalized)) return "lipase";
  if (/lactato/.test(normalized)) return "lactato";
  if (/oximetria/.test(normalized)) return "oximetria";
  if (/ecg|eletrocardiograma/.test(normalized)) return "ecg";
  if (/ecocardiograma/.test(normalized)) return "ecocardiograma";
  if (/urina/.test(normalized)) return "urina";
  if (/vdrl|treponemico|sorolog|antigeno/.test(normalized)) return "sorologia";
  return "exame-direcionado";
}

function stateFor(exam: CaseExamResult): ExamResultState {
  if (exam.kind === "neutral") return "normal";
  if (exam.kind === "distractor") return "inespecifico";
  return /\b(sem|normal|negativ|nao reagente|dentro da faixa|nao detect)/i.test(normalize(exam.result))
    ? "normal"
    : "alterado";
}

function isApprovedVisual(visual: ClinicalExamVisual): visual is ClinicalExamVisual & { medicalReviewStatus: "approved" } {
  try {
    const isAllowedUrl = (value: string) => new URL(value).protocol === "https:";
    return visual.deidentified === true &&
      visual.medicalReviewStatus === "approved" &&
      isAllowedUrl(visual.imageUrl) &&
      isAllowedUrl(visual.sourceUrl) &&
      isAllowedUrl(visual.licenseUrl) &&
      Boolean(visual.sourceName.trim()) &&
      Boolean(visual.licenseName.trim()) &&
      Boolean(visual.reviewedBy?.trim()) &&
      Boolean(visual.reviewedAt);
  } catch {
    return false;
  }
}

function toPublicVisual(visual: ClinicalExamVisual): PublicExamVisual {
  return {
    kind: visual.kind,
    imageUrl: visual.imageUrl,
    thumbnailUrl: visual.thumbnailUrl,
    alt: visual.alt?.trim() || `Imagem de ${visual.kind} do caso clínico`,
    sourceName: visual.sourceName,
    sourceUrl: visual.sourceUrl,
    licenseName: visual.licenseName,
    licenseUrl: visual.licenseUrl,
  };
}

export function buildPublicExamMenu(caseExams: readonly CaseExamResult[], examVisuals: readonly ClinicalExamVisual[] = []): PublicExam[] {
  const resultsById = new Map<string, CaseExamResult[]>();
  for (const exam of caseExams) {
    const id = resolveExamCatalogId(exam.name);
    const entries = resultsById.get(id) ?? [];
    entries.push(exam);
    resultsById.set(id, entries);
  }

  const approvedVisualsByExamId = new Map(
    examVisuals.filter(isApprovedVisual).map((visual) => [visual.examId, toPublicVisual(visual)]),
  );

  return EXAM_CATALOG.map((exam) => {
    const caseResults = resultsById.get(exam.id);
    if (!caseResults?.length) {
      return { id: exam.id, name: exam.name, category: exam.category, result: exam.normalResult, state: "normal", visual: approvedVisualsByExamId.get(exam.id) };
    }
    const states = caseResults.map(stateFor);
    const state = states.includes("alterado")
      ? "alterado"
      : states.includes("inespecifico")
        ? "inespecifico"
        : "normal";
    return {
      id: exam.id,
      name: exam.name,
      category: exam.category,
      result: caseResults.map((item) => item.result).join(" · "),
      state,
      visual: approvedVisualsByExamId.get(exam.id),
    };
  });
}

