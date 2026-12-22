import { getYear, persist } from '../state.js';
import { getComponentScore } from '../calculations.js';
import { daysUntilDate, escapeHTML, makeId, parseDate } from '../utils.js';
import { icon } from '../icons.js';
import { closeOverlay, confirmDialog, openOverlay } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

const CL_STATUS_WEIGHT = { 'not-started': 0, reviewing: 0.5, mastered: 1 };
const CL_STATUS_LABEL = { 'not-started': 'Not started', reviewing: 'Reviewing', mastered: 'Mastered' };

let _teYid = null;
let _teModId = null;
let _teTopics = [];
let _onMutate = null;

function computeTopicProgress(topic) {
  if (topic.subtopics && topic.subtopics.length) {
    const sum = topic.subtopics.reduce((s, st) => s + (CL_STATUS_WEIGHT[st.status] ?? 0), 0);
    const pct = sum / topic.subtopics.length;
    const status = pct >= 1 ? 'mastered' : pct <= 0 ? 'not-started' : 'reviewing';
    return { pct, status };
  }
  const status = topic.status || 'not-started';
  return { pct: CL_STATUS_WEIGHT[status] ?? 0, status };
}

function statusBadge(status) {
  const cls = status === 'mastered' ? 'cl-badge-mastered' : status === 'reviewing' ? 'cl-badge-reviewing' : 'cl-badge-notstarted';
  return `<span class="cl-status-badge ${cls}">${CL_STATUS_LABEL[status] || CL_STATUS_LABEL['not-started']}</span>`;
}

function statusSelect(yid, mid, topicId, subtopicId, currentStatus) {
  return `<select class="cl-status-select" aria-label="Revision status"
                  data-action="cl-set-status" data-yid="${escapeHTML(yid)}" data-mid="${escapeHTML(mid)}"
                  data-tid="${escapeHTML(topicId)}" data-sid="${escapeHTML(subtopicId || '')}">
    <option value="not-started" ${currentStatus === 'not-started' ? 'selected' : ''}>Not started</option>
    <option value="reviewing" ${currentStatus === 'reviewing' ? 'selected' : ''}>Reviewing</option>
    <option value="mastered" ${currentStatus === 'mastered' ? 'selected' : ''}>Mastered</option>
  </select>`;
}

function getNextAssessmentForModule(yr, mod) {
  const upcoming = (mod.components || [])
    .filter((c) => !getComponentScore(c, yr.marks).isComplete)
    .map((c) => {
      const d = parseDate(c.date);
      const du = d ? daysUntilDate(d) : null;
      return { comp: c, date: d, daysUntil: du };
    })
    .filter((x) => x.daysUntil !== null && x.daysUntil >= 0)
    .sort((a, b) => a.daysUntil - b.daysUntil);

  return upcoming[0] || null;
}

