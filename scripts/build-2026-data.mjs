import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const OUT_DIR = path.join(__dirname, "../data");

const DEEP_MODULES_FILE = path.join(DATA_DIR, "warwick-deep-modules.json");
const OUT_MODULES_JSON = path.join(OUT_DIR, "modules.json");
const OUT_COURSES_JSON = path.join(OUT_DIR, "courses.json");

function resolveCoursesRawFile() {
  const yearArg = process.argv.find((a) => a.startsWith("--year="))?.split("=")[1]?.trim() || process.env.YEAR;
  if (yearArg) {
    const candidate = path.join(DATA_DIR, `warwick-courses-${yearArg}.json`);
    if (fs.existsSync(candidate)) return candidate;
  }
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => /^warwick-courses-\d{4}\.json$/.test(f))
    .sort()
    .reverse();
  if (files.length) return path.join(DATA_DIR, files[0]);
  return path.join(DATA_DIR, "warwick-courses-2026.json");
}

const COURSES_RAW_FILE = resolveCoursesRawFile();

const EXACT_FAKE_COMPONENTS = new Set([
  "school of engineering", "wmg", "computer science", "statistics",
  "physics", "chemistry", "economics", "philosophy",
  "politics & international studies", "school of law",
  "warwick business school", "life sciences", "warwick medical school",
  "wms, biomedical sciences", "english and comparative literary studies",
  "school of modern languages and cultures", "sociology",
  "history", "applied linguistics", "psychology",
  "institute for advanced teaching and learning",
  "mathematics", "warwick mathematics institute",
]);

// Verified student-reported overrides for modules with multiple assessment streams
const COMPONENT_OVERRIDES = {
  "MA124-10": [
    { name: "Quizzes", weight: 10 },
    { name: "Individual Assignment", weight: 40 },
    { name: "Group Project", weight: 50 },
  ],
};

