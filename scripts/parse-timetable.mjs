import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseCsvRows, parseXlsxBuffer } from "../js/xlsx-lite.js";
import { parseExamTableRows } from "../js/exam-parser.js";
import { findExamPeriod } from "../js/exam-periods.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTPUT_FILE = path.join(__dirname, "../data/exams.json");

function readCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (const arg of argv) {
    if (arg.startsWith("--")) {
      const [k, ...rest] = arg.slice(2).split("=");
      flags[k] = rest.length ? rest.join("=") : true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function main() {
  const { positional, flags } = readCliArgs(process.argv.slice(2));
  const inputPath = positional[0] ? path.resolve(positional[0]) : null;

  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error("Usage:");
    console.error('  node scripts/parse-timetable.mjs <path-to-timetable.xlsx|csv> [--period="Summer 2027"] [--start=YYYY-MM-DD] [--end=YYYY-MM-DD] [--include-resits]');
    console.error('  npm run parse:exams -- path/to/EXJUN27.xlsx --period="Summer 2027"');
    process.exit(1);
  }

  const ext = path.extname(inputPath).toLowerCase();
  let rows = [];
  if (ext === ".xlsx") {
    const buf = fs.readFileSync(inputPath);
    rows = await parseXlsxBuffer(buf);
  } else {
    const text = fs.readFileSync(inputPath, "utf-8");
    rows = parseCsvRows(text);
  }

  // Try to infer period title from spreadsheet title rows (e.g. "SUMMER 2026 EXAMINATION TIMETABLE")
  let detectedPeriod = "";
  for (const r of rows.slice(0, 6)) {
    const joined = r.map((c) => String(c || "").trim()).join(" ");
    const m = joined.match(/\b((?:December|January|March|April|May|Summer(?:\s+Degree\s+Apprenticeship)?|Resits?(?:\s+and\s+Deferrals)?)\s+\d{4})\b/i);
    if (m) {
      detectedPeriod = m[1]
        .toLowerCase()
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
      break;
    }
  }

  const periodLabel = typeof flags.period === "string" ? flags.period : detectedPeriod || "Warwick Exam Period";
  const matchedPeriod = findExamPeriod(flags["period-id"] || periodLabel);
  const periodStart = typeof flags.start === "string" ? flags.start : matchedPeriod?.examStart || "";
  const periodEnd = typeof flags.end === "string" ? flags.end : matchedPeriod?.examEnd || "";
  const includeResits = Boolean(flags["include-resits"]);

  const parsed = parseExamTableRows(rows, { includeResits, periodStart, periodEnd });
  if (!parsed.foundHeader) {
    console.error("Could not locate a 'Module Code' header row in the spreadsheet.");
    process.exit(1);
  }

  const payload = {
    period: periodLabel,
    periodId: typeof flags["period-id"] === "string" ? flags["period-id"] : matchedPeriod?.id || periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    updatedAt: new Date().toISOString().slice(0, 10),
    note: "Official Warwick centrally timetabled exams. Always verify exact hall split and seat number on your personalised timetable.",
    exams: parsed.exams,
  };

  const outputFile = typeof flags.out === "string" ? path.resolve(flags.out) : DEFAULT_OUTPUT_FILE;

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(payload), "utf-8");

  const sizeKB = (fs.statSync(outputFile).size / 1024).toFixed(1);
  const modCount = Object.keys(parsed.exams).length;
  console.log(`Parsed ${periodLabel} timetable -> ${outputFile} (${sizeKB} KB)`);
  console.log(`  ${parsed.totalAdded} exam papers across ${modCount} modules (skipped ${parsed.resitsSkipped} resits, auto-corrected ${parsed.dateFixes} date typos)`);
}

main().catch((err) => {
  console.error("Error parsing exam timetable:", err);
  process.exit(1);
});