export function buildChecklist(yr) {
  if (!yr.checklist) yr.checklist = {};

  if (!yr.modules || !yr.modules.length) {
    return `<div class="empty-state-card">
      <div class="empty-state-icon">${icon('checklist', 22)}</div>
      <div class="empty-state-title">No modules to revise yet</div>
      <div class="empty-state-sub">Add modules in the Modules tab to build topic-by-topic revision checklists.</div>
      <button type="button" class="btn btn-primary" data-action="open-add-module" data-yid="${escapeHTML(yr.id)}">${icon('plus', 14)} Add module</button>
    </div>`;
  }

  let totalTopics = 0;
  let totalWeight = 0;
  let masteredTopics = 0;
  let modsDone = 0;

  yr.modules.forEach((m) => {
    const topics = yr.checklist[m.id]?.topics || [];
    if (topics.length > 0 && topics.every((t) => computeTopicProgress(t).status === 'mastered')) modsDone++;
    topics.forEach((t) => {
      const p = computeTopicProgress(t);
      totalTopics++;
      totalWeight += p.pct;
      if (p.status === 'mastered') masteredTopics++;
    });
  });

  const overallPct = totalTopics > 0 ? Math.round((totalWeight / totalTopics) * 100) : 0;

  const statsHtml = `
    <div class="cl-stats">
      <div class="cl-stat"><div class="cl-stat-lbl">Topics mastered</div><div class="cl-stat-val">${masteredTopics} <span class="cl-stat-denom">/ ${totalTopics}</span></div></div>
      <div class="cl-stat"><div class="cl-stat-lbl">Overall progress</div><div class="cl-stat-val" style="color:var(--gn)">${overallPct}%</div></div>
      <div class="cl-stat"><div class="cl-stat-lbl">Modules mastered</div><div class="cl-stat-val">${modsDone} <span class="cl-stat-denom">/ ${yr.modules.length}</span></div></div>
    </div>`;

  const actionsHtml = `
    <div class="cl-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-action="cl-expand-all" data-yid="${escapeHTML(yr.id)}">Expand all</button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="cl-collapse-all" data-yid="${escapeHTML(yr.id)}">Collapse all</button>
    </div>`;

  const modCards = yr.modules.map((m) => {
    const topics = yr.checklist[m.id]?.topics || [];
    const total = topics.length;
    const masteredCount = topics.filter((t) => computeTopicProgress(t).status === 'mastered').length;
    const weightSum = topics.reduce((s, t) => s + computeTopicProgress(t).pct, 0);
    const fpct = total > 0 ? Math.round((weightSum / total) * 100) : 0;

    const nextAssessment = getNextAssessmentForModule(yr, m);
    const examPill = nextAssessment
      ? `<span class="cl-exam-pill ${nextAssessment.daysUntil <= 10 ? 'urgent' : ''}">
          ${escapeHTML(nextAssessment.comp.category || 'Assessment')} ${nextAssessment.daysUntil === 0 ? 'today' : `in ${nextAssessment.daysUntil}d`}
        </span>`
      : '';

    const topicItems = topics.map((topic, tIdx) => {
      const prog = computeTopicProgress(topic);
      const hasSub = topic.subtopics && topic.subtopics.length > 0;
      const subId = `clsub-${yr.id}-${m.id}-${topic.id}`;

      const subRows = (topic.subtopics || []).map((st) => `
        <div class="cl-subtopic-row">
          <span class="cl-subtopic-name">${escapeHTML(st.name) || 'Sub-topic'}</span>
          ${statusBadge(st.status || 'not-started')}
          ${statusSelect(yr.id, m.id, topic.id, st.id, st.status || 'not-started')}
          <button type="button" class="icon-btn icon-btn-danger" aria-label="Delete sub-topic ${escapeHTML(st.name || 'Sub-topic')}" title="Delete sub-topic"
                  data-action="cl-delete-subtopic" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" data-tid="${escapeHTML(topic.id)}" data-sid="${escapeHTML(st.id)}">
            ${icon('trash', 13)}
          </button>
        </div>
      `).join('');

      const reorderBtns = `
        <button type="button" class="icon-btn" ${tIdx === 0 ? 'disabled' : ''} aria-label="Move topic up" title="Move up"
                data-action="cl-move-topic" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" data-tid="${escapeHTML(topic.id)}" data-dir="-1">
          ${icon('chevronUp', 13)}
        </button>
        <button type="button" class="icon-btn" ${tIdx === topics.length - 1 ? 'disabled' : ''} aria-label="Move topic down" title="Move down"
                data-action="cl-move-topic" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" data-tid="${escapeHTML(topic.id)}" data-dir="1">
          ${icon('chevronDown', 13)}
        </button>
        <button type="button" class="icon-btn icon-btn-danger" aria-label="Delete topic ${escapeHTML(topic.name || 'Untitled topic')}" title="Delete topic"
                data-action="cl-delete-topic" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" data-tid="${escapeHTML(topic.id)}">
          ${icon('trash', 13)}
        </button>`;

      return `<div class="cl-topic">
        <div class="cl-topic-hdr">
          <button type="button" class="cl-topic-toggle" data-action="cl-toggle-sub" data-target="${escapeHTML(subId)}" aria-expanded="false">
            <span class="cl-topic-name">${escapeHTML(topic.name) || 'Untitled topic'}</span>
            ${hasSub ? `<span class="cl-topic-pct">${Math.round(prog.pct * 100)}%</span>` : ''}
          </button>
          <div class="cl-topic-right">
            ${statusBadge(prog.status)}
            ${!hasSub ? statusSelect(yr.id, m.id, topic.id, null, topic.status || 'not-started') : ''}
            ${reorderBtns}
          </div>
        </div>
        <div class="cl-subtopic-list" id="${escapeHTML(subId)}">
          ${subRows}
          <div class="cl-sub-quick-add">
            <input type="text" class="form-inp" placeholder="Quick-add sub-topic and press Enter…"
                   aria-label="Add sub-topic to ${escapeHTML(topic.name)}"
                   data-action="cl-quick-sub" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" data-tid="${escapeHTML(topic.id)}" />
          </div>
        </div>
      </div>`;
    }).join('');

    return `<div class="card" id="clcard-${escapeHTML(yr.id)}-${escapeHTML(m.id)}">
      <div class="cl-mod-hdr" data-action="toggle-card" data-card-id="clcard-${escapeHTML(yr.id)}-${escapeHTML(m.id)}">
        <button type="button" class="mod-hdr-toggle" aria-expanded="false">
          <span class="mod-code">${escapeHTML(m.code)}</span>
          <span class="mod-name">${escapeHTML(m.name)}</span>
          ${examPill}
          <span class="cl-count ${masteredCount === total && total > 0 ? 'done' : ''}">${masteredCount} / ${total}</span>
          <span class="cl-bar-wrap"><span class="cl-bar-fill" style="display:block;width:${fpct}%"></span></span>
          ${icon('chevronDown', 16, 'chevron')}
        </button>
        <button type="button" class="icon-btn" aria-label="Edit topics for ${escapeHTML(m.name)}" title="Manage topics & sub-topics"
                data-action="open-topic-edit" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}">
          ${icon('edit', 14)}
        </button>
      </div>
      <div class="cl-mod-body">
        <div class="cl-quick-add">
          <input type="text" class="form-inp" placeholder="Quick-add a revision topic and press Enter…"
                 aria-label="Quick-add topic to ${escapeHTML(m.code)}"
                 data-action="cl-quick-topic" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}" />
          <button type="button" class="btn btn-ghost btn-sm" data-action="cl-quick-topic-btn" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}">Add</button>
        </div>
        <div class="cl-topic-list">
          ${topicItems || '<div class="muted-note" style="padding:8px 0">No topics yet. Type a topic above and press Enter.</div>'}
        </div>
        ${total > 0 ? `<button type="button" class="btn btn-ghost btn-xs" style="margin-top:12px" data-action="cl-reset-mod" data-yid="${escapeHTML(yr.id)}" data-mid="${escapeHTML(m.id)}">Reset ${escapeHTML(m.code)} progress</button>` : ''}
      </div>
    </div>`;
  }).join('');

  const resetZone = `
    <div class="reset-zone">
      <div class="reset-zone-title">${icon('sliders', 15)} Checklist Reset — ${escapeHTML(yr.label)}</div>
      <div class="reset-zone-sub">Set all topic statuses back to "Not started". Your topic names and structure stay intact.</div>
      <div class="reset-group">
        <div>
          <div class="reset-group-label is-danger">Reset year checklist progress</div>
          <div class="reset-group-desc">Clear revision status across all modules in ${escapeHTML(yr.label)}.</div>
        </div>
        <div class="reset-btns">
          <button type="button" class="btn btn-danger btn-sm" data-action="cl-reset-all" data-yid="${escapeHTML(yr.id)}">Reset progress</button>
        </div>
      </div>
    </div>`;

  return statsHtml + actionsHtml + modCards + resetZone;
}

