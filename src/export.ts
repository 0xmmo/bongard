// Writes docs/data/results.{json,js} from the results table.
//   npm run export
import { writeVizData } from "./export-data.js";

const n = await writeVizData();
console.log(`exported ${n} rows -> docs/data/results.{json,js}`);
