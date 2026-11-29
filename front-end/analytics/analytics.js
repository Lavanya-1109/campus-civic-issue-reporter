// Analytics page -- open to every role. Everything is derived client-side
// from GET /api/issues, which the backend already scopes per role (an
// administrator only ever receives their own department's issues), so this
// page needs no extra endpoint and can't leak another department's data.

const BAR_COLOR = '#c8102e'; // tailwind `secondary` -- single-series bars use one hue
const DAY_MS = 86400000;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function formatDuration(ms) {
  if (ms == null) return '–';
  const hours = ms / 3600000;
  if (hours < 24) return `${Math.max(1, Math.round(hours))}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

function countBy(items, keyFn) {
  const counts = new Map();
  items.forEach((item) => {
    const key = keyFn(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return counts;
}

function kpiTile(label, value, hint, icon) {
  return `
    <div class="rise-in bg-white rounded-xl shadow-card border border-outline-variant p-4">
      <div class="flex items-center justify-between">
        <p class="text-label-md font-label-md font-semibold text-on-surface-variant">${label}</p>
        <span class="w-8 h-8 rounded-lg bg-secondary-fixed text-secondary flex items-center justify-center"><span class="material-symbols-outlined text-[18px]">${icon}</span></span>
      </div>
      <p class="mt-2 text-display-sm font-display-sm text-gradient tabular-nums">${value}</p>
      ${hint ? `<p class="text-label-sm font-label-sm text-outline mt-0.5">${hint}</p>` : ''}
    </div>`;
}

/**
 * Horizontal bar chart in plain HTML. rows: [{label, value, color?, dot?}].
 * Thin bars with a rounded data-end anchored to the baseline, the category
 * label above each bar and its value printed beside it (so nothing is
 * conveyed by color alone), plus a hover tooltip via title.
 */
function barChart(rows, { emptyText = 'No data for this selection.', unit = 'report' } = {}) {
  if (!rows.length || rows.every((r) => r.value === 0)) {
    return `<p class="text-body-sm font-body-sm text-outline py-6 text-center">${emptyText}</p>`;
  }
  const max = Math.max(...rows.map((r) => r.value));
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  return `<ul class="flex flex-col gap-3" role="list">${rows
    .map((r) => {
      const pct = max ? (r.value / max) * 100 : 0;
      const share = total ? Math.round((r.value / total) * 100) : 0;
      const tip = `${r.label}: ${r.value} ${unit}${r.value === 1 ? '' : 's'} (${share}%)`;
      return `
        <li title="${escapeHtml(tip)}" class="group">
          <div class="flex items-center justify-between gap-3 text-body-sm font-body-sm mb-1">
            <span class="text-on-surface flex items-center gap-1.5 min-w-0">
              ${r.dot ? `<span class="w-2 h-2 rounded-full shrink-0" style="background:${r.dot}"></span>` : ''}
              <span class="truncate">${escapeHtml(r.label)}</span>
            </span>
            <span class="text-on-surface font-semibold tabular-nums">${r.value} <span class="text-outline font-normal">· ${share}%</span></span>
          </div>
          <div class="h-2.5 rounded-full bg-surface-container">
            <div class="h-2.5 rounded-full transition-[filter] group-hover:brightness-110" style="width:${Math.max(pct, r.value ? 2 : 0)}%;background:${r.color || BAR_COLOR}"></div>
          </div>
        </li>`;
    })
    .join('')}</ul>`;
}

function topIssuesTable(issues) {
  if (!issues.length) {
    return '<p class="text-body-sm font-body-sm text-outline py-6 text-center">No open reports right now.</p>';
  }
  return `
    <table class="w-full text-body-sm font-body-sm">
      <thead>
        <tr class="text-label-sm font-label-sm text-outline text-left border-b border-outline-variant">
          <th class="py-2 font-medium">Report</th>
          <th class="py-2 font-medium hidden sm:table-cell">Department</th>
          <th class="py-2 font-medium text-right">Upvotes</th>
        </tr>
      </thead>
      <tbody>${issues
        .map((issue) => {
          const meta = STATUS_META[issue.status];
          return `
            <tr class="border-b border-outline-variant/60 last:border-0 align-top">
              <td class="py-2 pr-3">
                <p class="text-on-surface font-medium">${escapeHtml(issue.title)}</p>
                <p class="text-label-sm text-outline flex items-center gap-1.5 mt-0.5">
                  <span class="w-1.5 h-1.5 rounded-full" style="background:${meta.dot}"></span>${meta.label}
                  ${issue.priority === 'high' ? '<span class="text-[#991B1B] font-semibold">· High Priority</span>' : ''}
                  · ${escapeHtml(issue.building)}
                </p>
              </td>
              <td class="py-2 pr-3 text-on-surface-variant hidden sm:table-cell">${escapeHtml(issue.department.name)}</td>
              <td class="py-2 text-right"><span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed font-semibold tabular-nums"><span class="material-symbols-outlined icon-fill text-[14px]">thumb_up</span>${issue.upvote_count}</span></td>
            </tr>`;
        })
        .join('')}</tbody>
    </table>`;
}

function render(issues) {
  const open = issues.filter((i) => i.status !== 'finished');
  const finished = issues.filter((i) => i.status === 'finished' && i.resolved_at);
  const resolutionTimes = finished.map((i) => new Date(i.resolved_at) - new Date(i.created_at));

  document.getElementById('analytics-kpis').innerHTML = [
    kpiTile('Total reports', issues.length, 'In this view', 'description'),
    kpiTile('Open', open.length, 'Reported + Ongoing', 'pending_actions'),
    kpiTile('Resolved', issues.length - open.length, 'Marked Finished', 'task_alt'),
    kpiTile('High priority', issues.filter((i) => i.priority === 'high').length, 'Crossed upvote threshold', 'local_fire_department'),
    kpiTile('Median time to fix', formatDuration(median(resolutionTimes)), `${finished.length} resolved`, 'timer'),
  ].join('');

  const statusCounts = countBy(issues, (i) => i.status);
  document.getElementById('chart-status').innerHTML = barChart(
    STATUS_ORDER.map((status) => ({
      label: STATUS_META[status].label,
      value: statusCounts.get(status) || 0,
      color: STATUS_META[status].dot,
      dot: STATUS_META[status].dot,
    }))
  );

  const deptRows = [...countBy(open, (i) => i.department.name)]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
  document.getElementById('chart-department').innerHTML = barChart(deptRows, {
    emptyText: 'No open reports — nice.',
    unit: 'open report',
  });

  const catRows = [...countBy(issues, (i) => i.category.name)]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
  // Fold a long tail into "Other" rather than an ever-growing list.
  const MAX_CATEGORIES = 8;
  const shownCats =
    catRows.length > MAX_CATEGORIES
      ? [
          ...catRows.slice(0, MAX_CATEGORIES - 1),
          { label: 'Other', value: catRows.slice(MAX_CATEGORIES - 1).reduce((s, r) => s + r.value, 0) },
        ]
      : catRows;
  document.getElementById('chart-category').innerHTML = barChart(shownCats);

  const top = [...open].sort((a, b) => b.upvote_count - a.upvote_count || new Date(b.created_at) - new Date(a.created_at)).slice(0, 5);
  document.getElementById('top-issues').innerHTML = topIssuesTable(top);
}

document.addEventListener('DOMContentLoaded', async () => {
  const auth = await initUnivPulsePage(['student', 'faculty', 'administrator', 'super_admin']);
  if (!auth) return;
  const { user } = auth;

  const deptSelect = document.getElementById('analytics-department');
  const rangeSelect = document.getElementById('analytics-range');
  const scopeEl = document.getElementById('analytics-scope');
  const errorEl = document.getElementById('analytics-error');

  if (user.role === 'administrator') {
    // Server-side scoped to their department regardless -- a filter would
    // be a control that can't change anything.
    deptSelect.classList.add('hidden');
  } else {
    try {
      const departments = await loadDepartments();
      deptSelect.innerHTML =
        '<option value="">All Departments</option>' +
        departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
    } catch {
      /* stays on All Departments */
    }
  }

  async function refresh() {
    errorEl.classList.add('hidden');
    let issues;
    try {
      issues = await fetchFeed({ departmentId: deptSelect.value || undefined });
    } catch (err) {
      errorEl.textContent = `Couldn't load analytics: ${err.message}`;
      errorEl.classList.remove('hidden');
      return;
    }
    const days = Number(rangeSelect.value);
    if (days) {
      const cutoff = Date.now() - days * DAY_MS;
      issues = issues.filter((i) => new Date(i.created_at).getTime() >= cutoff);
    }

    let scope = 'Campus-wide';
    if (user.role === 'administrator') {
      const departments = await loadDepartments().catch(() => []);
      scope = (departments.find((d) => d.id === user.department_id) || {}).name || 'Your department';
    } else if (deptSelect.value) {
      scope = deptSelect.options[deptSelect.selectedIndex].text;
    }
    const rangeText = rangeSelect.options[rangeSelect.selectedIndex].text.toLowerCase();
    scopeEl.textContent = `${scope} · ${rangeText} · ${issues.length} report${issues.length === 1 ? '' : 's'}`;

    render(issues);
  }

  deptSelect.addEventListener('change', refresh);
  rangeSelect.addEventListener('change', refresh);
  await refresh();
});
