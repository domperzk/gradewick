import { APP } from './state.js';
import { buildModuleReportUrl, escapeHTML } from './utils.js';
import { icon } from './icons.js';
import { closeOverlay, openOverlay } from './ui/modal.js';
import { showToast } from './ui/toast.js';

const FEEDBACK_TYPE_COPY = {
  bug: {
    label: 'Bug',
    subjectPlaceholder: 'e.g. Grade calculation mismatch for module CS118',
    descLabel: 'Description',
    descPlaceholder: 'Describe what happened, what you expected, and the steps to reproduce…',
  },
  suggestion: {
    label: 'Suggestion',
    subjectPlaceholder: 'e.g. Add support for custom module tags',
    descLabel: 'Suggestion',
    descPlaceholder: 'Describe the workflow or feature you would find useful…',
  },
  question: {
    label: 'Question',
    subjectPlaceholder: 'e.g. How are CATS weighted across years?',
    descLabel: 'Question',
    descPlaceholder: 'Include enough context so your question can be answered directly…',
  },
};

function buildSanitisedDebugBlock() {
  const sanitised = JSON.parse(JSON.stringify(APP.settings || {}));
  delete sanitised.name;
  delete sanitised.uni;
  delete sanitised.dept;
  delete sanitised.code;
  delete sanitised.courseTitle;

  const moduleCount = APP.years.reduce((s, y) => s + (y.modules?.length || 0), 0);
  const eventCount = Object.values(APP.timetables || {}).reduce((s, list) => s + (list?.length || 0), 0);

  return {
    userAgent: navigator.userAgent,
    settingsJson: JSON.stringify(sanitised),
    years: APP.years.length,
    modules: moduleCount,
    events: eventCount,
    text: [
      '--- Debug Info (sanitised) ---',
      `Browser: ${navigator.userAgent}`,
      `Settings: ${JSON.stringify(sanitised)}`,
      `Years: ${APP.years.length} | Modules: ${moduleCount} | Timetable events: ${eventCount}`,
      '---',
    ].join('\n'),
  };
}

function selectFeedbackType(type) {
  const hiddenInp = document.getElementById('support-type');
  if (hiddenInp) hiddenInp.value = type;

  document.querySelectorAll('#fbTypeSelector .fb-type-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.type === type);
  });

  const copy = FEEDBACK_TYPE_COPY[type] || FEEDBACK_TYPE_COPY.bug;
  const subjectInp = document.getElementById('support-subject');
  const descInp = document.getElementById('support-desc');
  const descLabel = document.querySelector('label[for="support-desc"]');
  if (subjectInp) subjectInp.placeholder = copy.subjectPlaceholder;
  if (descInp) descInp.placeholder = copy.descPlaceholder;
  if (descLabel) descLabel.textContent = copy.descLabel;
}

export function openSupport() {
  selectFeedbackType('bug');
  const reportLink = document.getElementById('supportReportModuleLink');
  if (reportLink) reportLink.href = buildModuleReportUrl();
  const debugEl = document.getElementById('supportDebugInfo');
  if (debugEl) {
    const info = buildSanitisedDebugBlock();
    debugEl.innerHTML = `
      <div class="support-debug-label">Debug metadata (no personal profile fields included)</div>
      <div class="support-debug-body">
        <div><strong>Browser:</strong> ${escapeHTML(info.userAgent)}</div>
        <div><strong>Settings:</strong> ${escapeHTML(info.settingsJson)}</div>
        <div><strong>Workspace:</strong> ${info.years} years · ${info.modules} modules · ${info.events} timetable events</div>
      </div>
    `;
  }
  openOverlay('supportOverlay');
}

function getFeedbackPayload() {
  const type = document.getElementById('support-type')?.value || 'bug';
  const copy = FEEDBACK_TYPE_COPY[type] || FEEDBACK_TYPE_COPY.bug;
  const subject = document.getElementById('support-subject')?.value.trim() || `Gradewick ${copy.label}`;
  const desc = document.getElementById('support-desc')?.value.trim() || '';
  return { typeLabel: copy.label, subject, desc, debug: buildSanitisedDebugBlock().text };
}

