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
const BASE_URL = `https://courses.warwick.ac.uk/?type=course&academicYears=${encodeURIComponent(TARGET_YEAR)}&page=`;

const MAX_PAGE = 60;
const DELAY_MS = 500;
const FETCH_TIMEOUT_MS = 15000;
const MAX_RETRIES = 2;
const OUT_DIR = path.join(__dirname, "data");
const FINAL_PATH = path.join(OUT_DIR, `warwick-courses-${TARGET_YEAR}.json`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (str) => (str || "").replace(/\s+/g, " ").trim();

async function fetchWithRetry(url) {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "GradewickScraper/2.1 (+https://gradewick.com)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch {
      if (attempt === MAX_RETRIES) return null;
      await sleep(800 * (attempt + 1));
    }
  }
  return null;
}

function normaliseYearHeading(raw) {
  const s = clean(raw);
  const ym = s.match(/\bYear\s*([1-5])\b/i);
  if (ym) return `Year ${ym[1]}`;
  if (/intermediate/i.test(s)) return "Intermediate Year";
  if (/final\s*year/i.test(s)) return "Final Year";
  return null;
}

async function getCourseLinks(page) {
  const html = await fetchWithRetry(BASE_URL + page);
  if (!html) return [];

  const $ = cheerio.load(html);
  const links = [];

  $("tbody.search-result-table-body tr").each((_, row) => {
    const $row = $(row);
    const anchor = $row.find('a[href*="/courses/"]').first();
    if (!anchor.length) return;

    const href = anchor.attr("href") || "";
    const url = href.startsWith("http") ? href : `https://courses.warwick.ac.uk${href}`;
    const cells = $row.find("td").map((__, td) => clean($(td).text())).get();
    const course = clean(anchor.text()) || cells[1] || cells[0] || "";
    const department = cells[2] || cells[3] || "";
    const qualification = cells.find((c) => /\b(BSc|BA|BEng|MEng|MMath|MPhys|MChem|MSci|LLB|MSc|MA|MBA|PhD|Integrated)\b/i.test(c)) || "";

    if (course && url) {
      links.push({ course, department, qualification, url });
    }
  });

  return links;
}

async function scrapeCoursePage(courseStub) {
  const html = await fetchWithRetry(courseStub.url);
  if (!html) return null;

  const $ = cheerio.load(html);
  const title = clean($("h1").first().text()) || courseStub.course;
  if (/^sign\s+in\b/i.test(title) || /websignon/i.test(html)) return null;
  const pageText = $("body").text() || "";

  const ucasMatch = pageText.match(/\bUCAS(?:\s+code)?[:\s]+([A-Z0-9]{4})\b/i);
  const durMatch = pageText.match(/\b(\d\s+years?(?:\s+full[- ]time)?)\b/i);
  const deptFromPage = clean($('[class*="department"], .course-department').first().text());

  const years = {};
  const headings = $("h2, h3, h4, .year-heading, [data-year]");

  headings.each((_, heading) => {
    const yrKey = normaliseYearHeading($(heading).text());
    if (!yrKey) return;

    // Collect core module links inside the section following this year heading
    const section = $(heading).closest("section, .card, .tab-pane, .accordion-item").length
      ? $(heading).closest("section, .card, .tab-pane, .accordion-item")
      : $(heading).nextUntil("h2, h3");

    const core = [];
    const seen = new Set();

    section.find('a[href*="/modules/"]').each((__, link) => {
      const $link = $(link);
      const containerText = clean($link.closest("tr, li, .module-row, .module-item").text()).toLowerCase();
      // Skip optional module lists when clearly labelled optional
      if (containerText.includes("optional") && !containerText.includes("core")) return;

      const linkText = clean($link.text());
      const href = $link.attr("href") || "";
      const codeMatch =
        href.match(/\/modules\/\d{4}\/([A-Z0-9-]+)/i) ||
        linkText.match(/\b([A-Z]{2,4}[A-Z0-9]{2,5}(?:-\d+(?:\.\d+)?)?)\b/i);
      if (!codeMatch) return;

      const code = codeMatch[1].toUpperCase();
      if (seen.has(code)) return;
      seen.add(code);

      const creditsMatch = code.match(/-(\d+(?:\.\d+)?)$/);
      const name = clean(linkText.replace(new RegExp(`^${code}\\s*[-–:]?\\s*`, "i"), "")) || code;

      core.push({
        code,
        name,
        credits: creditsMatch ? parseFloat(creditsMatch[1]) : 15,
      });
    });

    if (core.length) {
      years[yrKey] = { core };
    }
  });

  return {
    course: title,
    department: courseStub.department || deptFromPage || "University of Warwick",
    qualification: courseStub.qualification || "",
    duration: durMatch ? clean(durMatch[1]) : "",
    ucas: ucasMatch ? ucasMatch[1].toUpperCase() : "",
    url: courseStub.url,
    academicYear: TARGET_YEAR,
    years,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  (async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    console.log(`Phase 1: Gathering Warwick course URLs (academic year ${TARGET_YEAR})...`);
    const allLinks = [];
    for (let page = 0; page <= MAX_PAGE; page++) {
      const links = await getCourseLinks(page);
      if (links.length === 0) break;
      allLinks.push(...links);
      process.stdout.write(`\rFound ${allLinks.length} courses (page ${page + 1})...`);
      await sleep(350);
    }

    const uniqueLinks = Array.from(new Map(allLinks.map((c) => [c.url, c])).values());
    console.log(`\nStarting deep scrape on ${uniqueLinks.length} courses for ${TARGET_YEAR}...`);

    const courses = [];
    let failed = 0;
    for (let i = 0; i < uniqueLinks.length; i++) {
      const res = await scrapeCoursePage(uniqueLinks[i]);
      if (res) courses.push(res);
      else failed++;
      const pct = (((i + 1) / uniqueLinks.length) * 100).toFixed(1);
      console.log(`[${i + 1}/${uniqueLinks.length}] (${pct}%) ${uniqueLinks[i].course}`);
      await sleep(DELAY_MS);
    }

    fs.writeFileSync(FINAL_PATH, JSON.stringify(courses, null, 2));
    console.log(`\nSaved ${courses.length} courses (${failed} failed) to ${FINAL_PATH}`);
  })();
}
