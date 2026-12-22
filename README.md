# Gradewick

A local-first grade tracker, degree calculator, and academic planner for University of Warwick students.

Live site: **[https://gradewick.com](https://gradewick.com)**

## Architecture

- **100% local storage, no backend:** All grades, modules, revision topics, settings, and imported class timetables are stored locally in browser `localStorage` (`gradewick_state_v1`, with automatic migration from legacy keys). No user data or Tabula URLs are sent to any server or proxy.
- **Lazy-loaded Warwick datasets:** Compact JSON catalogues (`data/modules.json` covering 3,399 Warwick modules, `data/courses.json` covering 182 courses, and optional `data/exams.json` for official centrally timetabled exam dates) are loaded on demand, keeping initial page load fast.
- **Zero-dependency ES modules:** Structured into focused modules under `js/` (`state.js`, `calculations.js`, `data.js`, `icons.js`, `settings.js`, `onboarding.js`, `data-privacy.js`, `support-help.js`, `ui/`, and `views/`) with a single clean stylesheet (`styles.css`).

## Features

- **Dashboard & All Years Overview:** Tracks both **Confirmed** (100%-graded modules) and **Provisional** (running) averages, CATS progress bars, Warwick borderline zone indicators, required remaining marks per module, and lightweight SVG module/year bar charts.
- **Warwick Course Setup & Module Catalogue:** Import core modules with preset Warwick year weightings (`0/50/50`, `0/30/70`, `10/30/60`, `0/20/30/50`, `100%`), or search all 3,399 Warwick modules by code, title, or department when adding modules.
- **Modules & Grading Rules:** Supports Pass/Fail components, capped resits (e.g., capped at 40%), custom classification boundaries, weight-sum validation with one-click normalisation, and 5-second undo toasts on deletes/resets.
- **Grade Simulator:** Live sliders, quick-fill presets, and a **Solve for Target** calculator for both individual modules and full academic years.
- **Assessments & Deadlines + Class Timetable:** Filter, search, sort, enter marks inline, export dated assessments to `.ics`, view official 2026/27 Warwick exam period & publication dates with automatic release notices, import exam dates via one-click official auto-fill, `.xlsx`/`.csv`/`.ics` upload, or pasted personalised timetable text (including seat numbers), and view local Tabula `.ics` class timetables in Day, Week, Month, or List views.
- **Revision Checklist:** Topic/sub-topic progress tracking with inline quick-add, reordering, and upcoming assessment countdown pills per module.
- **Portability & Productivity:** CSV export, JSON backup with pre-restore preview, printable PDF transcript view (`@media print`), WCAG-checked light/dark themes and custom accents, and a `Cmd/Ctrl + K` quick jump palette.

## Running Locally

```bash
npm install
npm run dev
```

### Production Build & Tests

```bash
npm test         # Run calculation & localStorage migration unit tests
npm run build    # Bundle & minify hashed assets into dist/
npm run preview  # Preview the production dist/ build locally
```

**Deployment settings (Cloudflare Pages / Netlify / GitHub Actions):**
- **Build command:** `npm run build`
- **Output directory:** `dist`

### Rebuilding Datasets (Yearly Refresh)

```bash
cd scripts
npm install
npm run update:all               # Scrape latest Warwick modules + courses & rebuild data/*.json
# Or target a specific academic year (e.g. 2027/28):
node scrape-modules-only.mjs --year=2027
node scrape-courses.mjs --year=2027
node build-2026-data.mjs --year=2027
```

### Publishing an Official Warwick Exam Timetable

When Warwick releases the full exam timetable spreadsheet (`.xlsx` or `.csv`) for an upcoming exam period:

```bash
npm run parse:exams -- path/to/EXJUN27.xlsx --period="Summer 2027"
```

This generates `data/exams.json` (preserving multi-paper modules, reading time, and UK date formatting while skipping resit rows by default). Commit and push to enable one-click **Auto-fill exam dates** for all students.

---

Built by Kuku Dompreh (`@domperzk`).
