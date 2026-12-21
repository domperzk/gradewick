import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV_FILE = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, "exjun26_final-2 - EXJUN26.csv");
const OUTPUT_FILE = path.join(__dirname, "../data/exams.json");

function parseCSVLine(text) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && text[i + 1] === '"') {
      current += '"';
      i++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
}

try {
  if (!fs.existsSync(CSV_FILE)) {
    console.error(`CSV file not found: ${CSV_FILE}`);
    console.error("Usage: node scripts/parse-timetable.mjs <path-to-exam-timetable.csv>");
    process.exit(1);
  }

  const rawCSV = fs.readFileSync(CSV_FILE, "utf-8");
  const lines = rawCSV.replace(/\r/g, "").split("\n");

  const exams = {};
  let dataStarted = false;
  let resitsSkipped = 0;
  let examsAdded = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = parseCSVLine(line);

    if (cols[0] === "Module Code") {
      dataStarted = true;
      continue;
    }
    if (!dataStarted || cols.length < 9) continue;

    const rawCode = cols[0].trim().toUpperCase();
    const rawTitle = cols[2].trim();
    const rawDate = cols[4].trim();
    const rawTime = cols[5].trim();
    const rawDuration = cols[6].trim();
    const rawVenue = cols[8].trim();

    if (!rawCode) continue;
    if (rawTitle.toLowerCase().includes("resit")) {
      resitsSkipped++;
      continue;
    }

    let formattedDate = "";
    if (rawDate.includes("/")) {
      const parts = rawDate.split("/");
      if (parts.length === 3) {
        formattedDate = `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
      }
    }

    let formattedDuration = rawDuration;
    if (rawDuration.includes(":")) {
      const [hours, mins] = rawDuration.split(":");
      formattedDuration = `${parseInt(hours, 10)}h ${parseInt(mins, 10)}m`;
      if (formattedDuration === "0h 0m") formattedDuration = "";
    }

    const examData = {
      date: formattedDate,
      time: rawTime,
      duration: formattedDuration,
      location: rawVenue,
    };

    exams[rawCode] = examData;
    examsAdded++;

    if (rawCode.includes("-")) {
      const baseCode = rawCode.split("-")[0];
      if (!exams[baseCode]) exams[baseCode] = examData;
    }
  }

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(exams), "utf-8");
  console.log(`Parsed ${examsAdded} exams (skipped ${resitsSkipped} resits) -> ${OUTPUT_FILE}`);
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
