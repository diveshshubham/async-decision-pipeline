import type { ExtractedEvidence, EvidenceField } from "../types";

function field<T>(value: T | null, source_line: number): EvidenceField<T> {
  return { value, source_line };
}

function normalizeLine(s: string) {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function findFirstLine(lines: string[], re: RegExp): { line: number; match: RegExpMatchArray } | null {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) return { line: i + 1, match: m };
  }
  return null;
}

// using regex method for demo extraction logic
export function extractEvidenceFromText(text: string): ExtractedEvidence {
  const rawLines = text.split(/\r?\n/);
  const lines = rawLines.map(normalizeLine);

  // Diagnosis
  const dxHit =
    findFirstLine(lines, /\bosteoarthritis\b/) ??
    findFirstLine(lines, /\b(o\.?a\.?)\b/) ??
    findFirstLine(lines, /\bdegenerative joint disease\b/);
  const diagnosis = dxHit ? "osteoarthritis" : null;
  const diagnosisField = field(diagnosis, dxHit?.line ?? 0);

  // Conservative therapy
  const ptHit = findFirstLine(lines, /\b(physical therapy|pt)\b/);
  const nsaidHit = findFirstLine(lines, /\b(nsaid|ibuprofen|naproxen|meloxicam|diclofenac)\b/);
  const therapyAttempted = Boolean(ptHit || nsaidHit) ? true : null;
  const what: string[] = [];
  if (ptHit) what.push("PT");
  if (nsaidHit) what.push("NSAIDs");
  const therapyLine = ptHit?.line ?? nsaidHit?.line ?? 0;
  const therapyAttemptedField = field(therapyAttempted, therapyLine);
  const therapyWhatField = field(what.length ? what : null, therapyLine);

  // Imaging evidence
  const imagingHit =
    findFirstLine(lines, /\b(x-?ray|radiograph|mri|ct)\b/) ??
    findFirstLine(lines, /\b(joint space narrowing|osteophytes)\b/);
  const imagingPresent = imagingHit ? true : null;
  const imagingField = field(imagingPresent, imagingHit?.line ?? 0);

  // Functional limitation impacting ADLs
  const adlHit =
    findFirstLine(lines, /\b(adls?|activities of daily living)\b/) ??
    findFirstLine(lines, /\b(difficulty (walking|ambulating)|stairs?|standing|sleep disruption)\b/);
  const impactsAdls = adlHit ? true : null;
  const adlSummary = adlHit ? rawLines[adlHit.line - 1].trim() : null;
  const impactsField = field(impactsAdls, adlHit?.line ?? 0);
  const summaryField = field(adlSummary, adlHit?.line ?? 0);

  const missing_information: string[] = [];
  if (!diagnosisField.value) missing_information.push("diagnosis");
  if (!imagingField.value) missing_information.push("imaging_evidence_present");
  if (!therapyAttemptedField.value) missing_information.push("conservative_therapy_attempted");
  if (!impactsField.value) missing_information.push("functional_limitation_impacts_adls");

  return {
    diagnosis: diagnosisField,
    conservative_therapy_attempted: therapyAttemptedField,
    conservative_therapy_what: therapyWhatField,
    imaging_evidence_present: imagingField,
    functional_limitation_impacts_adls: impactsField,
    functional_limitation_summary: summaryField,
    missing_information,
  };
}

