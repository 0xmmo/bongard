// Reusable visualization command:
//   npm run viz
// Refreshes docs/data/results.{json,js} from the SQLite DB and opens the static
// explorer directly as a file:// URL (no server — the page reads the inlined
// window.RESULTS from results.js). Set VIZ_NO_OPEN=1 to only refresh the data.
import { spawn } from "node:child_process";
import { platform } from "node:os";
import { resolve } from "node:path";
import { writeVizData } from "./export-data.js";

const n = await writeVizData();
console.log(`refreshed docs/data/results.{json,js} (${n} rows)`);

const htmlPath = resolve("docs/index.html");
if (process.env.VIZ_NO_OPEN) {
  console.log(`open it directly: ${htmlPath}`);
} else {
  const opener = platform() === "darwin" ? "open" : platform() === "win32" ? "start" : "xdg-open";
  spawn(opener, [htmlPath], { stdio: "ignore", detached: true }).unref();
  console.log(`opened ${htmlPath}`);
}
