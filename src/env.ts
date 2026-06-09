// Optional .env loader. Keys may already be exported in the shell; if a .env
// file exists, load it too (Node >= 20.12). Import this FIRST in entry scripts
// so env vars are set before models.ts reads them at module load.
import { existsSync } from "node:fs";

if (existsSync(".env")) {
  try {
    (process as unknown as { loadEnvFile: (p: string) => void }).loadEnvFile(".env");
  } catch {
    // older Node without loadEnvFile, or unreadable file — rely on shell env
  }
}