// ── Inline Quick-Add, Reorder & Status Actions ──────────────────────────────
export function clQuickAddTopic(yid, mid, name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  const yr = getYear(yid);
  if (!yr) return;
  if (!yr.checklist) yr.checklist = {};
  if (!yr.checklist[mid]) yr.checklist[mid] = { topics: [] };
  yr.checklist[mid].topics.push({
    id: makeId('t'),
    name: clean,
    status: 'not-started',
    subtopics: [],
  });
  persist();
  _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });
}

export function clQuickAddSubtopic(yid, mid, tid, name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  const yr = getYear(yid);
  const topic = yr?.checklist?.[mid]?.topics?.find((t) => t.id === tid);
  if (!topic) return;
  if (!topic.subtopics) topic.subtopics = [];
  topic.subtopics.push({ id: makeId('s'), name: clean, status: 'not-started' });
  persist();
  _onMutate?.(yid, {
    keepOpenCardId: `clcard-${yid}-${mid}`,
    keepOpenSubId: `clsub-${yid}-${mid}-${tid}`,
  });
}

export function clMoveTopic(yid, mid, tid, dir) {
  const yr = getYear(yid);
  const topics = yr?.checklist?.[mid]?.topics;
  if (!topics) return;
  const idx = topics.findIndex((t) => t.id === tid);
  const nextIdx = idx + dir;
  if (idx < 0 || nextIdx < 0 || nextIdx >= topics.length) return;
  const [moved] = topics.splice(idx, 1);
  topics.splice(nextIdx, 0, moved);
  persist();
  _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });
}