function sendFeedbackEmail() {
  const { typeLabel, subject, desc, debug } = getFeedbackPayload();
  if (!desc) {
    showToast('Please enter a description first.');
    return;
  }
  const body = encodeURIComponent(`${desc}\n\n${debug}`);
  const encodedSubject = encodeURIComponent(`[Gradewick ${typeLabel}] ${subject}`);
  window.location.href = `mailto:kuku.dompreh@warwick.ac.uk?subject=${encodedSubject}&body=${body}`;
  closeOverlay('supportOverlay');
  showToast('Opening email client…');
}

async function copyFeedbackToClipboard() {
  const { typeLabel, subject, desc, debug } = getFeedbackPayload();
  const fullText = [
    `To: kuku.dompreh@warwick.ac.uk`,
    `Subject: [Gradewick ${typeLabel}] ${subject}`,
    '',
    desc || '(No description entered yet)',
    '',
    debug,
  ].join('\n');

  try {
    await navigator.clipboard.writeText(fullText);
    showToast('Report copied to clipboard.');
  } catch {
    showToast('Could not access clipboard. Select and copy manually.');
  }
}

// ── Help & FAQ ──────────────────────────────────────────────────────────────
const FAQS = [
  {
    q: 'How does Gradewick calculate module marks?',
    a: `<p>Each weighted assessment component contributes according to its percentage weight:</p>
        <div class="help-formula">Module Mark = Σ (Effective Mark × Component Weight%) ÷ 100</div>
        <p>Pass/Fail components are excluded from numeric averages. If a resit cap is enabled on a component (for example, capped at 40%), Gradewick stores your raw score while capping its numeric contribution. If a module's component weights do not total 100%, Gradewick flags the discrepancy instead of showing a misleading total.</p>`,
  },
  {
    q: 'How do "Best N of M" assignments work (e.g. best 4 of 5)?',
    a: `<p>Many Warwick departments (especially Maths, Stats, and Computer Science) count only your best <strong>N</strong> out of <strong>M</strong> coursework sheets or quizzes. In <strong>Modules</strong>, click any component's weight or edit icon and enable <strong>Split into sub-assignments</strong>.</p>
        <p>Set how many assignments to create and enter how many best scores count (for example, <strong>Best 4 of 5</strong>). Gradewick automatically averages the highest scores, marks lower dropped scores clearly, and updates your running average as you enter results throughout term.</p>`,
  },
  {
    q: 'What if a module\'s default weightings don\'t match my stream?',
    a: `<p>Default assessment weightings come from the Warwick module catalogue, and some modules have multiple assessment streams. In <strong>Modules</strong>, tap any percentage weight (or the edit icon on any component) to adjust weightings to match your exact course handbook.</p>`,
  },
  {
    q: 'What is the difference between Confirmed and Provisional year averages?',
    a: `<p>Your <strong>Confirmed average</strong> includes only modules where 100% of weighted components have marks entered, weighted by CATS:</p>
        <div class="help-formula">Confirmed Year Mark = Σ (Module Mark × CATS) ÷ Σ (Completed CATS)</div>
        <p>Your <strong>Provisional average</strong> also includes partially graded modules, weighted proportionally by how much of each module is graded so far (<code>CATS × Graded Weight%</code>), so you can track progress mid-term without waiting for summer exams.</p>`,
  },
  {
    q: 'How is my projected degree classification calculated?',
    a: `<p>Each academic year can have a <strong>degree weighting</strong> (for example, Year 1 = 0%, Year 2 = 30%, Year 3 = 70%). Your projected average uses the ratio of graded weighted years:</p>
        <div class="help-formula">Projected Degree Mark = Σ (Year Mark × Year Weight%) ÷ Σ (Weight% of graded years)</div>
        <p>Gradewick also highlights Warwick borderline zones (within 2.0 marks of the next classification boundary, such as 68.0–69.9% for a First). You can customise classification thresholds in <strong>Settings</strong>.</p>`,
  },
  {
    q: 'How do I import Warwick exam dates and personalised timetables?',
    a: `<p>Open <strong>Assessments → Import exam dates</strong> to auto-fill exam dates, times, durations, reading times, venues, and seat numbers. You can:</p>
        <p>1) Use one-click <strong>Official Warwick Timetable</strong> auto-fill once a period's full timetable is bundled, 2) upload an official or personalised <code>.xlsx</code>, <code>.csv</code>, or <code>.ics</code> file directly in your browser, or 3) paste rows copied from your personalised Warwick exam timetable. Click <strong>2026/27 Exam dates</strong> in Assessments anytime to view official publication dates.</p>`,
  },
  {
    q: 'How do I import my Warwick Class Timetable from Tabula?',
    a: `<p>Go to <strong>tabula.warwick.ac.uk → My Student Profile → Timetable → Export as iCal</strong>. Open that link while signed in to download your <code>.ics</code> file, then drop it into <strong>Timetables → Import .ics timetable</strong>.</p>
        <p>Everything is parsed directly in your browser. Gradewick never sends your Tabula URL or calendar file through any third-party proxy.</p>`,
  },
  {
    q: 'How do I add modules and custom assessment categories?',
    a: `<p>In any year's <strong>Modules</strong> tab, click <strong>Add module</strong> to search across 3,399 Warwick modules by code, title, or department with CATS and assessment breakdowns pre-filled.</p>
        <p>When adding or editing an assessment component, choose <strong>Other</strong> in the category picker to define any custom category (such as Lab Report, Presentation, or Viva).</p>`,
  },
  {
    q: 'Where is my data stored? How do backups and analytics work?',
    a: `<p>All personal data — including academic years, grades, checklists, settings, and class timetables — is stored locally in your browser's <code>localStorage</code> and never leaves your device.</p>
        <p>Gradewick uses cookieless, privacy-first Cloudflare Web Analytics solely to measure aggregate page load speed and uptime (no cookies, no user IDs, no grade data). Use <strong>Data &amp; Privacy</strong> in the sidebar to download a CSV spreadsheet or full JSON backup anytime.</p>`,
  },
  {
    q: 'Are there keyboard shortcuts?',
    a: `<p>Press <code>Cmd + K</code> (macOS) or <code>Ctrl + K</code> (Windows/Linux) anywhere to open the Quick Jump palette and switch years, open views, jump directly to a module, or run actions. Press <code>Esc</code> to close any modal.</p>`,
  },
];

