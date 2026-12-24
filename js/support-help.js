import { APP } from './state.js';
import { buildModuleReportUrl, escapeHTML } from './utils.js';
import { icon } from './icons.js';
import { closeOverlay, openOverlay } from './ui/modal.js';
import { showToast } from './ui/toast.js';

const FEEDBACK_TYPE_COPY = {
  bug: {
    label: 'Bug',
    subjectPlaceholder: 'e.g. Wrong mark calculation for CS118',
    descLabel: 'Description',
    descPlaceholder: 'What happened and what did you expect?',
  },
  suggestion: {
    label: 'Suggestion',
    subjectPlaceholder: 'e.g. Add custom tags for modules',
    descLabel: 'Suggestion',
    descPlaceholder: 'What would you like to see added?',
  },
  question: {
    label: 'Question',
    subjectPlaceholder: 'e.g. How are CATS weighted across years?',
    descLabel: 'Question',
    descPlaceholder: 'What do you need help with?',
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
      <div class="support-debug-label">App info attached (no personal details)</div>
      <div class="support-debug-body">
        <div><strong>Browser:</strong> ${escapeHTML(info.userAgent)}</div>
        <div><strong>Settings:</strong> ${escapeHTML(info.settingsJson)}</div>
        <div><strong>Saved:</strong> ${info.years} years · ${info.modules} modules · ${info.events} timetable events</div>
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
  showToast('Opening email…');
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
    a: `<p>Each weighted assessment counts by its percentage weight:</p>
        <div class="help-formula">Module Mark = Σ (Mark × Weight%) ÷ 100</div>
        <p>Pass/Fail items are left out of the average. If you set a resit cap (e.g. 40%), your raw mark is saved but capped in the total. If weights don't add up to 100%, Gradewick warns you so you can fix them.</p>`,
  },
  {
    q: 'How does "Best N of M" work (e.g. best 4 of 5)?',
    a: `<p>Some Warwick modules (especially in Maths, Stats and CS) only count your best <strong>N</strong> out of <strong>M</strong> sheets or quizzes. In <strong>Modules</strong>, click any component's weight or edit icon and tick <strong>Split into sub-assignments</strong>.</p>
        <p>Set how many items there are and how many count (e.g. <strong>Best 4 of 5</strong>). Gradewick averages your top scores and marks the dropped ones automatically.</p>`,
  },
  {
    q: 'What if a module\'s weightings don\'t match my course?',
    a: `<p>Default weightings come from the Warwick module catalogue, and some modules have more than one assessment split. Tap any weight in <strong>Modules</strong> to change it.</p>`,
  },
  {
    q: 'What is the difference between Confirmed and Provisional averages?',
    a: `<p><strong>Confirmed</strong> only counts finished modules (100% of marks entered), weighted by CATS:</p>
        <div class="help-formula">Confirmed Year Mark = Σ (Module Mark × CATS) ÷ Σ (Completed CATS)</div>
        <p><strong>Provisional</strong> also includes part-graded modules (weighted by <code>CATS × Graded Weight%</code>), so you can see where you stand mid-term.</p>`,
  },
  {
    q: 'How is my degree classification worked out?',
    a: `<p>Give each year its degree weight (e.g. Year 1 = 0%, Year 2 = 30%, Year 3 = 70%):</p>
        <div class="help-formula">Degree Mark = Σ (Year Mark × Year Weight%) ÷ Σ (Weight% of graded years)</div>
        <p>Gradewick flags Warwick borderline zones (within 2.0 marks of the next class, e.g. 68.0–69.9% for a First). You can change boundaries in <strong>Settings</strong>.</p>`,
  },
  {
    q: 'How do Warwick exam dates work?',
    a: `<p>When Warwick publishes a central exam timetable, Gradewick fills in dates, start times and rooms for your matching modules automatically.</p>
        <p>Open <strong>Assessments → Add exam dates</strong> to refresh them, upload a spreadsheet or calendar file, or paste rows from your personalised timetable PDF to add your exact room and seat number.</p>`,
  },
  {
    q: 'How do I add my Tabula timetable?',
    a: `<p>Go to <strong>tabula.warwick.ac.uk → My Student Profile → Timetable → Export as iCal</strong>. Open that link while signed in to download your calendar file, then drop it into <strong>Timetable → Upload timetable</strong>.</p>
        <p>The file stays on your device and is never sent anywhere.</p>`,
  },
  {
    q: 'How do I add modules or custom categories?',
    a: `<p>In <strong>Modules</strong>, click <strong>Add module</strong> to search 3,399 Warwick modules by code, title or department with CATS and weightings ready to go.</p>
        <p>When editing a component, pick <strong>Other</strong> to type your own category (like Lab Report, Presentation or Viva).</p>`,
  },
  {
    q: 'Where are my marks saved?',
    a: `<p>Everything (years, marks, timetables, checklists and settings) stays saved on this device in your browser. Nothing is sent to a server.</p>
        <p>We use anonymous site stats (no cookies or personal tracking) just to check site speed and uptime. Use <strong>Data &amp; Privacy</strong> in the sidebar to download a spreadsheet or save a backup file anytime.</p>`,
  },
  {
    q: 'Are there keyboard shortcuts?',
    a: `<p>Press <code>Cmd + K</code> (Mac) or <code>Ctrl + K</code> (Windows/Linux) to jump to any year, tab or module. Press <code>Esc</code> to close any popup.</p>`,
  },
];

export function openHelp() {
  const el = document.getElementById('helpModalBody');
  if (el) {
    el.innerHTML = `
      <p class="modal-hint-text">Click a question to expand it. Spotted a bug? Use <strong>Feedback &amp; Support</strong> in the sidebar.</p>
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
