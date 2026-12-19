// Stub OpenRouter for E2E. Run as its own process: node tests/e2e/stub-server.ts
import { createServer, type IncomingMessage } from "node:http";

const PORT = Number(process.env.STUB_PORT ?? 4010);
const KEY = process.env.STUB_KEY ?? "";

function fresh() {
  return {
    catalogue: [] as string[],
    counts: {} as Record<string, number>,
    inference: {} as Record<string, string>,
    authFail: null as number | null,
    catalogueFail: null as number | null,
    endpointsFail: null as number | null,
  };
}
let state = fresh();
const zero = () => ({ catalogue: 0, endpoints: 0, probe: 0 });
let counts = zero();

async function readJson(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  let s = "";
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const p = url.pathname;

  if (p.startsWith("/__control/")) {
    if (p === "/__control/state") {
      const patch = await readJson(req);
      for (const [k, v] of Object.entries(patch)) {
        if (k === "catalogue") state.catalogue = v as string[];
        else if (k === "counts" || k === "inference")
          Object.assign(state[k], v);
        else (state as Record<string, unknown>)[k] = v;
      }
      return send(200, {});
    }
    if (p === "/__control/reset") {
      state = fresh();
      counts = zero();
      return send(200, {});
    }
    if (p === "/__control/reset-counts") {
      counts = zero();
      return send(200, {});
    }
    if (p === "/__control/counts") return send(200, counts);
    return send(404, {});
  }

  const m = /^\/api\/v1(\/.*)$/.exec(p);
  if (!m) return send(404, { error: { code: 404 } });
  const path = m[1];
  const isProbe = path === "/chat/completions";
  const isCat = path === "/models";
  const em = /^\/models\/(.+)\/endpoints$/.exec(path);
  if (isCat) counts.catalogue++;
  else if (em) counts.endpoints++;
  else if (isProbe) counts.probe++;

  // Catalogue endpoints are public: the app must not send a key to them.
  if (!isProbe && req.headers.authorization)
    return send(400, { error: "key sent to a public endpoint" });
  if (isProbe && req.headers.authorization !== `Bearer ${KEY}`)
    return send(401, { error: "bad key" });
  if (isProbe && state.authFail)
    return send(state.authFail, { error: { message: "secret upstream text" } });

  if (isCat) {
    if (state.catalogueFail) return send(state.catalogueFail, {});
    return send(200, { data: state.catalogue.map((id) => ({ id })) });
  }
  if (em) {
    if (state.endpointsFail) return send(state.endpointsFail, {});
    const id = decodeURIComponent(em[1]);
    const n = state.counts[id];
    if (n === undefined) return send(404, { error: { code: 404 } });
    return send(200, {
      data: { id, endpoints: Array.from({ length: n }, () => ({})) },
    });
  }
  if (isProbe) {
    const body = await readJson(req);
    const mode = state.inference[String(body.model)] ?? "ok";
    if (mode === "fail") return send(500, { error: { message: "boom" } });
    if (mode === "empty") return send(200, { choices: [] });
    if (mode === "slow") await new Promise((r) => setTimeout(r, 3000));
    return send(200, { choices: [{ message: { content: "Hello" } }] });
  }
  return send(404, {});
}).listen(PORT, "127.0.0.1");