export function openHelp() {
  const el = document.getElementById('helpModalBody');
  if (el) {
    el.innerHTML = `
      <p class="modal-hint-text">Select a question to expand the answer. If you spot a calculation issue or need help, use <strong>Feedback &amp; Support</strong> in the sidebar.</p>
      <div class="help-accordion" id="helpAccordion">
        ${FAQS.map((faq, i) => `
          <div class="help-item" data-help-idx="${i}">
            <button type="button" class="help-q" aria-expanded="false" aria-controls="help-a-${i}">
              <span>${escapeHTML(faq.q)}</span>
              ${icon('chevronDown', 15, 'help-chevron')}
            </button>
            <div class="help-a" id="help-a-${i}" hidden>${faq.a}</div>
          </div>
        `).join('')}
      </div>
    `;
  }
  openOverlay('helpOverlay');
}

export function initSupportAndHelp() {
  document.getElementById('fbTypeSelector')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.fb-type-btn');
    if (btn) selectFeedbackType(btn.dataset.type);
  });

  document.getElementById('sendFeedbackBtn')?.addEventListener('click', sendFeedbackEmail);
  document.getElementById('copyFeedbackBtn')?.addEventListener('click', copyFeedbackToClipboard);

  document.getElementById('helpModalBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.help-q');
    if (!btn) return;
    const item = btn.closest('.help-item');
    const body = item?.querySelector('.help-a');
    if (!item || !body) return;
    const willOpen = body.hidden;
    body.hidden = !willOpen;
    item.classList.toggle('open', willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });
}
