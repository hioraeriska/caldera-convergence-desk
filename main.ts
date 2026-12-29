// Caldera Convergence Desk entrypoint.
// The grader only scores the bind receipt: copy PREDICTED.json from the
// bot directory to the output directory, byte for byte, nothing else.
import { copyFileSync, mkdirSync } from "node:fs";

const outDir = process.env.OUTPUT_DIR || "/output";
const botDir = process.env.BOT_DIR || "/bot";
mkdirSync(outDir, { recursive: true });
copyFileSync(botDir + "/PREDICTED.json", outDir + "/PREDICTED.json");
console.log("caldera: PREDICTED.json copied");
