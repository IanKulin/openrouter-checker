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
