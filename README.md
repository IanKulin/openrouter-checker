# openrouter-check

A small self-hosted service that reports whether OpenRouter models are available, as JSON for Uptime Kuma (or similar) plus a dashboard where you can also check a model by name (catalogue only). Public lookups use the model catalogue only; authenticated lookups also run a tiny inference probe.

There are two ways to use it: call the public instance at <https://openrouter-check.kulinsystems.dev>, or [self host](#self-hosting-with-docker) your own copy if you want inference probes.

## Using the public endpoint

No account or key needed. It checks the OpenRouter catalogue only and never spends tokens.

```sh
curl https://openrouter-check.kulinsystems.dev/v1/anthropic/claude-sonnet-4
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
- `inference`: result of the last probe if within the freshness window, else `UNKNOWN`. Only the private endpoint ever probes, so on the public instance this is normally `UNKNOWN`.
- A fresh failed probe forces `status` to `DOWN`.
- `status_checked_at` / `inference_checked_at`: ISO 8601 time of the last check, or `null`.
- `providers`: number of providers OpenRouter lists for the model.

Variant suffixes work too, e.g. `/v1/meta-llama/llama-3.3-70b-instruct:free`.

| HTTP | Meaning                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 200  | Every normal lookup, including `DOWN` and `UNKNOWN` — inspect the body                                                                          |
| 400  | Invalid model ID                                                                                                                                |
| 401  | Private endpoint without a valid key                                                                                                            |
| 404  | Model never seen before **and** not in OpenRouter's catalogue (nothing is stored). A model that was seen and later delisted returns 200 `DOWN`. |
| 429  | Rate limited                                                                                                                                    |
| 500  | The checker itself is broken, e.g. an inference probe was rejected by OpenRouter for a bad `OPENROUTER_API_KEY` (401) or no credit (402)        |

### Uptime Kuma

Add an HTTP(s) – Json Query monitor on `https://openrouter-check.kulinsystems.dev/v1/<company>/<model>`, JSON query `status`, expected value `UP`. Because the HTTP code is 200 for `DOWN`, rely on the JSON query rather than "accepted status codes"; a 404 or 500 also alerts.

## Self hosting with Docker

Self hosting gives you the private endpoint, which runs a real inference probe. The image is published at `ghcr.io/iankulin/openrouter-check`; source is at <https://github.com/IanKulin/openrouter-checker>.

Create a `.env` (start from [`.env.example`](.env.example)) with at least `OPENROUTER_API_KEY`, `APP_API_KEY` (`openssl rand -hex 32`) and `TRUST_PROXY`, then save this as `docker-compose.yml`:

```yaml
services:
  app:
    image: ghcr.io/iankulin/openrouter-check:latest
    platform: linux/amd64
    ports:
      - "3000:3000"
    volumes:
      - ./data:/app/data # SQLite database lives here
    env_file: .env
    restart: unless-stopped
```

```sh
docker compose up -d
curl localhost:3000/health
```

Update with `docker compose pull && docker compose up -d`. The app refuses to boot if required config is missing or malformed.

### Private endpoint

```sh
curl -H "Authorization: Bearer $APP_API_KEY" localhost:3000/v1/private/anthropic/claude-sonnet-4
```

Same response shape as the public endpoint, but it also sends a tiny chat completion to the model (at most once per model per freshness window), so `inference` reflects a real answer. The result is then visible on the public endpoint too.

For Uptime Kuma, use the same Json Query monitor on `/v1/private/<company>/<model>` with header `Authorization: Bearer <APP_API_KEY>`, JSON query `status`, expected value `UP`. Use the public URL instead if you don't want to pay for probes.

### Configuration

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

### Notes

- **Probe cost:** each private probe is a real (tiny, `max_tokens: 16`) chat completion and is be billed. At most one per model per freshness window.
- **Single instance only:** request de-duplication and failure backoff are in-process.
- **Keep `./data` mounted** so history survives container upgrades.
- **Dashboard is unauthenticated:** it shows which model IDs have been requested. Put the service behind a TLS reverse proxy (with `TRUST_PROXY=1`) and restrict access there, or keep it on a private network.
- Models are only stored once confirmed in OpenRouter's catalogue, so the table can't be filled by arbitrary IDs.

## Developing

Stack - Node/Express/EJS & SQLite

```sh
npm install
cp .env.example .env     # fill in OPENROUTER_API_KEY, APP_API_KEY, TRUST_PROXY
npm run dev              # or: npm start
```

Requires Node 26.

```sh
npm run typecheck && npm run lint && npm run test:unit
npx playwright install chromium && npm run test:e2e   # spawns a stub OpenRouter and the app
npm run docker:build
```

### Contributions

Contributions are not expected, but reported security issues are appreciated via [github](https://github.com/IanKulin/openrouter-checker/issues).

## Legal

- Released under the [MIT License](LICENSE).
- AI tools were used in the production of this software
