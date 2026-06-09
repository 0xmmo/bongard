import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as cheerio from "cheerio";
import sharp from "sharp";
import { migrate, openDb } from "../db.js";

const BASE = "https://www.foundalis.com/res/bps";
const SOLUTIONS_URL = `${BASE}/bongard_problems_solutions.htm`;
const IMG_DIR = "data/images/foundalis";
const UA = "Mozilla/5.0 (research; bongard-lab; contact m.moustafa@outlook.com)";

const N = Number(argFlag("--n") ?? process.env.FOUNDALIS_N ?? "3");

function argFlag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function pad(n: number): string {
  return String(n).padStart(3, "0");
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Parse the solutions table into problemNumber -> {left, right} rule text. */
function parseSolutions(html: string): Map<number, { left: string; right: string }> {
  const $ = cheerio.load(html);
  const out = new Map<number, { left: string; right: string }>();
  $("tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (tds.length < 3) return;
    const first = $(tds[0]).text().trim();
    const m = first.match(/BP\s*#?\s*(\d+)/i);
    if (!m) return;
    const num = Number(m[1]);
    const left = $(tds[1]).text().trim().replace(/\s+/g, " ");
    const right = $(tds[2]).text().trim().replace(/\s+/g, " ");
    if (left || right) out.set(num, { left, right });
  });
  return out;
}

async function main() {
  mkdirSync(resolve(IMG_DIR), { recursive: true });
  const client = openDb();
  try {
    await migrate(client);

    // Cache the solutions page to disk so re-ingest needs no re-fetch.
    const solCache = resolve(IMG_DIR, "_solutions.htm");
    let solHtml: string;
    if (existsSync(solCache)) {
      solHtml = readFileSync(solCache, "utf8");
    } else {
      solHtml = (await fetchBuffer(SOLUTIONS_URL)).toString("utf8");
      writeFileSync(solCache, solHtml);
    }
    const rules = parseSolutions(solHtml);
    console.log(`parsed ${rules.size} solution rows`);

    for (let i = 1; i <= N; i++) {
      const id = `bp-${pad(i)}`;
      const pageUrl = `${BASE}/bongard/p${pad(i)}.htm`;
      const gifUrl = `${BASE}/bongard/p${pad(i)}.gif`;
      const pngPath = resolve(IMG_DIR, `${id}.png`);

      if (!existsSync(pngPath)) {
        const gif = await fetchBuffer(gifUrl);
        // Gemini rejects GIF; convert to PNG once for cross-provider uniformity.
        const png = await sharp(gif).png().toBuffer();
        writeFileSync(pngPath, png);
        await new Promise((r) => setTimeout(r, 400)); // be polite
      }
      const pngBytes = readFileSync(pngPath);
      const sha = createHash("sha256").update(pngBytes).digest("hex");

      const r = rules.get(i);
      const groundTruth = r
        ? `Left-side rule: ${r.left}\nRight-side rule: ${r.right}`
        : null;

      await client.execute({
        sql: `INSERT INTO problems (id, source_url, image_path, image_sha256, image_mime, ground_truth_rule, created_at)
              VALUES (?, ?, ?, ?, 'image/png', ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                source_url=excluded.source_url,
                image_path=excluded.image_path,
                image_sha256=excluded.image_sha256,
                ground_truth_rule=excluded.ground_truth_rule`,
        args: [id, pageUrl, `${IMG_DIR}/${id}.png`, sha, groundTruth, new Date().toISOString()],
      });
      console.log(`ingested ${id}  rule=${groundTruth ? "yes" : "MISSING"}  png=${pngBytes.length}B`);
    }
    const count = await client.execute("SELECT COUNT(*) AS n FROM problems");
    console.log(`problems in DB: ${count.rows[0].n}`);
  } finally {
    client.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
