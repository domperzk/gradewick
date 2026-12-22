import fetch from "node-fetch";
import * as cheerio from "cheerio";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveTargetYear() {
  const arg = process.argv.find((a) => a.startsWith("--year="));
  if (arg) return arg.split("=")[1].trim();
  if (process.env.YEAR) return String(process.env.YEAR).trim();
  const now = new Date();
  return String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1);
}

const TARGET_YEAR = resolveTargetYear();

const DEPARTMENTS_QS = [
  "RS", "CX", "DI", "EN", "GD", "HI", "IP", "LP", "HA", "TH", "CW", "FI", "LN",
  "CH", "CS", "LF", "PX", "PS", "ES", "ST", "WM", "MA", "MS", "ET", "IM", "CE",
  "EP", "EC", "EQ", "PH", "PO", "LA", "SO", "IB", "IL", "FP", "DC",
]
  .map((d) => `departments=${d}`)
  .join("&");

const BASE_URL = `https://courses.warwick.ac.uk/?keywords=&${DEPARTMENTS_QS}&academicYears=${encodeURIComponent(TARGET_YEAR)}&page=`;

const MAX_PAGE = 150;
const DELAY_MS = 500;
const FETCH_TIMEOUT_MS = 15000;
const MAX_RETRIES = 2;
const OUT_DIR = path.join(__dirname, "data");
const FINAL_PATH = path.join(OUT_DIR, "warwick-deep-modules.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (str) => (str || "").replace(/\s+/g, " ").trim();

export function parseCreditsFromCode(code) {
  const m = String(code || "").trim().match(/-(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? val : null;
}

async function fetchWithRetry(url) {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "GradewickScraper/2.1 (+https://gradewick.com)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (attempt === MAX_RETRIES) return null;
      await sleep(800 * (attempt + 1));
    }
  }
  return null;
}

async function getModuleLinks(page) {
  const html = await fetchWithRetry(BASE_URL + page);
  if (!html) return [];

  const $ = cheerio.load(html);
  const links = [];

  $("tbody.search-result-table-body tr.module").each((_, row) => {
    const cells = $(row).find("td");
    const codeRaw = clean($(cells[0]).text());
    const codeMatch = codeRaw.match(/^([A-Z0-9-]+)\s*\(/i);
    const code = (codeMatch ? codeMatch[1] : codeRaw).toUpperCase();
    const relHref = $(cells[0]).find("a").attr("href") || "";
    const fullUrl = relHref ? `https://courses.warwick.ac.uk${relHref}` : "";
    const name = clean($(cells[1]).text());
    const department = clean($(cells[3]).text());
    const shallowAssessment = clean($(cells[4]).text());

    if (code && fullUrl) {
      links.push({ code, name, department, url: fullUrl, shallowAssessment });
    }
  });

  return links;
}

async function scrapeDeepModulePage(moduleObj) {
  const html = await fetchWithRetry(moduleObj.url);
  if (!html) return null;

  const $ = cheerio.load(html);
  const bodyText = $("body").text() || "";

  // Prefer the authoritative CATS suffix on Warwick module codes (e.g. CE1D7-30 -> 30),
  // falling back to page text and finally 15.
  const suffixCats = parseCreditsFromCode(moduleObj.code);
  const catsMatch = bodyText.match(/\b(\d{1,3}(?:\.\d+)?)\s*CATS\b/i) || bodyText.match(/Credits?:\s*(\d{1,3}(?:\.\d+)?)/i);
  const pageCats = catsMatch ? parseFloat(catsMatch[1]) : null;
  const cats = suffixCats !== null ? suffixCats : (pageCats !== null ? pageCats : 15);

  const components = [];

  // Only inspect the primary assessment table (first table matching module-assessment-)
  // so multi-stream / reassessment tables do not inflate totals to 200%.
  let targetTables = $('table[id^="module-assessment-"]').first();

  if (targetTables.length === 0) {
    targetTables = $("table").filter((_, el) => {
      const text = $(el).text().toLowerCase();
      return text.includes("weighting") && text.includes("%") &&
             !text.includes("private study") &&
             !text.includes("subject split") &&
             !text.includes("proportion");
    }).first();
  }

  targetTables.each((_, table) => {
    $(table).find("tr").each((__, row) => {
      const cells = [];
      $(row).find("td, th").each((___, cell) => cells.push(clean($(cell).text())));
      if (cells.length < 2) return;

      const rowText = cells.join(" ").toLowerCase();
      if (rowText.includes("weighting") && rowText.includes("study time")) return;
      if (rowText.includes("answerbook")) return;

      const weightIdx = cells.findIndex((c) => /\d+(?:\.\d+)?\s*%/.test(c));
      if (weightIdx === -1) return;

      let name = cells[0];
      if (/^\d+(?:\.\d+)?\s*%$/.test(name)) name = cells[1];

      const weightMatch = cells[weightIdx].match(/(\d+(?:\.\d+)?)\s*%/);
      if (name && weightMatch && !name.toLowerCase().includes("total")) {
        const cleanName = name.replace(/^(re)?assessment component$/i, "").trim();
        if (cleanName) {
          components.push({
            name: cleanName,
            weighting: parseFloat(weightMatch[1]),
          });
        }
      }
    });
  });

  return {
    course: moduleObj.name,
    url: moduleObj.url,
    department: moduleObj.department,
    code: moduleObj.code,
    credits: cats,
    academicYear: TARGET_YEAR,
    assessment: {
      ok: components.length > 0,
      assessmentSplit: moduleObj.shallowAssessment,
      components,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  (async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    console.log(`Phase 1: Gathering module URLs (academic year ${TARGET_YEAR})...`);
    const allLinks = [];
    for (let page = 0; page <= MAX_PAGE; page++) {
      const links = await getModuleLinks(page);
      if (links.length === 0) break;
      allLinks.push(...links);
      process.stdout.write(`\rFound ${allLinks.length} modules (page ${page + 1})...`);
      await sleep(350);
    }

    const uniqueLinks = Array.from(new Map(allLinks.map((item) => [item.code, item])).values());
    console.log(`\nStarting deep scrape on ${uniqueLinks.length} modules for ${TARGET_YEAR}...`);

    const deepModules = [];
    let failedCount = 0;
    for (let i = 0; i < uniqueLinks.length; i++) {
      const linkObj = uniqueLinks[i];
      const deepData = await scrapeDeepModulePage(linkObj);
      if (deepData) {
        deepModules.push(deepData);
      } else {
        failedCount++;
      }

      const pct = (((i + 1) / uniqueLinks.length) * 100).toFixed(1);
      const compStr = deepData && deepData.assessment.ok
        ? deepData.assessment.components.map((c) => `${c.name}: ${c.weighting}%`).join(", ")
        : "0 components";
      console.log(`[${i + 1}/${uniqueLinks.length}] (${pct}%) ${linkObj.code} -> ${compStr}`);
      await sleep(DELAY_MS);
    }

    fs.writeFileSync(FINAL_PATH, JSON.stringify(deepModules, null, 2));
    console.log(`\nSaved ${deepModules.length} modules (${failedCount} failed) to ${FINAL_PATH}`);
  })();
}
