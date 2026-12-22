# Gradewick

A local-first grade tracker, degree calculator, and academic planner for University of Warwick students.

Live site: **[https://gradewick.com](https://gradewick.com)**

## Architecture

- **100% local storage, no backend:** All grades, modules, revision topics, settings, and imported class timetables are stored locally in browser `localStorage` (`gradewick_state_v1`, with automatic migration from legacy keys). No user data or Tabula URLs are sent to any server or proxy.
- **Lazy-loaded Warwick datasets:** Compact JSON catalogues (`data/modules.json` covering 3,399 Warwick modules and `data/courses.json` covering 182 courses) are loaded on demand when running Course Setup or searching the module catalogue, keeping initial page load fast.
- **Zero-dependency ES modules:** Structured into focused modules under `js/` (`state.js`, `calculations.js`, `data.js`, `icons.js`, `settings.js`, `onboarding.js`, `data-privacy.js`, `support-help.js`, `ui/`, and `views/`) with a single clean stylesheet (`styles.css`).

## Features

- **Dashboard & All Years Overview:** Tracks both **Confirmed** (100%-graded modules) and **Provisional** (running) averages, CATS progress bars, Warwick borderline zone indicators, required remaining marks per module, and lightweight SVG module/year bar charts.
- **Warwick Course Setup & Module Catalogue:** Import core modules with preset Warwick year weightings (`0/50/50`, `0/30/70`, `10/30/60`, `0/20/30/50`, `100%`), or search all 3,399 Warwick modules by code, title, or department when adding modules.
- **Modules & Grading Rules:** Supports Pass/Fail components, capped resits (e.g., capped at 40%), custom classification boundaries, weight-sum validation with one-click normalisation, and 5-second undo toasts on deletes/resets.
- **Grade Simulator:** Live sliders, quick-fill presets, and a **Solve for Target** calculator for both individual modules and full academic years.
- **Assessments & Deadlines + Class Timetable:** Filter, search, sort, enter marks inline, export dated assessments to `.ics`, import exam dates (`.csv`/`.ics`), and view local Tabula `.ics` class timetables in Day, Week, Month, or List views with side-by-side overlap layout and direct module links.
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

### Rebuilding Datasets

```bash
cd scripts
npm install
npm run build:data
```

---

Built by Kuku Dompreh (`@domperzk`).