export function clDeleteTopic(yid, mid, tid) {
  const yr = getYear(yid);
  const topics = yr?.checklist?.[mid]?.topics;
  if (!topics) return;
  const idx = topics.findIndex((t) => t.id === tid);
  if (idx < 0) return;

  const removed = JSON.parse(JSON.stringify(topics[idx]));
  topics.splice(idx, 1);
  persist();
  _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });

  const label = removed.name || 'Untitled topic';
  showToast(`Deleted "${label}".`, {
    undoFn: () => {
      const targetYr = getYear(yid);
      if (!targetYr) return;
      if (!targetYr.checklist) targetYr.checklist = {};
      if (!targetYr.checklist[mid]) targetYr.checklist[mid] = { topics: [] };
      const list = targetYr.checklist[mid].topics;
      const insertAt = Math.min(idx, list.length);
      list.splice(insertAt, 0, removed);
      persist();
      _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });
      showToast(`Restored "${label}".`);
    },
  });
}

export function clDeleteSubtopic(yid, mid, tid, sid) {
  const yr = getYear(yid);
  const topic = yr?.checklist?.[mid]?.topics?.find((t) => t.id === tid);
  if (!topic || !Array.isArray(topic.subtopics)) return;
  const idx = topic.subtopics.findIndex((s) => s.id === sid);
  if (idx < 0) return;

  const removed = JSON.parse(JSON.stringify(topic.subtopics[idx]));
  topic.subtopics.splice(idx, 1);
  persist();
  _onMutate?.(yid, {
    keepOpenCardId: `clcard-${yid}-${mid}`,
    keepOpenSubId: `clsub-${yid}-${mid}-${tid}`,
  });

  const label = removed.name || 'Sub-topic';
  showToast(`Deleted "${label}".`, {
    undoFn: () => {
      const targetYr = getYear(yid);
      const targetTopic = targetYr?.checklist?.[mid]?.topics?.find((t) => t.id === tid);
      if (!targetTopic) return;
      if (!Array.isArray(targetTopic.subtopics)) targetTopic.subtopics = [];
      const insertAt = Math.min(idx, targetTopic.subtopics.length);
      targetTopic.subtopics.splice(insertAt, 0, removed);
      persist();
      _onMutate?.(yid, {
        keepOpenCardId: `clcard-${yid}-${mid}`,
        keepOpenSubId: `clsub-${yid}-${mid}-${tid}`,
      });
      showToast(`Restored "${label}".`);
    },
  });
}

export function clSetStatus(yid, mid, tid, sid, status) {
  const yr = getYear(yid);
  const topic = yr?.checklist?.[mid]?.topics?.find((t) => t.id === tid);
  if (!topic) return;
  if (sid) {
    const st = (topic.subtopics || []).find((s) => s.id === sid);
    if (st) st.status = status;
  } else {
    topic.status = status;
  }
  persist();
  _onMutate?.(yid, {
    keepOpenCardId: `clcard-${yid}-${mid}`,
    keepOpenSubId: sid ? `clsub-${yid}-${mid}-${tid}` : null,
  });
}

