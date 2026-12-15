import { cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { clinicalCasesV2 } from "./clinical-case-catalog-v2.mjs";
import { clinicalCasesPro } from "./clinical-case-catalog-pro.mjs";

const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n");
if (!projectId || !clientEmail || !privateKey) throw new Error("Preencha as variáveis FIREBASE_ADMIN_* em .env.local.");

const app = initializeApp({ credential: cert({ projectId, clientEmail, privateKey }), projectId }, "visual-review-queue");
const firestore = getFirestore(app);
const visualExamPattern = /(\becg\b|eletrocardio|radiografia|raio.?x|tomografia|\btc\b|angio.?tc|ressonância|\brm\b|ultrassom|ultrassonografia|doppler|mamografia)/i;

function modalityFor(examName) {
  const name = examName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/ecg|eletrocardio/.test(name)) return "ecg";
  if (/radiografia|raio.?x|mamografia/.test(name)) return "radiografia";
  if (/ressonancia|\brm\b/.test(name)) return "ressonancia";
  if (/ultrassom|ultrassonografia|doppler/.test(name)) return "ultrassonografia";
  return "tomografia";
}

function sourceFor(clinicalCase, modality) {
  if (modality === "ecg") return {
    name: "PTB Diagnostic ECG Database (PhysioNet)",
    url: "https://physionet.org/content/ptbdb/1.0.0/",
    license: "ODC-By 1.0 — fonte aberta compatível com uso comercial, sujeita à conferência do item e atribuição",
  };
  const diagnosis = clinicalCase.diagnosis.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (diagnosis.includes("carcinoma ductal invasivo de mama") && ["radiografia", "ressonancia"].includes(modality)) return {
    name: "EA1141 — Abbreviated Breast MRI and Digital Tomosynthesis (TCIA)",
    url: "https://www.cancerimagingarchive.net/collection/ea1141/",
    license: "CC BY 4.0 — selecionar uma série compatível e registrar atribuição da coleção",
  };
  if (diagnosis.includes("adenocarcinoma colorretal")) return {
    name: "CMB-CRC (TCIA)",
    url: "https://www.cancerimagingarchive.net/collection/cmb-crc/",
    license: "CC BY 4.0 — a coleção possui CT, MR, US e DX; validar série e corte específicos",
  };
  if (diagnosis.includes("adenocarcinoma de pulmao") && modality === "tomografia") return {
    name: "RIDER Lung CT (TCIA)",
    url: "https://www.cancerimagingarchive.net/collection/rider-lung-ct/",
    license: "CC BY 4.0 — validar aderência do caso e da série selecionada",
  };
  return null;
}

const cases = [...clinicalCasesV2, ...clinicalCasesPro];
const candidates = cases.flatMap((clinicalCase) =>
  clinicalCase.exams
    .filter((exam) => visualExamPattern.test(exam.name))
    .map((exam) => {
      const modality = modalityFor(exam.name);
      const sourceCandidate = sourceFor(clinicalCase, modality);
      return {
        id: `${clinicalCase.id}--${exam.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
        caseId: clinicalCase.id,
        specialty: clinicalCase.specialty,
        diagnosis: clinicalCase.diagnosis,
        examName: exam.name,
        modality,
        status: "pending_medical_review",
        sourceStatus: sourceCandidate ? "commercially_compatible_candidate" : "source_required",
        sourceCandidate,
        reviewChecklist: [
          sourceCandidate
            ? "Selecionar uma série/imagem específica da coleção indicada, compatível com o caso."
            : "Localizar uma fonte com licença CC BY, CC0 ou outra licença que permita redistribuição comercial.",
          "Confirmar licença de redistribuição, atribuição e URL do item.",
          "Confirmar anonimização DICOM e ausência de texto queimado/identificadores.",
          "Validar correlação imagem, enunciado e laudo com médico revisor.",
          "Definir corte/traçado pedagógico que não revele a resposta antecipadamente.",
        ],
      };
    }),
);

for (let index = 0; index < candidates.length; index += 400) {
  const batch = firestore.batch();
  for (const candidate of candidates.slice(index, index + 400)) {
    batch.set(firestore.collection("clinicalExamVisualReviews").doc(candidate.id), {
      ...candidate,
      updatedAt: FieldValue.serverTimestamp(),
      ...(index === 0 ? { createdAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true });
  }
  await batch.commit();
}

console.log("Fila de curadoria visual criada/atualizada.", { candidates: candidates.length, cases: cases.length });