function parseCreditsFromCode(code) {
  const m = String(code || "").trim().match(/-(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? val : null;
}

function resolveCredits(code, rawCredits) {
  const fromCode = parseCreditsFromCode(code);
  if (fromCode !== null) return fromCode;
  const parsed = Number(rawCredits);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 15;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Clean scraped assessment components:
 * 1. Remove resit/reassessment entries and accidentally scraped department names.
 * 2. If total > 100%, extract the first prefix whose weights sum to 100% (primary assessment pattern),
 *    or drop trailing 100% reassessment entries.
 * 3. Only accept component sets whose total weight sums to 100% (excluding 0% pass/fail rows).
 *    Otherwise return [] so users never import mathematically invalid component sets.
 */
function cleanComponents(rawComponents) {
  if (!Array.isArray(rawComponents) || rawComponents.length === 0) return [];

  let filtered = rawComponents
    .map((c) => ({
      name: String(c.name || "").trim(),
      weight: Number(c.weighting ?? c.weight ?? 0),
    }))
    .filter((c) => {
      if (!c.name || !Number.isFinite(c.weight) || c.weight < 0) return false;
      const lower = c.name.toLowerCase();
      if (lower.includes("resit") || lower.includes("reassessment")) return false;
      if (EXACT_FAKE_COMPONENTS.has(lower)) return false;
      return true;
    });

  if (filtered.length === 0) return [];

  let sum = round1(filtered.reduce((acc, c) => acc + c.weight, 0));
  if (sum === 100) return filtered;

  // If sum > 100%, look for a clean prefix summing to 100% (handles multi-stream 200% tables)
  if (sum > 100) {
    let prefixSum = 0;
    const prefix = [];
    for (const comp of filtered) {
      prefix.push(comp);
      prefixSum = round1(prefixSum + comp.weight);
      if (prefixSum === 100) {
        return prefix;
      }
      if (prefixSum > 100) break;
    }

    // Fallback: drop stray 100% component alongside others
    const without100 = filtered.filter((c) => c.weight !== 100);
    if (without100.length > 0 && round1(without100.reduce((s, c) => s + c.weight, 0)) === 100) {
      return without100;
    }
  }

  // Still does not sum to 100% — omit broken components so users can enter accurate ones manually
  return [];
}

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const rawModules = JSON.parse(fs.readFileSync(DEEP_MODULES_FILE, "utf-8"));
  const moduleByCode = new Map();
  const moduleByBase = new Map();
  const compactModules = [];

  let fixedCreditsCount = 0;
  let clearedBrokenWeights = 0;

  for (const mod of rawModules) {
    if (!mod.code) continue;
    const code = String(mod.code).trim().toUpperCase();
    const baseCode = code.split("-")[0];

    const resolvedCats = resolveCredits(code, mod.credits);
    if (resolvedCats !== Number(mod.credits)) fixedCreditsCount++;

    const rawComps = mod.assessment?.components || [];
    const cleanedComps = COMPONENT_OVERRIDES[code]
      ? COMPONENT_OVERRIDES[code].map((c) => ({ ...c }))
      : cleanComponents(rawComps);
    if (rawComps.length > 0 && cleanedComps.length === 0) clearedBrokenWeights++;

    const compact = {
      code,
      name: String(mod.course || mod.name || code).trim(),
      dept: String(mod.department || "").trim(),
      cats: resolvedCats,
      url: String(mod.url || "").trim(),
      split: String(mod.assessment?.assessmentSplit || "").trim(),
      components: cleanedComps,
    };

    if (!moduleByCode.has(code)) {
      moduleByCode.set(code, compact);
      if (!moduleByBase.has(baseCode)) moduleByBase.set(baseCode, compact);
      compactModules.push(compact);
    }
  }

  const rawCourses = JSON.parse(fs.readFileSync(COURSES_RAW_FILE, "utf-8"));
  let courseCreditFixes = 0;
  let courseModulesUpdated = 0;

  const compactCourses = rawCourses
    .filter((course) => {
      const title = String(course?.course || "").trim();
      return title && !/^sign\s+in\b/i.test(title);
    })
    .map((course) => {
    const years = {};
    for (const [yrKey, yrVal] of Object.entries(course.years || {})) {
      const coreList = yrVal?.core || [];
      if (!coreList.length) continue;

      years[yrKey] = coreList.map((coreMod) => {
        const rawCode = String(coreMod.code || "").trim().toUpperCase();
        const baseCode = rawCode.split("-")[0];
        const fresh = moduleByCode.get(rawCode) || moduleByBase.get(baseCode);

        const code = fresh ? fresh.code : rawCode;
        const cats = resolveCredits(code, coreMod.credits);
        if (cats !== Number(coreMod.credits)) courseCreditFixes++;

        const components = fresh
          ? fresh.components
          : cleanComponents(coreMod.assessment?.components || []);

        if (fresh) courseModulesUpdated++;

        return {
          code,
          name: String(coreMod.name || fresh?.name || code).trim(),
          cats,
          url: fresh?.url || String(coreMod.assessment?.url || "").trim(),
          split: fresh?.split || String(coreMod.assessment?.assessmentSplit || "").trim(),
          components,
        };
      });
    }

    return {
      course: String(course.course || "").trim(),
      department: String(course.department || "").trim(),
      qualification: String(course.qualification || "").trim(),
      duration: String(course.duration || "").trim(),
      ucas: String(course.ucas || "").trim(),
      url: String(course.url || "").trim(),
      years,
    };
  });

  // Write minified JSON (fetched lazily on demand by the browser)
  fs.writeFileSync(OUT_MODULES_JSON, JSON.stringify(compactModules), "utf-8");
  fs.writeFileSync(OUT_COURSES_JSON, JSON.stringify(compactCourses), "utf-8");

  const modSizeKB = (fs.statSync(OUT_MODULES_JSON).size / 1024).toFixed(1);
  const crsSizeKB = (fs.statSync(OUT_COURSES_JSON).size / 1024).toFixed(1);

  console.log(`Built compact datasets:`);
  console.log(`  data/modules.json: ${compactModules.length} modules (${modSizeKB} KB), fixed ${fixedCreditsCount} CATS values, cleared ${clearedBrokenWeights} incomplete weight sets`);
  console.log(`  data/courses.json: ${compactCourses.length} courses (${crsSizeKB} KB), updated ${courseModulesUpdated} core modules, fixed ${courseCreditFixes} CATS values`);
} catch (err) {
  console.error("Compilation error:", err);
  process.exit(1);
}