export async function clResetMod(yid, mid) {
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return;
  const ok = await confirmDialog({
    title: `Reset ${mod.code} checklist?`,
    message: 'All topics and sub-topics in this module will be set back to "Not started".',
    confirmLabel: 'Reset progress',
    danger: true,
  });
  if (!ok) return;

  const snapshot = JSON.parse(JSON.stringify(yr.checklist[mid] || { topics: [] }));
  (yr.checklist[mid]?.topics || []).forEach((t) => {
    t.status = 'not-started';
    (t.subtopics || []).forEach((st) => { st.status = 'not-started'; });
  });
  persist();
  _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });
  showToast(`Reset ${mod.code} checklist.`, {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      target.checklist[mid] = snapshot;
      persist();
      _onMutate?.(yid, { keepOpenCardId: `clcard-${yid}-${mid}` });
      showToast(`Restored ${mod.code} checklist.`);
    },
  });
}

export async function clResetAll(yid) {
  const yr = getYear(yid);
  if (!yr) return;
  const ok = await confirmDialog({
    title: `Reset all checklist progress in ${yr.label}?`,
    message: 'Every topic and sub-topic across all modules in this year will be set back to "Not started".',
    confirmLabel: 'Reset progress',
    danger: true,
  });
  if (!ok) return;

  const snapshot = JSON.parse(JSON.stringify(yr.checklist || {}));
  Object.values(yr.checklist || {}).forEach((cl) => {
    (cl.topics || []).forEach((t) => {
      t.status = 'not-started';
      (t.subtopics || []).forEach((st) => { st.status = 'not-started'; });
    });
  });
  persist();
  _onMutate?.(yid);
  showToast('Checklist progress reset.', {
    undoFn: () => {
      const target = getYear(yid);
      if (!target) return;
      target.checklist = snapshot;
      persist();
      _onMutate?.(yid);
      showToast('Checklist progress restored.');
    },
  });
}

// ── Structured Topic Editor Modal ───────────────────────────────────────────
export function openTopicEdit(yid, mid) {
  _teYid = yid;
  _teModId = mid;
  const yr = getYear(yid);
  const mod = yr?.modules.find((m) => m.id === mid);
  if (!yr || !mod) return;
  if (!yr.checklist) yr.checklist = {};
  if (!yr.checklist[mid]) yr.checklist[mid] = { topics: [] };

  _teTopics = (yr.checklist[mid].topics || []).map((t) => ({
    id: t.id || makeId('t'),
    name: t.name || '',
    status: t.status || 'not-started',
    subtopics: (t.subtopics || []).map((st) => ({
      id: st.id || makeId('s'),
      name: st.name || '',
      status: st.status || 'not-started',
    })),
  }));

  document.getElementById('topicEditEyebrow').textContent = mod.code;
  document.getElementById('topicEditModName').textContent = mod.name;
  renderTopicEditor();
  openOverlay('topicEditOverlay');
}

function renderTopicEditor() {
  const list = document.getElementById('topicEditorList');
  if (!list) return;
  if (!_teTopics.length) {
    list.innerHTML = '<div class="cl-editor-empty">No topics yet. Click "+ Add topic" below to begin.</div>';
    return;
  }

  list.innerHTML = _teTopics.map((topic) => {
    const hasSub = topic.subtopics.length > 0;
    const subRows = topic.subtopics.map((st) => `
      <div class="cl-editor-subrow" data-subtopic-id="${escapeHTML(st.id)}">
        <input class="form-inp cl-editor-sub-name" type="text" value="${escapeHTML(st.name)}" placeholder="Sub-topic name" />
        <select class="cl-editor-status" aria-label="Sub-topic status">
          <option value="not-started" ${st.status === 'not-started' ? 'selected' : ''}>Not started</option>
          <option value="reviewing" ${st.status === 'reviewing' ? 'selected' : ''}>Reviewing</option>
          <option value="mastered" ${st.status === 'mastered' ? 'selected' : ''}>Mastered</option>
        </select>
        <button type="button" class="icon-btn icon-btn-danger" aria-label="Remove sub-topic" data-editor-remove-sub="${escapeHTML(st.id)}" data-editor-topic="${escapeHTML(topic.id)}">${icon('x', 13)}</button>
      </div>
    `).join('');

    return `<div class="cl-editor-topic" data-topic-id="${escapeHTML(topic.id)}">
      <div class="cl-editor-topic-row">
        <input class="form-inp cl-editor-topic-name" type="text" value="${escapeHTML(topic.name)}" placeholder="Topic name" />
        ${hasSub
          ? '<span class="cl-editor-rollup-note">From sub-topics</span>'
          : `<select class="cl-editor-status" aria-label="Topic status">
              <option value="not-started" ${topic.status === 'not-started' ? 'selected' : ''}>Not started</option>
              <option value="reviewing" ${topic.status === 'reviewing' ? 'selected' : ''}>Reviewing</option>
              <option value="mastered" ${topic.status === 'mastered' ? 'selected' : ''}>Mastered</option>
            </select>`}
        <button type="button" class="icon-btn icon-btn-danger" aria-label="Remove topic" data-editor-remove-topic="${escapeHTML(topic.id)}">${icon('x', 13)}</button>
      </div>
      <div class="cl-editor-subtopics">${subRows}</div>
      <button type="button" class="btn-add-dashed" data-editor-add-sub="${escapeHTML(topic.id)}">+ Add sub-topic</button>
    </div>`;
  }).join('');
}

