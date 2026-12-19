import { loadConfig } from "./loadConfig.ts";

// Imported only by server.ts. Throws at boot on bad config (fail closed).
// Never pass this object to templates, JSON or the logger.
export const config = loadConfig();
