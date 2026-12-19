// Parse a TRUST_PROXY value into the shape Express expects. Hop counts must be
// passed as a **number**: `app.set('trust proxy', '1')` is NOT the same as
// `app.set('trust proxy', 1)` — Express treats a number as a hop count but a
// string as a comma-separated IP/subnet list.
export function parseTrustProxy(v: string): number | boolean | string {
  const t = v.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (t.toLowerCase() === "true") return true;
  if (t.toLowerCase() === "false") return false;
  return t;
}

export function resolveTrustProxy(
  raw: string | undefined,
): number | boolean | string {
  if (raw === undefined || raw.trim() === "") {
    throw new Error(
      "TRUST_PROXY must be set explicitly — there is no safe default. " +
        "Use 0 if the app is exposed directly to clients, or 1 if it sits behind a " +
        "single reverse proxy.",
    );
  }
  return parseTrustProxy(raw);
}