function syncEditorDOMToState() {
  const list = document.getElementById('topicEditorList');
  if (!list) return;
  list.querySelectorAll('.cl-editor-topic').forEach((topicEl) => {
    const topic = _teTopics.find((t) => t.id === topicEl.dataset.topicId);
    if (!topic) return;
    const nameInp = topicEl.querySelector('.cl-editor-topic-row .cl-editor-topic-name');
    if (nameInp) topic.name = nameInp.value;
    const statusSel = topicEl.querySelector('.cl-editor-topic-row .cl-editor-status');
    if (statusSel) topic.status = statusSel.value;
    topicEl.querySelectorAll('.cl-editor-subrow').forEach((subEl) => {
      const st = topic.subtopics.find((s) => s.id === subEl.dataset.subtopicId);
      if (!st) return;
      const sn = subEl.querySelector('.cl-editor-sub-name');
      if (sn) st.name = sn.value;
      const ss = subEl.querySelector('.cl-editor-status');
      if (ss) st.status = ss.value;
    });
  });
}

function saveTopics() {
  syncEditorDOMToState();
  const yr = getYear(_teYid);
  if (!yr) return;
  if (!yr.checklist) yr.checklist = {};

  const cleaned = _teTopics
    .map((t) => ({
      id: t.id,
      name: t.name.trim(),
      status: t.status,
      subtopics: t.subtopics
        .map((st) => ({ id: st.id, name: st.name.trim(), status: st.status }))
        .filter((st) => st.name || st.status !== 'not-started'),
    }))
    .filter((t) => t.name || t.subtopics.length || t.status !== 'not-started');

  yr.checklist[_teModId] = { topics: cleaned };
  persist();
  closeOverlay('topicEditOverlay');
  _onMutate?.(_teYid, { keepOpenCardId: `clcard-${_teYid}-${_teModId}` });
  showToast('Revision topics saved.');
}

export function initChecklistView({ onMutate }) {
  _onMutate = onMutate;

  document.getElementById('addTopicRowBtn')?.addEventListener('click', () => {
    syncEditorDOMToState();
    _teTopics.push({ id: makeId('t'), name: '', status: 'not-started', subtopics: [] });
    renderTopicEditor();
  });

  document.getElementById('saveTopicsBtn')?.addEventListener('click', saveTopics);

  document.getElementById('topicEditorList')?.addEventListener('click', (e) => {
    const addSub = e.target.closest('[data-editor-add-sub]');
    if (addSub) {
      syncEditorDOMToState();
      const t = _teTopics.find((x) => x.id === addSub.dataset.editorAddSub);
      if (t) {
        t.subtopics.push({ id: makeId('s'), name: '', status: 'not-started' });
        renderTopicEditor();
      }
      return;
    }

    const remTopic = e.target.closest('[data-editor-remove-topic]');
    if (remTopic) {
      syncEditorDOMToState();
      _teTopics = _teTopics.filter((x) => x.id !== remTopic.dataset.editorRemoveTopic);
      renderTopicEditor();
      return;
    }

    const remSub = e.target.closest('[data-editor-remove-sub]');
    if (remSub) {
      syncEditorDOMToState();
      const t = _teTopics.find((x) => x.id === remSub.dataset.editorTopic);
      if (t) {
        t.subtopics = t.subtopics.filter((s) => s.id !== remSub.dataset.editorRemoveSub);
        renderTopicEditor();
      }
    }
  });
}
