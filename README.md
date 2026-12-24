# Gradewick

A free grade tracker and degree calculator for University of Warwick students.

Use it at [gradewick.com](https://gradewick.com).

## What it does

Everything stays saved on your own device in your browser. There is no account, no login, and none of your marks or timetables are sent anywhere.

- Load your Warwick course from 182 degrees or search 3,399 Warwick modules with CATS and assessment weightings already filled in.
- Track confirmed and running averages across modules and years, including Warwick borderline zones and what marks you need on remaining work.
- Handle Pass/Fail assessments, capped resits (e.g. 40%), and Best N of M coursework (like best 4 of 5 sheets).
- Test what-if marks with the Grade Simulator sliders to see what you need for a First or 2:1.
- Get central Warwick exam dates, times and rooms filled in automatically when timetables come out, and paste rows from your personalised timetable PDF if you want to add seat numbers.
- Upload your Tabula timetable file to view your lectures in day, week, month or list view.
- Download a spreadsheet of your marks, print a PDF summary, or save a backup file to move between devices.
- Customise which tabs show in the sidebar (including an optional Revision Checklist), switch between light and dark mode, and pick your own accent colour.

## Wrong weighting or CATS?

Module splits come from the Warwick module catalogue, which can vary by course or change between terms. You can edit any weighting directly in the app, or click "Report wrong weighting / CATS" on a module to open an issue here so it can be fixed for everyone.

## Running it yourself

```bash
npm install
npm run dev
```

Other commands:

```bash
npm test         # Run unit tests
npm run build    # Build production files into dist/
npm run preview  # Preview the dist/ build locally
```

### Updating Warwick module and exam data

Yearly catalogue refresh:

```bash
cd scripts
npm install
node scrape-modules-only.mjs --year=2027
node scrape-courses.mjs --year=2027
node build-2026-data.mjs --year=2027
```

Updating the bundled exam timetable when Warwick publishes a new spreadsheet:

```bash
npm run parse:exams -- path/to/EXJUN27.xlsx --period="Summer 2027"
```

Add `--include-resits` for the August resits timetable. Pushing to `main` runs tests and deploys to GitHub Pages via `.github/workflows/deploy.yml`.

Made by Kuku Dompreh (@domperzk).
