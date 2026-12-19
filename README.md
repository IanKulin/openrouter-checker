# openrouter-check

A small self-hosted service that reports whether OpenRouter models are available, as JSON for Uptime Kuma (or similar) plus a read-only dashboard. Public lookups use the model catalogue only; authenticated lookups also run a tiny inference probe.

Stack and conventions: see `docs/SSR_Playbook.md`. Design: `docs/IMPLEMENTATION.md`.

## Setup

```sh
npm install
cp .env.example .env     # fill in OPENROUTER_API_KEY, APP_API_KEY (openssl rand -hex 32), TRUST_PROXY
npm run dev              # or: npm start
```

Requires Node 26. The app refuses to boot if required config is missing or malformed.

## Configuration

| Var                                                        | Default                        | Notes                                                                   |
| ---------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `OPENROUTER_API_KEY`                                       | required                       | Used only for inference probes; the catalogue calls are unauthenticated |
| `APP_API_KEY`                                              | required, ≥32 chars            | Bearer token for `/v1/private/*`                                        |
| `TRUST_PROXY`                                              | required                       | `0` exposed directly, `1` behind one reverse proxy                      |
| `PORT`                                                     | 3000                           |                                                                         |
| `DB_DIR`                                                   | `data`                         | SQLite file is `${DB_DIR}/app.db`                                       |
| `CHECK_INTERVAL_SECONDS`                                   | 300                            | Freshness window for catalogue and inference results                    |
| `INFERENCE_TIMEOUT_MS`                                     | 20000                          |                                                                         |
| `CATALOGUE_TIMEOUT_MS`                                     | 10000                          | Applies to catalogue and provider-count calls                           |
| `CATALOGUE_CACHE_SECONDS`                                  | = check interval               | Lifetime of the in-memory list of catalogue model IDs                   |
| `FAILURE_BACKOFF_SECONDS`                                  | 30                             | Pause before retrying a failed OpenRouter call                          |
| `OPENROUTER_BASE_URL`                                      | `https://openrouter.ai/api/v1` | Override for testing                                                    |
| `PRIVATE_RATE_LIMIT_PER_MIN` / `PUBLIC_RATE_LIMIT_PER_MIN` | 30 / 120                       | Per IP                                                                  |

## API

```sh
curl localhost:3000/v1/anthropic/claude-sonnet-4
curl -H "Authorization: Bearer $APP_API_KEY" localhost:3000/v1/private/anthropic/claude-sonnet-4
```

```json
{
  "company": "anthropic",
  "model": "claude-sonnet-4",
  "status": "UP",
  "inference": "UNKNOWN",
  "status_checked_at": "2026-12-19T00:00:00.000Z",
  "inference_checked_at": null,
  "providers": 4
}
```

- `status`: `UP` (in catalogue, ≥1 provider, no fresh failed probe), `DOWN`, or `UNKNOWN` (can't tell, e.g. OpenRouter outage).
- `inference`: result of the last probe if within the freshness window, else `UNKNOWN`. Only the private endpoint ever probes; its result is then visible on the public one.
- A fresh failed probe forces `status` to `DOWN`.

| HTTP | Meaning                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 200  | Every normal lookup, including `DOWN` and `UNKNOWN` — inspect the body                                                                          |
| 400  | Invalid model ID                                                                                                                                |
| 401  | Private endpoint without a valid key                                                                                                            |
| 404  | Model never seen before **and** not in OpenRouter's catalogue (nothing is stored). A model that was seen and later delisted returns 200 `DOWN`. |
| 429  | Rate limited                                                                                                                                    |
| 500  | The checker itself is broken, e.g. an inference probe was rejected by OpenRouter for a bad `OPENROUTER_API_KEY` (401) or no credit (402)        |

## Uptime Kuma

Add an HTTP(s) – Json Query monitor on `/v1/private/<company>/<model>` with header `Authorization: Bearer <APP_API_KEY>`, JSON query `status`, expected value `UP`. Use the public URL with query `status` if you don't want to pay for probes. Because the HTTP code is 200 for `DOWN`, rely on the JSON query rather than "accepted status codes"; a 404 or 500 also alerts.

## Notes

- **Probe cost:** each private probe is a real (tiny, `max_tokens: 16`) chat completion and may be billed. At most one per model per freshness window.
- **Single instance only:** request de-duplication and failure backoff are in-process.
- **Dashboard is unauthenticated:** it shows which model IDs have been requested. Keep it on a private network or behind the reverse proxy's auth.
- Models are only stored once confirmed in OpenRouter's catalogue, so the table can't be filled by arbitrary IDs.

## Development

```sh
npm run typecheck && npm run lint && npm run test:unit
npx playwright install chromium && npm run test:e2e   # spawns a stub OpenRouter and the app
npm run docker:build
```

## Legal

* Copyright © 2026 Kulin Systems Development. Released under the [MIT License](LICENSE).
* AI tools were used in the production of this software
