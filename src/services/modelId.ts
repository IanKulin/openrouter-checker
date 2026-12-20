import {
  MODEL_ID_PART,
  MODEL_ID_PART_MAX,
  RESERVED_COMPANY,
} from "../constants.ts";

export type ParsedModelId =
  { ok: true; company: string; model: string; id: string } | { ok: false };

function validPart(s: string): boolean {
  return (
    s.length > 0 &&
    s.length <= MODEL_ID_PART_MAX &&
    MODEL_ID_PART.test(s) &&
    !s.includes("..")
  );
}

export function parseModelId(company: unknown, model: unknown): ParsedModelId {
  if (typeof company !== "string" || typeof model !== "string")
    return { ok: false };
  if (company.toLowerCase() === RESERVED_COMPANY) return { ok: false };
  if (!validPart(company) || !validPart(model)) return { ok: false };
  return { ok: true, company, model, id: `${company}/${model}` };
}

// Parses a single "company/model" string (e.g. from a form field). Splits on the
// first "/" only; a second one lands in the model part and fails the charset check.
export function parseModelIdString(input: unknown): ParsedModelId {
  if (typeof input !== "string") return { ok: false };
  const s = input.trim();
  const i = s.indexOf("/");
  if (i < 0) return { ok: false };
  return parseModelId(s.slice(0, i), s.slice(i + 1));
}
