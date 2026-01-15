// Evidence extraction schema for validating the structure of extracted data.
// This JSON schema ensures that evidence fields such as diagnosis, therapy details,
// imaging evidence, functional limitations, and missing information are present and correctly typed.
// The schema is used by Ajv for runtime payload validation in pipeline stages, enforcing
// both required fields and constraints (e.g., no unexpected properties, correct data types).
export const extractedEvidenceJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "diagnosis",
    "conservative_therapy_attempted",
    "conservative_therapy_what",
    "imaging_evidence_present",
    "functional_limitation_impacts_adls",
    "functional_limitation_summary",
    "missing_information",
  ],
  properties: {
    diagnosis: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: { anyOf: [{ type: "string" }, { type: "null" }] },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    conservative_therapy_attempted: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: { anyOf: [{ type: "boolean" }, { type: "null" }] },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    conservative_therapy_what: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: {
          anyOf: [
            {
              type: "array",
              items: { type: "string" },
            },
            { type: "null" },
          ],
        },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    imaging_evidence_present: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: { anyOf: [{ type: "boolean" }, { type: "null" }] },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    functional_limitation_impacts_adls: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: { anyOf: [{ type: "boolean" }, { type: "null" }] },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    functional_limitation_summary: {
      type: "object",
      additionalProperties: false,
      required: ["value", "source_line"],
      properties: {
        value: { anyOf: [{ type: "string" }, { type: "null" }] },
        source_line: { type: "integer", minimum: 0 },
      },
    },
    missing_information: {
      type: "array",
      items: { type: "string" },
    },
  },
} as const;

