// Civic Issue Reporter shared client-side logic.
// Loaded (after assets/api.js) by reports.html, student_faculty.html,
// department_admin.html and super_admin.html, so the issue feed, upvote/
// status actions, and the notification/account menus have one
// implementation instead of four copies.
//
// Design note: earlier drafts of this file assumed the feed was static
// HTML baked into reports.html, with dashboards fetching that page and
// splicing its <main> in. Now that cards are rendered from the real API,
// that approach breaks (scripts inside a fetched-and-inserted fragment
// don't execute) -- so instead every page that shows the feed includes
// this script directly and calls initIssuesFeed(user) itself, targeting
// whichever of the optional element ids below happen to exist on that
// page. A page missing an id just skips that piece.

// --- Status model --------------------------------------------------------
// Matches issues.status / issues.priority in database/sql/schema.sql
// exactly -- there is no "Pending"/"Assigned" distinction in the real
// schema, just Reported -> Ongoing -> Finished.
const STATUS_ORDER = ['reported', 'ongoing', 'finished'];
const STATUS_META = {
  reported: { label: 'Reported', dot: '#EF4444', bg: '#FEF2F2', text: '#991B1B' },
  ongoing: { label: 'Ongoing', dot: '#F59E0B', bg: '#FFFBEB', text: '#92400E' },
  finished: { label: 'Finished', dot: '#10B981', bg: '#ECFDF5', text: '#065F46' },
};

function initials(name) {
  return (name || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

// --- Departments cache -----------------------------------------------------
// Fetched once per page load and reused by the filter dropdown, the
// submission form's department-override dropdown, and the department-admin
// header label.
let _departmentsPromise = null;
function loadDepartments() {
  if (!_departmentsPromise) _departmentsPromise = apiFetch('/api/departments');
  return _departmentsPromise;
}

let _categoriesPromise = null;
function loadCategories() {
  if (!_categoriesPromise) _categoriesPromise = apiFetch('/api/categories');
  return _categoriesPromise;
}

// --- Issue card rendering ---------------------------------------------------

// Visual identity per category for cards without a photo: an icon on a
// soft red-tinted panel (one tint for all, so the feed stays red/white). Matched by keyword so new categories still get a
// sensible default.
const CATEGORY_VISUALS = [
  [/electric|power|light/i, 'bolt', 'from-stone-50 to-red-50', 'text-secondary'],
  [/plumb|water|leak|sanitation/i, 'water_drop', 'from-stone-50 to-red-50', 'text-secondary'],
  [/wi-?fi|network|internet|it\b/i, 'wifi', 'from-stone-50 to-red-50', 'text-secondary'],
  [/furniture|chair|desk/i, 'chair', 'from-stone-50 to-red-50', 'text-secondary'],
  [/clean|garbage|waste|hygiene/i, 'cleaning_services', 'from-stone-50 to-red-50', 'text-secondary'],
  [/fire|safety/i, 'local_fire_department', 'from-stone-50 to-red-50', 'text-secondary'],
  [/civil|struct|build|road/i, 'foundation', 'from-stone-50 to-red-50', 'text-secondary'],
  [/hvac|air|ac\b|cool/i, 'mode_fan', 'from-stone-50 to-red-50', 'text-secondary'],
];
function categoryVisual(name) {
  const hit = CATEGORY_VISUALS.find(([pattern]) => pattern.test(name || ''));
  const [, icon, gradient, ink] = hit || [null, 'build', 'from-stone-50 to-red-50', 'text-secondary'];
  return { icon, gradient, ink };
}

function statusPill(status, extra = '') {
  const meta = STATUS_META[status];
  return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-label-sm font-label-sm font-semibold ${extra}" style="background:${meta.bg};color:${meta.text}">
    <span class="w-1.5 h-1.5 rounded-full" style="background:${meta.dot}"></span>${meta.label}</span>`;
}

function renderIssueCard(issue, user) {
  const meta = STATUS_META[issue.status];
  const isAdmin = user.role === 'administrator' || user.role === 'super_admin';
  const canUpvote = user.role === 'student' || user.role === 'faculty';
  const visual = categoryVisual(issue.category.name);

  // Thumbnail links to the full-size photo. photo_url is validated
  // server-side to be one of our own /api/uploads/<uuid>.<ext> paths, but
  // escape anyway since it lands in attributes.
  const photoSrc = issue.photo_url ? escapeHtml(photoUrl(issue.photo_url)) : '';
  const media = issue.photo_url
    ? `<a href="${photoSrc}" target="_blank" rel="noopener" title="Open full-size photo" class="block w-full h-full">
         <img class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" src="${photoSrc}" alt="Photo of: ${escapeHtml(issue.title)}" loading="lazy">
       </a>`
    : `<div class="w-full h-full bg-gradient-to-br ${visual.gradient} flex items-center justify-center">
         <span class="material-symbols-outlined icon-fill text-[56px] ${visual.ink} opacity-80 transition-transform duration-500 group-hover:scale-110">${visual.icon}</span>
       </div>`;

  const priorityBadge =
    issue.priority === 'high'
      ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-label-sm font-label-sm font-bold bg-red-600 text-white shadow-sm">
           <span class="material-symbols-outlined icon-fill text-[14px]">local_fire_department</span>High Priority
         </span>`
      : '';

  const statusControl = isAdmin
    ? `<label class="sr-only" for="status-${issue.id}">Status</label>
       <select id="status-${issue.id}"
         class="text-label-md font-label-md font-semibold py-1.5 pl-3 pr-8 rounded-full border cursor-pointer focus:ring-2 focus:ring-secondary/30"
         style="border-color:${meta.dot}66;background-color:${meta.bg};color:${meta.text}"
         data-status-select data-issue-id="${issue.id}">
         <option value="${issue.status}" selected>${meta.label}</option>
         ${issue.next_status ? `<option value="${issue.next_status}">&rarr; Move to ${STATUS_META[issue.next_status].label}</option>` : ''}
       </select>`
    : '';

  const upvoteControl = canUpvote
    ? `<button type="button"
         class="inline-flex items-center gap-1.5 pl-2.5 pr-3 py-1.5 rounded-full border text-label-md font-label-md font-semibold transition-all active:scale-95 ${
           issue.upvoted_by_me
             ? 'bg-secondary border-secondary text-white shadow-lift'
             : 'bg-white border-outline-variant text-on-surface hover:border-secondary hover:text-secondary'
         }"
         data-upvote-btn data-issue-id="${issue.id}" data-upvoted="${issue.upvoted_by_me}"
         aria-pressed="${issue.upvoted_by_me}" title="${issue.upvoted_by_me ? 'Remove your endorsement' : 'Endorse this report'}">
         <span class="material-symbols-outlined ${issue.upvoted_by_me ? 'icon-fill' : ''} text-[18px]">thumb_up</span>
         <span class="vote-count tabular-nums">${issue.upvote_count}</span>
       </button>`
    : `<span class="inline-flex items-center gap-1 text-label-md font-label-md text-on-surface-variant">
         <span class="material-symbols-outlined text-[18px] text-secondary">thumb_up</span>${issue.upvote_count}
       </span>`;

  return `
    <article class="rise-in group bg-surface-container-lowest rounded-xl border border-outline-variant shadow-card hover:shadow-lift hover:-translate-y-0.5 transition-all duration-200 overflow-hidden flex flex-col" data-report-id="${issue.id}">
      <div class="relative aspect-[16/8] overflow-hidden">
        ${media}
        <div class="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap pointer-events-none">
          ${statusPill(issue.status, 'bg-white/95 shadow-sm')}
          ${priorityBadge}
        </div>
        <span class="absolute top-3 right-3 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/45 text-white text-label-sm font-label-sm backdrop-blur-sm pointer-events-none">
          <span class="material-symbols-outlined text-[13px]">schedule</span>${timeAgo(issue.created_at)}
        </span>
      </div>
      <div class="p-4 sm:p-5 flex-1 flex flex-col">
        <div class="flex items-center gap-2 text-label-sm font-label-sm font-semibold uppercase tracking-wider mb-1.5">
          <span class="${visual.ink} inline-flex items-center gap-1"><span class="material-symbols-outlined icon-fill text-[14px]">${visual.icon}</span>${escapeHtml(issue.category.name)}</span>
          <span class="text-outline-variant">&bull;</span>
          <span class="text-outline truncate normal-case tracking-normal font-medium">${escapeHtml(issue.department.name)}</span>
        </div>
        <h3 class="text-title-md font-title-md text-primary leading-snug">${escapeHtml(issue.title)}</h3>
        <p class="text-body-sm font-body-sm text-on-surface-variant mt-1.5 leading-relaxed line-clamp-3">${escapeHtml(issue.description)}</p>
        <p class="flex items-start gap-1.5 mt-3 text-body-sm font-body-sm text-on-surface-variant">
          <span class="material-symbols-outlined text-[18px] text-secondary mt-px">location_on</span>
          <span><span class="font-semibold text-on-surface">${escapeHtml(issue.building)}</span> &middot; Floor ${escapeHtml(issue.floor)} &middot; ${escapeHtml(issue.area_room)}</span>
        </p>
        <div class="flex items-center justify-between gap-3 mt-auto pt-4">
          <div class="flex items-center gap-2 min-w-0 text-label-md font-label-md text-on-surface-variant">
            <span class="w-7 h-7 shrink-0 rounded-full brand-gradient text-white flex items-center justify-center font-bold text-[11px]">${escapeHtml(initials(issue.reporter.name))}</span>
            <span class="truncate">${escapeHtml(issue.reporter.name)}</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">${statusControl}${upvoteControl}</div>
        </div>
      </div>
    </article>`;
}

// --- Feed loading + wiring ---------------------------------------------------

async function fetchFeed(filters = {}) {
  const params = new URLSearchParams();
  if (filters.departmentId) params.set('department_id', filters.departmentId);
  if (filters.status) params.set('status', filters.status);
  if (filters.mine) params.set('mine', 'true');
  const qs = params.toString();
  return apiFetch(`/api/issues${qs ? `?${qs}` : ''}`);
}

function applySearchFilter(issues, term) {
  if (!term) return issues;
  const needle = term.trim().toLowerCase();
  if (!needle) return issues;
  return issues.filter((issue) =>
    [issue.title, issue.description, issue.building, issue.area_room, issue.reporter.name]
      .join(' ')
      .toLowerCase()
      .includes(needle)
  );
}

/**
 * Wires up the feed list, department filter, search box, and (if present)
 * the "Report an Issue" submission form on whichever of these element ids
 * exist in the current page:
 *
 *   #issues-feed-list        (required -- nothing renders without it)
 *   #issues-feed-empty       optional empty-state element to toggle
 *   #department-filter       optional <select>, populated from the API
 *   #department-scope-label  optional read-only label (department_admin)
 *   #search-input            optional text filter (client-side only)
 *   #report-form             optional submission form -- see wireReportForm
 *
 * Missing ids are silently skipped so the same function works whether a
 * page has the full Reports layout or only a subset of it.
 */
async function initIssuesFeed(user) {
  const listEl = document.getElementById('issues-feed-list');
  if (!listEl) return null;

  // initIssuesFeed can be called again later (e.g. to refresh the feed
  // after submitting a new report) -- guard the one-time wiring below
  // with this flag so a second call doesn't attach a second set of
  // event listeners to the same persistent listEl (which would fire
  // every upvote/status-change request twice, three times, etc.). Use
  // the returned render() function to refresh instead of calling this
  // again.
  if (listEl.dataset.wired === 'true') {
    await listEl._univpulseRender?.();
    return listEl._univpulseRender;
  }
  listEl.dataset.wired = 'true';

  const emptyEl = document.getElementById('issues-feed-empty');
  const statusFilter = document.getElementById('status-filter');
  // data-feed-scope="mine" on the list = only the signed-in user's own
  // reports (personal dashboard) instead of the campus-wide feed.
  const mineOnly = listEl.dataset.feedScope === 'mine';
  const searchInput = document.getElementById('search-input');
  const departmentFilter = document.getElementById('department-filter');
  const departmentScopeLabel = document.getElementById('department-scope-label');

  let currentIssues = [];

  async function render() {
    const filters = {};
    if (departmentFilter && departmentFilter.value) filters.departmentId = departmentFilter.value;
    if (statusFilter && statusFilter.value) filters.status = statusFilter.value;
    if (mineOnly) filters.mine = true;

    listEl.innerHTML = `<div class="col-span-full flex items-center justify-center gap-2 py-20 text-on-surface-variant text-body-sm font-body-sm">
      <span class="material-symbols-outlined text-[22px] text-secondary animate-spin">progress_activity</span>Loading reports&hellip;
    </div>`;

    try {
      currentIssues = await fetchFeed(filters);
    } catch (err) {
      listEl.innerHTML = `<div class="col-span-full text-center py-16 text-error text-body-sm font-body-sm">${escapeHtml(err.message)}</div>`;
      return;
    }
    // Lets a page derive extra UI (e.g. the dashboard's stat tiles) from the
    // same data without a second request.
    listEl.dispatchEvent(new CustomEvent('univpulse:feed-loaded', { detail: { issues: currentIssues } }));

    const visible = applySearchFilter(currentIssues, searchInput ? searchInput.value : '');
    if (visible.length === 0) {
      listEl.innerHTML = '';
      if (emptyEl) emptyEl.classList.remove('hidden');
      return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');
    listEl.innerHTML = visible.map((issue) => renderIssueCard(issue, user)).join('');
  }

  // Department filter: student/faculty/super_admin get a real dropdown;
  // administrator is scoped server-side to their own department no matter
  // what, so show a read-only label instead of a filter that couldn't
  // change anything.
  if (departmentFilter) {
    if (user.role === 'administrator') {
      departmentFilter.classList.add('hidden');
    } else {
      try {
        const departments = await loadDepartments();
        departmentFilter.innerHTML =
          '<option value="">All Departments</option>' +
          departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
      } catch {
        /* filter just stays on "All Departments" if this fails */
      }
      departmentFilter.addEventListener('change', render);
    }
  }

  if (departmentScopeLabel && user.role === 'administrator') {
    try {
      const departments = await loadDepartments();
      const mine = departments.find((d) => d.id === user.department_id);
      departmentScopeLabel.textContent = mine ? mine.name : 'Your department';
      departmentScopeLabel.classList.remove('hidden');
    } catch {
      /* label just stays hidden if this fails */
    }
  }

  if (searchInput) searchInput.addEventListener('input', () => render());
  if (statusFilter) statusFilter.addEventListener('change', render);

  // Event delegation for upvote + status-change, since cards are
  // re-rendered wholesale on every render() call.
  listEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-upvote-btn]');
    if (!btn) return;
    const issueId = btn.dataset.issueId;
    const alreadyUpvoted = btn.dataset.upvoted === 'true';
    btn.disabled = true;
    try {
      await apiFetch(`/api/issues/${issueId}/upvote`, { method: alreadyUpvoted ? 'DELETE' : 'POST' });
      await render();
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
    }
  });

  listEl.addEventListener('change', async (event) => {
    const select = event.target.closest('[data-status-select]');
    if (!select) return;
    const issueId = select.dataset.issueId;
    const newStatus = select.value;
    select.disabled = true;
    try {
      await apiFetch(`/api/issues/${issueId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: newStatus }),
      });
      await render();
    } catch (err) {
      alert(err.message);
      select.disabled = false;
    }
  });

  listEl._univpulseRender = render; // exposed so a re-entrant call above can reuse it
  await render();
  return render;
}

// --- "Report an Issue" submission form ---------------------------------------

/**
 * Wires the submission form if the page has one. Expected element ids
 * inside the form:
 *   #report-form, #report-category, #report-department-override,
 *   #report-title, #report-description, #report-building, #report-floor,
 *   #report-area-room, #report-photo, #report-submit, #report-error
 */
async function wireReportForm(onCreated) {
  const form = document.getElementById('report-form');
  if (!form) return;

  const categorySelect = document.getElementById('report-category');
  const departmentSelect = document.getElementById('report-department-override');
  const errorEl = document.getElementById('report-error');
  const submitBtn = document.getElementById('report-submit');

  try {
    const [categories, departments] = await Promise.all([loadCategories(), loadDepartments()]);
    if (categorySelect) {
      categorySelect.innerHTML =
        '<option value="" disabled selected>Select category&hellip;</option>' +
        categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
    if (departmentSelect) {
      departmentSelect.innerHTML =
        '<option value="">Auto-route (recommended)</option>' +
        departments.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
    }
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = `Couldn't load categories/departments: ${err.message}`;
      errorEl.classList.remove('hidden');
    }
  }

  const photo = wirePhotoPicker(document.getElementById('report-photo'), errorEl);
  const successEl = ensureReportSuccessEl(form);

  function showError(message) {
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.classList.remove('hidden');
    } else {
      alert(message);
    }
  }

  function showSuccess(message) {
    successEl.textContent = message;
    successEl.classList.remove('hidden');
    clearTimeout(successEl._hideTimer);
    successEl._hideTimer = setTimeout(() => successEl.classList.add('hidden'), 6000);
  }

  function setBusy(busy, label) {
    if (!submitBtn) return;
    submitBtn.disabled = busy;
    const labelEl = submitBtn.querySelector('span');
    if (labelEl) {
      if (!submitBtn.dataset.idleLabel) submitBtn.dataset.idleLabel = labelEl.textContent;
      labelEl.textContent = busy ? label : submitBtn.dataset.idleLabel;
    }
  }

  function resetForm() {
    form.reset();
    photo.clear();
  }

  // Uploads the selected photo at most once per selection -- if the create
  // call fails afterwards (validation, network, a duplicate 409), retrying
  // reuses the already-uploaded URL instead of storing the file again.
  async function uploadPhotoIfAny() {
    const file = photo.file();
    if (!file) return null;
    if (photo.uploadedUrl()) return photo.uploadedUrl();
    setBusy(true, 'Uploading photo…');
    const formData = new FormData();
    formData.append('photo', file);
    const result = await apiFetch('/api/uploads', { method: 'POST', body: formData });
    photo.setUploadedUrl(result.url);
    return result.url;
  }

  // Duplicate prompt -> reporter chose "upvote the existing one instead".
  async function upvoteInstead(issueId, payload) {
    setBusy(true, 'Endorsing…');
    await apiFetch(`/api/issues/${issueId}/upvote`, {
      method: 'POST',
      body: JSON.stringify({
        duplicate_of: { title: payload.title, description: payload.description, area_room: payload.area_room },
      }),
    });
    resetForm();
    showSuccess('Thanks! You endorsed the existing report instead of filing a duplicate.');
    if (onCreated) await onCreated();
  }

  async function createIssue(payload, confirmNotDuplicate) {
    const photoUrl = await uploadPhotoIfAny();
    setBusy(true, 'Submitting…');
    const body = { ...payload };
    if (photoUrl) body.photo_url = photoUrl;
    if (confirmNotDuplicate) body.confirm_not_duplicate = true;
    await apiFetch('/api/issues', { method: 'POST', body: JSON.stringify(body) });
    resetForm();
    showSuccess('Report submitted and routed to the department.');
    if (onCreated) await onCreated();
  }

  // Shows the candidates and acts on the reporter's choice. Returns once the
  // flow is finished (submitted, upvoted, or cancelled).
  async function resolveDuplicates(duplicates, payload) {
    const choice = await showDuplicateDialog(duplicates);
    if (choice.action === 'upvote') {
      await upvoteInstead(choice.issueId, payload);
    } else if (choice.action === 'dismiss') {
      // Reporter has already endorsed the match -- nothing to file.
      resetForm();
      showSuccess("No new report filed — you've already endorsed the existing one.");
    } else if (choice.action === 'new') {
      await createIssue(payload, true);
    }
    // 'cancel': leave the form filled in so they can edit and retry.
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errorEl) errorEl.classList.add('hidden');
    successEl.classList.add('hidden');

    const payload = {
      category_id: categorySelect.value,
      title: document.getElementById('report-title').value.trim(),
      description: document.getElementById('report-description').value.trim(),
      building: document.getElementById('report-building').value.trim(),
      floor: document.getElementById('report-floor').value.trim(),
      area_room: document.getElementById('report-area-room').value.trim(),
    };
    if (departmentSelect && departmentSelect.value) payload.department_id = departmentSelect.value;

    try {
      // 1. Duplicate check first -- before uploading anything, so a reporter
      //    who ends up endorsing an existing issue never uploads a photo.
      setBusy(true, 'Checking for duplicates…');
      const { duplicates } = await apiFetch('/api/issues/check-duplicates', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (duplicates.length) {
        await resolveDuplicates(duplicates, payload);
      } else {
        await createIssue(payload, false);
      }
    } catch (err) {
      // Someone filed a matching report between our check and our create --
      // the backend enforces the check too and hands back the candidates.
      if (err.status === 409 && err.data && Array.isArray(err.data.duplicates)) {
        try {
          await resolveDuplicates(err.data.duplicates, payload);
        } catch (innerErr) {
          showError(innerErr.message);
        }
      } else {
        showError(err.message);
      }
    } finally {
      setBusy(false);
    }
  });
}

// --- Photo picker: validation + preview --------------------------------------

const PHOTO_MAX_BYTES = 8 * 1024 * 1024; // matches backend MAX_CONTENT_LENGTH
const PHOTO_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];
const PHOTO_ALLOWED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'heic'];

/**
 * Enhances the plain <input type="file" id="report-photo"> with client-side
 * type/size validation, a thumbnail preview, and a remove button. The
 * backend re-validates everything (extension + magic bytes + size), this
 * just gives instant feedback. Returns a small handle the submit flow uses.
 */
function wirePhotoPicker(input, errorEl) {
  let uploadedUrl = null; // set after a successful upload of the current file
  const noop = { file: () => null, clear() {}, uploadedUrl: () => null, setUploadedUrl() {} };
  if (!input) return noop;

  // Replace the bare native file input with a drag-and-drop zone. The input
  // itself stays in the DOM (inside the label) so keyboard/screen-reader
  // users and the submit flow keep working exactly as before.
  const dropzone = document.createElement('label');
  dropzone.className =
    'group flex flex-col items-center justify-center gap-1 text-center px-4 py-6 rounded-lg border-2 border-dashed border-secondary-fixed-dim bg-secondary-fixed/40 hover:bg-secondary-fixed/70 hover:border-secondary cursor-pointer transition-colors';
  dropzone.innerHTML = `
    <span class="w-11 h-11 rounded-full bg-white shadow-card flex items-center justify-center text-secondary mb-1 transition-transform group-hover:scale-110">
      <span class="material-symbols-outlined">add_a_photo</span>
    </span>
    <span class="text-body-sm font-body-sm font-semibold text-on-surface"><span class="text-secondary">Click to upload</span> or drag a photo here</span>
    <span class="text-label-sm font-label-sm text-outline">PNG, JPEG, WEBP or HEIC &middot; up to 8 MB</span>`;
  input.insertAdjacentElement('beforebegin', dropzone);
  dropzone.appendChild(input);
  input.className = 'sr-only';
  ['dragenter', 'dragover'].forEach((type) =>
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add('!border-secondary', '!bg-secondary-fixed');
    })
  );
  ['dragleave', 'drop'].forEach((type) =>
    dropzone.addEventListener(type, () => dropzone.classList.remove('!border-secondary', '!bg-secondary-fixed'))
  );
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    if (event.dataTransfer && event.dataTransfer.files.length) {
      input.files = event.dataTransfer.files;
      input.dispatchEvent(new Event('change'));
    }
  });

  const preview = document.createElement('div');
  preview.className =
    'hidden flex items-center gap-3 p-2.5 border border-outline-variant rounded-lg bg-surface-container-lowest shadow-card';
  preview.innerHTML = `
    <div class="w-20 h-20 shrink-0 rounded-lg overflow-hidden bg-surface-container border border-outline-variant flex items-center justify-center">
      <img data-photo-img class="w-full h-full object-cover hidden" alt="Selected photo preview">
      <span data-photo-fallback class="material-symbols-outlined text-outline text-[24px] hidden">image</span>
    </div>
    <div class="flex-1 min-w-0">
      <p data-photo-name class="text-body-sm font-body-sm text-on-surface truncate"></p>
      <p data-photo-size class="text-label-sm font-label-sm text-outline"></p>
    </div>
    <button type="button" data-photo-remove class="p-1.5 rounded text-on-surface-variant hover:text-error hover:bg-surface-container transition-colors" title="Remove photo">
      <span class="material-symbols-outlined text-[18px]">close</span>
    </button>`;
  dropzone.insertAdjacentElement('afterend', preview);

  const img = preview.querySelector('[data-photo-img]');
  const fallback = preview.querySelector('[data-photo-fallback]');
  const nameEl = preview.querySelector('[data-photo-name]');
  const sizeEl = preview.querySelector('[data-photo-size]');
  let objectUrl = null;

  function clear() {
    input.value = '';
    uploadedUrl = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    img.removeAttribute('src');
    preview.classList.add('hidden');
    dropzone.classList.remove('hidden');
  }

  function reject(message) {
    clear();
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.classList.remove('hidden');
    } else {
      alert(message);
    }
  }

  input.addEventListener('change', () => {
    uploadedUrl = null;
    const file = input.files && input.files[0];
    if (!file) return clear();

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!PHOTO_ALLOWED_TYPES.includes(file.type) && !PHOTO_ALLOWED_EXTENSIONS.includes(ext)) {
      return reject('Please choose a PNG, JPEG, WEBP or HEIC image.');
    }
    if (file.size > PHOTO_MAX_BYTES) {
      return reject(`That photo is ${(file.size / 1048576).toFixed(1)} MB — the limit is 8 MB.`);
    }
    if (errorEl) errorEl.classList.add('hidden');

    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(file);
    nameEl.textContent = file.name;
    sizeEl.textContent = `${(file.size / 1024).toFixed(0)} KB`;
    // Most browsers can't render HEIC -- fall back to an icon rather than a
    // broken image; the upload itself still works.
    img.onload = () => {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
    };
    img.onerror = () => {
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
    };
    img.src = objectUrl;
    preview.classList.remove('hidden');
    dropzone.classList.add('hidden');
  });

  preview.querySelector('[data-photo-remove]').addEventListener('click', clear);

  return {
    file: () => (input.files && input.files[0]) || null,
    clear,
    uploadedUrl: () => uploadedUrl,
    setUploadedUrl: (url) => {
      uploadedUrl = url;
    },
  };
}

function ensureReportSuccessEl(form) {
  let el = document.getElementById('report-success');
  if (!el) {
    el = document.createElement('p');
    el.id = 'report-success';
    el.className = 'hidden text-body-sm font-body-sm text-[#065F46] bg-[#ECFDF5] border border-[#10B981]/40 rounded px-3 py-2';
    el.setAttribute('role', 'status');
    form.insertAdjacentElement('afterbegin', el);
  }
  return el;
}

// --- Duplicate-detection dialog ------------------------------------------------

/**
 * Shows likely duplicates returned by the backend and resolves with the
 * reporter's decision -- the system never auto-merges or rejects
 * (project report, Module 1):
 *   {action: 'upvote', issueId}  endorse an existing report instead
 *   {action: 'new'}              not the same problem -- file it anyway
 *   {action: 'dismiss'}          already endorsed the match; file nothing
 *   {action: 'cancel'}           go back and edit the form
 */
function showDuplicateDialog(duplicates) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'dup-dialog-title');

    const anyAlreadyEndorsed = duplicates.some((d) => d.issue.upvoted_by_me);

    const items = duplicates
      .map(({ issue, similarity_score }) => {
        const meta = STATUS_META[issue.status];
        const match = Math.round(similarity_score * 100);
        const photoSrc = issue.photo_url ? escapeHtml(photoUrl(issue.photo_url)) : '';
        const action = issue.upvoted_by_me
          ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-secondary bg-secondary-fixed text-on-secondary-fixed text-label-sm font-label-sm">
               <span class="material-symbols-outlined text-[16px]">check</span>Already endorsed
             </span>`
          : `<button type="button" data-dup-upvote="${issue.id}"
               class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary text-on-primary hover:bg-primary-container text-label-md font-label-md transition-colors">
               <span class="material-symbols-outlined text-[16px]">thumb_up</span>Upvote this instead
             </button>`;
        return `
          <li class="border border-outline-variant rounded-lg p-3 flex gap-3">
            ${
              photoSrc
                ? `<img src="${photoSrc}" alt="" class="w-16 h-16 shrink-0 rounded object-cover border border-outline-variant">`
                : ''
            }
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap mb-1">
                <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-label-sm font-label-sm" style="background:${meta.bg};color:${meta.text}">
                  <span class="w-1.5 h-1.5 rounded-full" style="background:${meta.dot}"></span>${meta.label}
                </span>
                <span class="text-label-sm font-label-sm text-outline">${match}% match</span>
                <span class="text-label-sm font-label-sm text-outline">&bull; ${issue.upvote_count} upvote${issue.upvote_count === 1 ? '' : 's'}</span>
                <span class="text-label-sm font-label-sm text-outline">&bull; ${timeAgo(issue.created_at)}</span>
              </div>
              <p class="text-title-md font-title-md text-primary">${escapeHtml(issue.title)}</p>
              <p class="text-body-sm font-body-sm text-on-surface-variant mt-0.5 line-clamp-2">${escapeHtml(issue.description)}</p>
              <p class="text-label-sm font-label-sm text-outline mt-1 flex items-center gap-1">
                <span class="material-symbols-outlined text-[14px]">location_on</span>
                ${escapeHtml(issue.building)} &bull; Floor ${escapeHtml(issue.floor)}, ${escapeHtml(issue.area_room)}
              </p>
              <div class="mt-2">${action}</div>
            </div>
          </li>`;
      })
      .join('');

    overlay.innerHTML = `
      <div class="bg-surface-container-lowest rounded-lg shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div class="p-5 border-b border-outline-variant">
          <h2 id="dup-dialog-title" class="text-headline-sm font-headline-sm text-primary flex items-center gap-2">
            <span class="material-symbols-outlined text-[22px] text-[#F59E0B]">content_copy</span>
            This may already be reported
          </h2>
          <p class="text-body-sm font-body-sm text-on-surface-variant mt-1">
            ${duplicates.length === 1 ? 'An open report at the same location looks' : `${duplicates.length} open reports at the same location look`} similar to yours.
            Upvoting an existing report raises its priority faster than filing a new one.
          </p>
        </div>
        <ul class="p-5 flex flex-col gap-3 overflow-y-auto">${items}</ul>
        <div class="p-4 border-t border-outline-variant flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" data-dup-cancel class="px-3 py-2 rounded text-label-md font-label-md text-on-surface-variant hover:bg-surface-container transition-colors">Back to edit</button>
          ${
            anyAlreadyEndorsed
              ? `<button type="button" data-dup-dismiss class="px-3 py-2 rounded border border-outline-variant text-label-md font-label-md text-on-surface hover:bg-surface-container transition-colors">Don't file — it's already reported</button>`
              : ''
          }
          <button type="button" data-dup-new class="px-3 py-2 rounded border border-outline-variant text-label-md font-label-md text-on-surface hover:bg-surface-container transition-colors">Not the same — submit as new</button>
        </div>
      </div>`;

    function close(result) {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    }
    function onKey(event) {
      if (event.key === 'Escape') close({ action: 'cancel' });
    }

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) return close({ action: 'cancel' });
      const upvoteBtn = event.target.closest('[data-dup-upvote]');
      if (upvoteBtn) return close({ action: 'upvote', issueId: upvoteBtn.dataset.dupUpvote });
      if (event.target.closest('[data-dup-new]')) return close({ action: 'new' });
      if (event.target.closest('[data-dup-dismiss]')) return close({ action: 'dismiss' });
      if (event.target.closest('[data-dup-cancel]')) return close({ action: 'cancel' });
    });
    document.addEventListener('keydown', onKey);

    document.body.appendChild(overlay);
    const firstAction = overlay.querySelector('[data-dup-upvote], [data-dup-new]');
    if (firstAction) firstAction.focus();
  });
}

// --- Header: account menu + notifications -----------------------------------
// Attaches to whatever button already carries title="Account" / title=
// "Notifications" in the page's header markup, so no per-page HTML changes
// are needed beyond removing the old dev-only role switcher.

const ROLE_LABELS = {
  student: 'Student',
  faculty: 'Faculty',
  administrator: 'Department Admin',
  super_admin: 'Super Admin',
};

function dashboardPathFor(role) {
  return {
    student: '../student_faculty/student_faculty.html',
    faculty: '../student_faculty/student_faculty.html',
    administrator: '../department_admin/department_admin.html',
    super_admin: '../super_admin/super_admin.html',
  }[role];
}

const NAV_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', icon: 'space_dashboard' },
  { key: 'reports', label: 'Reports', icon: 'view_agenda', href: '../reports/reports.html' },
  { key: 'analytics', label: 'Analytics', icon: 'insights', href: '../analytics/analytics.html' },
];

function currentPageKey() {
  const path = window.location.pathname;
  if (path.includes('/analytics/')) return 'analytics';
  if (path.includes('/reports/')) return 'reports';
  return 'dashboard';
}

// Renders the shared header + footer into <header id="app-header"> and
// <footer id="app-footer">, so branding/nav live in one place instead of a
// copy per page. Must run before wireNotifications/wireAccountMenu, which
// attach to the [title="Notifications"]/[title="Account"] buttons made here.
function renderShell(user) {
  const header = document.getElementById('app-header');
  const active = currentPageKey();
  const items = NAV_ITEMS.map((item) => ({ ...item, href: item.href || dashboardPathFor(user.role) }));

  if (header) {
    const desktopLinks = items
      .map(
        (item) => `<a href="${item.href}" ${item.key === active ? 'aria-current="page"' : ''}
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-label-md font-label-md font-semibold transition-colors ${
            item.key === active ? 'bg-white text-secondary shadow-card' : 'text-on-surface-variant hover:text-primary'
          }"><span class="material-symbols-outlined text-[18px]">${item.icon}</span>${item.label}</a>`
      )
      .join('');
    const mobileLinks = items
      .map(
        (item) => `<a href="${item.href}" class="flex items-center gap-3 px-3 py-2.5 rounded-lg text-body-md font-body-md font-semibold ${
          item.key === active ? 'bg-secondary-fixed text-on-secondary-fixed' : 'text-on-surface hover:bg-surface-container-low'
        }"><span class="material-symbols-outlined">${item.icon}</span>${item.label}</a>`
      )
      .join('');

    header.className = 'sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-outline-variant';
    header.innerHTML = `
      <div class="relative max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <a href="${dashboardPathFor(user.role)}" class="flex items-center gap-2.5 min-w-0" aria-label="Civic Issue Reporter home">
          <span class="w-9 h-9 shrink-0 rounded-lg brand-gradient text-white flex items-center justify-center shadow-lift">
            <span class="material-symbols-outlined icon-fill text-[20px]">campaign</span>
          </span>
          <span class="leading-tight min-w-0">
            <span class="block font-headline text-[1.05rem] font-extrabold text-primary tracking-tight truncate">Civic Issue Reporter</span>
            <span class="hidden sm:block text-label-sm font-label-sm text-outline">Report it. Track it. Get it fixed.</span>
          </span>
        </a>
        <nav class="hidden md:flex items-center gap-1 p-1 rounded-full bg-surface-container" aria-label="Primary">${desktopLinks}</nav>
        <div class="flex items-center gap-1.5">
          <span id="header-role-chip" class="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-accent-soft text-on-secondary-fixed text-label-sm font-label-sm font-semibold max-w-[14rem] truncate">
            <span class="material-symbols-outlined text-[14px]">${user.role === 'super_admin' ? 'shield_person' : user.role === 'administrator' ? 'apartment' : 'school'}</span>
            <span data-role-text>${ROLE_LABELS[user.role] || escapeHtml(user.role)}</span>
          </span>
          <button type="button" title="Notifications" aria-label="Notifications" class="relative w-10 h-10 rounded-full flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors">
            <span class="material-symbols-outlined">notifications</span>
          </button>
          <button type="button" title="Account" aria-label="Account" class="w-10 h-10 rounded-full flex items-center justify-center hover:ring-4 hover:ring-secondary-fixed transition-shadow">
            <span class="w-8 h-8 rounded-full brand-gradient text-white text-[12px] font-bold flex items-center justify-center">${escapeHtml(initials(user.name))}</span>
          </button>
          <button type="button" data-mobile-nav-toggle aria-label="Open menu" aria-expanded="false" class="md:hidden w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container">
            <span class="material-symbols-outlined">menu</span>
          </button>
        </div>
      </div>
      <nav data-mobile-nav class="hidden md:hidden border-t border-outline-variant bg-white px-4 py-3 flex-col gap-1" aria-label="Primary mobile">${mobileLinks}</nav>`;

    const toggle = header.querySelector('[data-mobile-nav-toggle]');
    const mobileNav = header.querySelector('[data-mobile-nav]');
    toggle.addEventListener('click', () => {
      const open = mobileNav.classList.toggle('hidden') === false;
      mobileNav.classList.toggle('flex', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.querySelector('span').textContent = open ? 'close' : 'menu';
    });

    // Department admins: show *which* department in the chip.
    if (user.role === 'administrator' && user.department_id) {
      loadDepartments()
        .then((departments) => {
          const dept = departments.find((d) => d.id === user.department_id);
          if (dept) header.querySelector('[data-role-text]').textContent = dept.name;
        })
        .catch(() => {});
    }
  }

  const footer = document.getElementById('app-footer');
  if (footer) {
    footer.className = 'mt-auto border-t border-outline-variant bg-white';
    footer.innerHTML = `
      <div class="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-body-sm font-body-sm text-on-surface-variant">
        <div class="flex items-center gap-2">
          <span class="w-6 h-6 rounded-md brand-gradient text-white flex items-center justify-center"><span class="material-symbols-outlined icon-fill text-[14px]">campaign</span></span>
          <span class="font-headline font-bold text-primary">Civic Issue Reporter</span>
        </div>
        <p class="text-center">&copy; ${new Date().getFullYear()} &middot; UCS503 Course Project &middot; Thapar Institute of Engineering &amp; Technology</p>
      </div>`;
  }
}

// Account button -> profile panel: who you are, plus (for reporters) a
// summary of your own reports, loaded when the panel is opened.
function wireAccountMenu(user) {
  const accountBtn = document.querySelector('[title="Account"]');
  if (!accountBtn) return;
  const isReporter = user.role === 'student' || user.role === 'faculty';

  const menu = document.createElement('div');
  menu.className =
    'hidden absolute right-4 top-[4.25rem] z-50 w-80 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-lift overflow-hidden text-body-sm font-body-sm rise-in';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Profile');
  menu.innerHTML = `
    <div class="hero p-4 flex items-center gap-3">
      <span class="w-12 h-12 shrink-0 rounded-full bg-white/20 ring-2 ring-white/40 text-white flex items-center justify-center font-bold text-base">${escapeHtml(initials(user.name))}</span>
      <div class="min-w-0">
        <p class="font-headline font-bold text-white truncate">${escapeHtml(user.name)}</p>
        <p class="text-white/80 text-label-sm truncate">${escapeHtml(user.email)}</p>
        <span class="inline-block mt-1.5 px-2 py-0.5 rounded-full bg-white/20 text-label-sm text-white font-semibold">${ROLE_LABELS[user.role] || escapeHtml(user.role)}</span>
        <span data-profile-dept class="hidden mt-1.5 ml-1 px-2 py-0.5 rounded-full bg-white/20 text-label-sm text-white"></span>
      </div>
    </div>
    ${
      isReporter
        ? `<div class="p-4 border-b border-outline-variant">
             <p class="text-label-sm text-outline uppercase tracking-wide mb-2">Your reports</p>
             <div data-profile-stats class="grid grid-cols-3 gap-2 text-center">
               <div class="col-span-3 text-outline">Loading&hellip;</div>
             </div>
           </div>`
        : ''
    }
    <div class="p-2">
      <a href="${dashboardPathFor(user.role)}" class="w-full text-left px-2 py-1.5 rounded hover:bg-surface-container text-on-surface flex items-center gap-1.5">
        <span class="material-symbols-outlined text-[18px]">dashboard</span>${isReporter ? 'My dashboard' : 'Dashboard'}
      </a>
      <a href="../analytics/analytics.html" class="w-full text-left px-2 py-1.5 rounded hover:bg-surface-container text-on-surface flex items-center gap-1.5">
        <span class="material-symbols-outlined text-[18px]">bar_chart</span>Analytics
      </a>
      <button type="button" data-logout class="w-full text-left px-2 py-1.5 rounded hover:bg-surface-container text-error font-medium flex items-center gap-1.5">
        <span class="material-symbols-outlined text-[18px]">logout</span>Log out
      </button>
    </div>`;
  accountBtn.insertAdjacentElement('afterend', menu);

  if (user.department_id) {
    loadDepartments()
      .then((departments) => {
        const dept = departments.find((d) => d.id === user.department_id);
        const el = menu.querySelector('[data-profile-dept]');
        if (dept && el) {
          el.textContent = dept.name;
          el.classList.remove('hidden');
          el.classList.add('inline-block');
        }
      })
      .catch(() => {});
  }

  async function loadStats() {
    const el = menu.querySelector('[data-profile-stats]');
    if (!el) return;
    try {
      const mine = await fetchFeed({ mine: true });
      const open = mine.filter((i) => i.status !== 'finished').length;
      const upvotes = mine.reduce((sum, i) => sum + i.upvote_count, 0);
      const tile = (value, label) => `
        <div class="rounded-lg bg-surface-container-low py-2.5">
          <p class="text-headline-sm font-headline-sm text-gradient">${value}</p>
          <p class="text-label-sm text-outline">${label}</p>
        </div>`;
      el.innerHTML = tile(mine.length, 'Filed') + tile(open, 'Open') + tile(upvotes, 'Upvotes');
    } catch {
      el.innerHTML = '<div class="col-span-3 text-outline">Couldn\'t load stats.</div>';
    }
  }

  accountBtn.setAttribute('aria-haspopup', 'dialog');
  accountBtn.addEventListener('click', () => {
    const opening = menu.classList.contains('hidden');
    menu.classList.toggle('hidden');
    if (opening) loadStats();
  });
  menu.querySelector('[data-logout]').addEventListener('click', logout);
  // contains(), not ===: the click usually lands on the icon <span> inside
  // the button, and a strict target check closed the menu in the same
  // click that opened it.
  document.addEventListener('click', (event) => {
    if (!menu.contains(event.target) && !accountBtn.contains(event.target)) menu.classList.add('hidden');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') menu.classList.add('hidden');
  });
}

// --- Notifications ------------------------------------------------------------
// The report's "closed feedback loop": four event types (status change,
// upvote/duplicate activity, new report, escalation) delivered by polling,
// not WebSockets. The client polls the tiny GET /api/notifications/summary
// and only fetches the list when something changed or the panel is open.
// Polling slows down while the tab is hidden and resumes instantly when it
// comes back; other open tabs are told about read/clear actions so badges
// stay in sync.

const NOTIF_POLL_VISIBLE_MS = 15000;
const NOTIF_POLL_HIDDEN_MS = 60000;
const NOTIF_DESKTOP_PREF_KEY = 'univpulse_desktop_alerts';

function notificationVisual(n) {
  if (n.type === 'status_change') {
    const done = n.issue && n.issue.status === 'finished' && /resolved|Finished/.test(n.message);
    return done
      ? { icon: 'task_alt', label: 'Resolved', fg: '#065F46', bg: '#ECFDF5' }
      : { icon: 'sync_alt', label: 'Status update', fg: '#92400E', bg: '#FFFBEB' };
  }
  if (n.type === 'upvote_activity') {
    return /^Someone else reported/.test(n.message)
      ? { icon: 'content_copy', label: 'Duplicate', fg: '#5B21B6', bg: '#F5F3FF' }
      : { icon: 'thumb_up', label: 'Upvotes', fg: '#1D4ED8', bg: '#EFF6FF' };
  }
  if (n.type === 'new_report') return { icon: 'add_alert', label: 'New report', fg: '#9F1239', bg: '#FFF1F2' };
  if (n.type === 'escalation') return { icon: 'local_fire_department', label: 'Escalation', fg: '#FFFFFF', bg: '#DC2626' };
  return { icon: 'notifications', label: 'Update', fg: '#334155', bg: '#F1F5F9' };
}

function readPref(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode etc. -- the preference just won't stick */
  }
}

// Small transient messages (bottom-right on desktop, bottom on phones).
function toastContainer() {
  let el = document.getElementById('univpulse-toasts');
  if (!el) {
    el = document.createElement('div');
    el.id = 'univpulse-toasts';
    el.setAttribute('aria-live', 'polite');
    el.className = 'fixed z-[70] bottom-4 right-4 left-4 sm:left-auto flex flex-col gap-2 items-stretch sm:items-end pointer-events-none';
    document.body.appendChild(el);
  }
  return el;
}

function showToast({ icon = 'notifications', iconFg = '#c8102e', iconBg = '#FFF1F2', title, body, onClick, timeout = 7000 }) {
  const toast = document.createElement('div');
  toast.className =
    'toast-in pointer-events-auto w-full sm:w-96 bg-white border border-outline-variant rounded-xl shadow-lift p-3 flex gap-3 items-start text-body-sm font-body-sm';
  toast.innerHTML = `
    <span class="w-9 h-9 shrink-0 rounded-full flex items-center justify-center" style="background:${iconBg};color:${iconFg}">
      <span class="material-symbols-outlined icon-fill text-[20px]">${icon}</span>
    </span>
    <button type="button" data-toast-open class="flex-1 min-w-0 text-left">
      ${title ? `<span class="block font-semibold text-primary">${escapeHtml(title)}</span>` : ''}
      <span class="block text-on-surface-variant line-clamp-3">${escapeHtml(body)}</span>
    </button>
    <button type="button" data-toast-close aria-label="Dismiss" class="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-outline hover:bg-surface-container">
      <span class="material-symbols-outlined text-[18px]">close</span>
    </button>`;
  const remove = () => {
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 200);
  };
  toast.querySelector('[data-toast-close]').addEventListener('click', remove);
  toast.querySelector('[data-toast-open]').addEventListener('click', () => {
    remove();
    if (onClick) onClick();
  });
  let timer = setTimeout(remove, timeout);
  toast.addEventListener('mouseenter', () => clearTimeout(timer));
  toast.addEventListener('mouseleave', () => (timer = setTimeout(remove, 2500)));
  const container = toastContainer();
  container.appendChild(toast);
  while (container.children.length > 3) container.firstElementChild.remove();
}

// Scrolls to and briefly highlights an issue card if it's in the current
// page's feed. Returns false if the card isn't on this page.
function highlightIssueCard(issueId) {
  const card = document.querySelector(`[data-report-id="${CSS.escape(issueId)}"]`);
  if (!card) return false;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('issue-highlight');
  void card.offsetWidth; // restart the animation
  card.classList.add('issue-highlight');
  setTimeout(() => card.classList.remove('issue-highlight'), 2600);
  return true;
}

// Issue detail dialog, opened from a notification (or a #issue=<id> link):
// the issue itself plus its status timeline, with the one action that
// matters to the viewer -- admins can advance the status right here.
async function openIssueDetail(issueId) {
  const auth = getAuth();
  const user = auth && auth.user;
  if (!user) return;
  document.getElementById('issue-detail-dialog')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'issue-detail-dialog';
  overlay.className = 'fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center sm:p-4';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'issue-detail-title');
  overlay.innerHTML = `
    <div class="rise-in bg-surface-container-lowest w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden">
      <div class="flex items-center justify-center gap-2 py-16 text-on-surface-variant">
        <span class="material-symbols-outlined text-[22px] text-secondary animate-spin">progress_activity</span>Loading issue&hellip;
      </div>
    </div>`;
  const opener = document.activeElement;
  function close() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (opener && opener.focus) opener.focus();
  }
  function onKey(event) {
    if (event.key === 'Escape') close();
  }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.closest('[data-detail-close]')) close();
  });
  document.body.appendChild(overlay);
  const sheet = overlay.firstElementChild;

  let issue;
  let statusRows = [];
  try {
    [issue, statusRows] = await Promise.all([
      apiFetch(`/api/issues/${encodeURIComponent(issueId)}`),
      apiFetch(`/api/issues/${encodeURIComponent(issueId)}/history`).catch(() => []),
    ]);
  } catch (err) {
    sheet.innerHTML = `
      <div class="p-6 text-center">
        <span class="material-symbols-outlined text-[40px] text-outline">search_off</span>
        <p class="mt-2 font-semibold text-primary">This issue isn't available</p>
        <p class="text-body-sm text-on-surface-variant mt-1">${escapeHtml(err.status === 404 ? 'It may have been removed, or it is outside your department.' : err.message)}</p>
        <button type="button" data-detail-close class="mt-4 px-4 py-2 rounded-full bg-primary text-on-primary text-label-md font-label-md">Close</button>
      </div>`;
    return;
  }

  const isAdmin = user.role === 'administrator' || user.role === 'super_admin';
  const visual = categoryVisual(issue.category.name);
  const photoSrc = issue.photo_url ? escapeHtml(photoUrl(issue.photo_url)) : '';
  const reachedAt = {};
  statusRows.forEach((h) => (reachedAt[h.new_status] = h));
  const currentIndex = STATUS_ORDER.indexOf(issue.status);
  const timeline = STATUS_ORDER.map((status, index) => {
    const meta = STATUS_META[status];
    const h = reachedAt[status];
    const reached = index <= currentIndex;
    const when = h ? new Date(h.changed_at) : status === 'reported' ? new Date(issue.created_at) : null;
    return `
      <li class="relative flex gap-3 pb-4 last:pb-0">
        ${index < STATUS_ORDER.length - 1 ? `<span class="absolute left-[11px] top-6 bottom-0 w-0.5" style="background:${index < currentIndex ? meta.dot : '#E2E8F0'}"></span>` : ''}
        <span class="relative w-6 h-6 shrink-0 rounded-full flex items-center justify-center ${reached ? '' : 'border-2 border-outline-variant bg-white'}" style="${reached ? `background:${meta.dot}` : ''}">
          ${reached ? '<span class="material-symbols-outlined text-white text-[14px]">check</span>' : ''}
        </span>
        <div class="min-w-0">
          <p class="font-semibold ${reached ? 'text-primary' : 'text-outline'}">${meta.label}</p>
          <p class="text-label-sm text-outline">${
            when
              ? `${when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${h && h.changed_by ? ` &middot; ${escapeHtml(h.changed_by.name)}` : ''}`
              : 'Not yet'
          }</p>
        </div>
      </li>`;
  }).join('');

  const advance =
    isAdmin && issue.next_status
      ? `<button type="button" data-detail-advance="${issue.next_status}" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-secondary text-white text-label-md font-label-md font-semibold hover:opacity-90 transition-opacity">
           <span class="material-symbols-outlined text-[18px]">arrow_forward</span>Move to ${STATUS_META[issue.next_status].label}
         </button>`
      : '';
  const onThisPage = !!document.querySelector(`[data-report-id="${CSS.escape(issue.id)}"]`);
  const locate = onThisPage
    ? `<button type="button" data-detail-locate class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-outline-variant text-label-md font-label-md font-semibold text-on-surface hover:bg-surface-container">
         <span class="material-symbols-outlined text-[18px]">my_location</span>Show in feed
       </button>`
    : `<a href="../reports/reports.html#issue=${encodeURIComponent(issue.id)}" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-outline-variant text-label-md font-label-md font-semibold text-on-surface hover:bg-surface-container">
         <span class="material-symbols-outlined text-[18px]">open_in_new</span>Open in Reports
       </a>`;

  sheet.innerHTML = `
    <div class="relative h-40 sm:h-48 shrink-0 overflow-hidden">
      ${
        photoSrc
          ? `<img src="${photoSrc}" alt="Photo of: ${escapeHtml(issue.title)}" class="w-full h-full object-cover">`
          : `<div class="w-full h-full bg-gradient-to-br ${visual.gradient} flex items-center justify-center"><span class="material-symbols-outlined icon-fill text-[64px] ${visual.ink} opacity-80">${visual.icon}</span></div>`
      }
      <div class="absolute top-3 left-3 flex gap-1.5 flex-wrap">
        ${statusPill(issue.status, 'bg-white/95 shadow-sm')}
        ${issue.priority === 'high' ? '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-label-sm font-bold bg-red-600 text-white"><span class="material-symbols-outlined icon-fill text-[14px]">local_fire_department</span>High Priority</span>' : ''}
      </div>
      <button type="button" data-detail-close aria-label="Close" class="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center backdrop-blur-sm hover:bg-black/60">
        <span class="material-symbols-outlined text-[20px]">close</span>
      </button>
    </div>
    <div class="p-5 overflow-y-auto">
      <p class="text-label-sm font-semibold uppercase tracking-wider ${visual.ink}">${escapeHtml(issue.category.name)} <span class="text-outline-variant">&bull;</span> <span class="text-outline normal-case tracking-normal font-medium">${escapeHtml(issue.department.name)}</span></p>
      <h2 id="issue-detail-title" class="text-headline-sm font-headline-sm text-primary mt-1 leading-snug">${escapeHtml(issue.title)}</h2>
      <p class="text-body-sm text-on-surface-variant mt-2 leading-relaxed whitespace-pre-line">${escapeHtml(issue.description)}</p>
      <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-body-sm">
        <p class="flex items-start gap-1.5 text-on-surface-variant"><span class="material-symbols-outlined text-[18px] text-secondary">location_on</span><span>${escapeHtml(issue.building)} &middot; Floor ${escapeHtml(issue.floor)} &middot; ${escapeHtml(issue.area_room)}</span></p>
        <p class="flex items-center gap-1.5 text-on-surface-variant"><span class="material-symbols-outlined text-[18px] text-secondary">thumb_up</span>${issue.upvote_count} upvote${issue.upvote_count === 1 ? '' : 's'} &middot; by ${escapeHtml(issue.reporter.name)}</p>
      </div>
      <h3 class="mt-5 mb-3 text-label-sm font-semibold uppercase tracking-wider text-outline">Progress</h3>
      <ol class="text-body-sm">${timeline}</ol>
      <p data-detail-error class="hidden mt-3 text-body-sm text-error"></p>
    </div>
    <div class="p-4 border-t border-outline-variant flex flex-wrap justify-end gap-2">${locate}${advance}</div>`;

  sheet.querySelector('[data-detail-locate]')?.addEventListener('click', () => {
    close();
    highlightIssueCard(issue.id);
  });
  sheet.querySelector('[data-detail-advance]')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      await apiFetch(`/api/issues/${issue.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: btn.dataset.detailAdvance }),
      });
      await document.getElementById('issues-feed-list')?._univpulseRender?.();
      openIssueDetail(issue.id); // re-render with the new timeline
    } catch (err) {
      const errEl = sheet.querySelector('[data-detail-error]');
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      btn.disabled = false;
    }
  });
  sheet.querySelector('[data-detail-close]')?.focus();
}

// Opens/highlights the issue named in a #issue=<id> link (e.g. from the
// "Open in Reports" button or a desktop alert). Called after the feed loads.
function handleIssueHash() {
  const match = /^#issue=([0-9a-f-]{36})$/i.exec(window.location.hash);
  if (!match) return;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  if (!highlightIssueCard(match[1])) openIssueDetail(match[1]);
}

function wireNotifications(user) {
  const bellBtn = document.querySelector('[title="Notifications"]');
  if (!bellBtn) return;

  const state = {
    items: [],
    unread: 0,
    latestAt: undefined, // undefined = never polled; null = no notifications
    filter: 'all',
    loaded: false,
    seenIds: new Set(),
    timer: null,
  };
  const baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('univpulse-notifications') : null;

  bellBtn.setAttribute('aria-haspopup', 'dialog');
  bellBtn.setAttribute('aria-expanded', 'false');
  const badge = document.createElement('span');
  badge.className =
    'hidden absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-error text-white text-[10px] font-bold leading-none flex items-center justify-center ring-2 ring-white';
  bellBtn.appendChild(badge);
  const bellIcon = bellBtn.querySelector('.material-symbols-outlined');

  const panel = document.createElement('div');
  panel.className =
    'hidden absolute right-2 sm:right-4 top-[4.25rem] z-50 bg-surface-container-lowest border border-outline-variant rounded-2xl shadow-lift text-body-sm font-body-sm rise-in flex-col overflow-hidden';
  panel.style.width = 'min(26rem, calc(100vw - 1rem))';
  panel.style.maxHeight = 'min(36rem, calc(100vh - 5.5rem))';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Notifications');
  panel.innerHTML = `
    <div class="px-4 pt-4 pb-2 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <h2 class="font-headline font-bold text-primary text-[1.05rem]">Notifications</h2>
        <span data-notif-count class="hidden px-2 py-0.5 rounded-full bg-secondary text-white text-label-sm font-bold"></span>
      </div>
      <button type="button" data-notif-readall class="px-2.5 py-1 rounded-full text-label-md font-label-md font-semibold text-secondary hover:bg-secondary-fixed disabled:opacity-40 disabled:hover:bg-transparent">Mark all read</button>
    </div>
    <div class="px-4 pb-2 flex gap-1.5" role="tablist">
      <button type="button" role="tab" data-notif-filter="all" class="px-3 py-1 rounded-full text-label-md font-label-md font-semibold">All</button>
      <button type="button" role="tab" data-notif-filter="unread" class="px-3 py-1 rounded-full text-label-md font-label-md font-semibold">Unread</button>
    </div>
    <div data-notif-list class="flex-1 overflow-y-auto overscroll-contain border-t border-outline-variant"></div>
    <div class="px-3 py-2 border-t border-outline-variant flex items-center justify-between gap-2 bg-surface-container-low">
      <button type="button" data-notif-desktop class="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-label-sm font-label-sm text-on-surface-variant hover:bg-surface-container"></button>
      <button type="button" data-notif-clear class="px-2 py-1 rounded-full text-label-sm font-label-sm text-on-surface-variant hover:bg-surface-container">Clear read</button>
    </div>`;
  bellBtn.insertAdjacentElement('afterend', panel);

  const listEl = panel.querySelector('[data-notif-list]');
  const countEl = panel.querySelector('[data-notif-count]');
  const readAllBtn = panel.querySelector('[data-notif-readall]');
  const desktopBtn = panel.querySelector('[data-notif-desktop]');
  const isOpen = () => !panel.classList.contains('hidden');

  function desktopEnabled() {
    return 'Notification' in window && window.Notification.permission === 'granted' && readPref(NOTIF_DESKTOP_PREF_KEY) === 'on';
  }

  function renderDesktopToggle() {
    if (!('Notification' in window)) {
      desktopBtn.classList.add('invisible');
      return;
    }
    const denied = window.Notification.permission === 'denied';
    const on = desktopEnabled();
    desktopBtn.disabled = denied;
    desktopBtn.title = denied ? 'Desktop alerts are blocked in your browser settings' : '';
    desktopBtn.innerHTML = `<span class="material-symbols-outlined text-[16px] ${on ? 'icon-fill text-secondary' : ''}">${on ? 'notifications_active' : 'notifications_off'}</span>Desktop alerts: ${denied ? 'blocked' : on ? 'on' : 'off'}`;
  }

  function renderBadge() {
    const n = state.unread;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.classList.toggle('hidden', n === 0);
    bellBtn.setAttribute('aria-label', n ? `Notifications, ${n} unread` : 'Notifications');
    if (bellIcon) bellIcon.classList.toggle('icon-fill', n > 0);
    countEl.textContent = `${n} new`;
    countEl.classList.toggle('hidden', n === 0);
    readAllBtn.disabled = n === 0;
    document.title = n ? `(${n > 99 ? '99+' : n}) ${baseTitle}` : baseTitle;
  }

  function dayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return 'Earlier';
  }

  function renderItem(n) {
    const v = notificationVisual(n);
    const issueMeta = n.issue
      ? `<span class="inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full" style="background:${STATUS_META[n.issue.status].dot}"></span>${STATUS_META[n.issue.status].label}</span>`
      : '';
    return `
      <div data-notif-row="${n.id}" class="group relative flex gap-3 px-4 py-3 border-b border-outline-variant/60 last:border-b-0 transition-colors ${n.read_status ? 'hover:bg-surface-container-low' : 'bg-secondary-fixed/40 hover:bg-secondary-fixed/60'}">
        <span class="w-9 h-9 shrink-0 rounded-full flex items-center justify-center" style="background:${v.bg};color:${v.fg}">
          <span class="material-symbols-outlined icon-fill text-[19px]">${v.icon}</span>
        </span>
        <button type="button" data-notif-open class="flex-1 min-w-0 text-left">
          <span class="block text-on-surface leading-snug ${n.read_status ? '' : 'font-semibold'}">${escapeHtml(n.message)}</span>
          <span class="mt-1 flex items-center gap-2 flex-wrap text-label-sm text-outline">
            <span class="font-semibold" style="color:${v.fg === '#FFFFFF' ? v.bg : v.fg}">${v.label}</span>
            <span>&middot;</span><span title="${escapeHtml(new Date(n.created_at).toLocaleString())}">${timeAgo(n.created_at)}</span>
            ${issueMeta ? `<span>&middot;</span>${issueMeta}` : ''}
          </span>
        </button>
        <div class="flex flex-col items-center gap-1 shrink-0">
          ${n.read_status ? '<span class="w-2 h-2 mt-1"></span>' : '<span class="w-2 h-2 mt-1 rounded-full bg-secondary" aria-label="Unread"></span>'}
          <div class="flex flex-col sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
            <button type="button" data-notif-toggle title="${n.read_status ? 'Mark as unread' : 'Mark as read'}" aria-label="${n.read_status ? 'Mark as unread' : 'Mark as read'}" class="w-7 h-7 rounded-full flex items-center justify-center text-outline hover:text-primary hover:bg-surface-container">
              <span class="material-symbols-outlined text-[17px]">${n.read_status ? 'mark_email_unread' : 'drafts'}</span>
            </button>
            <button type="button" data-notif-delete title="Dismiss" aria-label="Dismiss" class="w-7 h-7 rounded-full flex items-center justify-center text-outline hover:text-error hover:bg-surface-container">
              <span class="material-symbols-outlined text-[17px]">close</span>
            </button>
          </div>
        </div>
      </div>`;
  }

  function renderList() {
    panel.querySelectorAll('[data-notif-filter]').forEach((btn) => {
      const active = btn.dataset.notifFilter === state.filter;
      btn.setAttribute('aria-selected', String(active));
      btn.className = `px-3 py-1 rounded-full text-label-md font-label-md font-semibold transition-colors ${
        active ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container'
      }`;
    });
    if (!state.loaded) {
      listEl.innerHTML = `<div class="flex items-center justify-center gap-2 py-12 text-on-surface-variant"><span class="material-symbols-outlined text-[20px] text-secondary animate-spin">progress_activity</span>Loading&hellip;</div>`;
      return;
    }
    const items = state.filter === 'unread' ? state.items.filter((n) => !n.read_status) : state.items;
    if (!items.length) {
      const hint = {
        student: 'You\'ll hear here when your reports change status, get upvotes, or are escalated.',
        faculty: 'You\'ll hear here when your reports change status, get upvotes, or are escalated.',
        administrator: 'New reports routed to your department and escalations will show up here.',
        super_admin: 'Escalations across every department will show up here.',
      }[user.role];
      listEl.innerHTML = `
        <div class="px-6 py-12 text-center">
          <span class="material-symbols-outlined text-[40px] text-outline-variant">${state.filter === 'unread' ? 'mark_email_read' : 'notifications_none'}</span>
          <p class="mt-2 font-semibold text-on-surface">${state.filter === 'unread' ? 'You\'re all caught up' : 'No notifications yet'}</p>
          <p class="mt-1 text-on-surface-variant">${hint || ''}</p>
        </div>`;
      return;
    }
    let lastGroup = null;
    listEl.innerHTML = items
      .map((n) => {
        const group = dayLabel(n.created_at);
        const heading =
          group !== lastGroup
            ? `<p class="sticky top-0 z-10 px-4 py-1.5 bg-surface-container-lowest/95 backdrop-blur text-label-sm font-semibold uppercase tracking-wider text-outline border-b border-outline-variant/60">${group}</p>`
            : '';
        lastGroup = group;
        return heading + renderItem(n);
      })
      .join('');
  }

  function announce(fresh) {
    if (!fresh.length) return;
    if (desktopEnabled() && document.hidden) {
      fresh.slice(0, 3).forEach((n) => {
        try {
          const alert = new window.Notification(`Civic Issue Reporter · ${notificationVisual(n).label}`, {
            body: n.message,
            tag: n.id,
          });
          alert.onclick = () => {
            window.focus();
            alert.close();
            if (n.issue_id) openFromNotification(n);
          };
        } catch {
          /* some mobile browsers only allow alerts from a service worker */
        }
      });
    }
    if (fresh.length > 3) {
      showToast({
        title: `${fresh.length} new notifications`,
        body: fresh[0].message,
        onClick: () => openPanel(),
      });
      return;
    }
    fresh.forEach((n) => {
      const v = notificationVisual(n);
      showToast({
        icon: v.icon,
        iconFg: v.fg,
        iconBg: v.bg,
        title: v.label,
        body: n.message,
        onClick: () => openFromNotification(n),
      });
    });
  }

  async function loadList({ announceNew = false } = {}) {
    let data;
    try {
      data = await apiFetch('/api/notifications?limit=50');
    } catch {
      return;
    }
    const fresh = state.loaded ? data.notifications.filter((n) => !n.read_status && !state.seenIds.has(n.id)) : [];
    // A coalesced upvote notice keeps its id but gets a new message --
    // treat a changed message on an unread row as new too.
    if (state.loaded) {
      const before = new Map(state.items.map((n) => [n.id, n.message]));
      data.notifications.forEach((n) => {
        if (!n.read_status && before.has(n.id) && before.get(n.id) !== n.message && !fresh.includes(n)) fresh.push(n);
      });
    }
    state.items = data.notifications;
    state.unread = data.unread_count;
    state.loaded = true;
    data.notifications.forEach((n) => state.seenIds.add(n.id));
    if (data.notifications[0]) state.latestAt = state.latestAt ?? data.notifications[0].created_at;
    renderBadge();
    if (isOpen()) renderList();
    if (announceNew) announce(fresh);
  }

  async function poll() {
    clearTimeout(state.timer);
    if (state.polling) return; // focus + visibilitychange often fire together
    state.polling = true;
    try {
      const summary = await apiFetch('/api/notifications/summary');
      const changed = summary.latest_at !== state.latestAt || summary.unread_count !== state.unread;
      const firstPoll = state.latestAt === undefined;
      state.latestAt = summary.latest_at;
      state.unread = summary.unread_count;
      renderBadge();
      if (firstPoll) {
        await loadList();
      } else if (changed) {
        await loadList({ announceNew: true });
      }
    } catch {
      /* offline / server asleep (Render free tier) -- try again next tick */
    } finally {
      state.polling = false;
    }
    state.timer = setTimeout(poll, document.hidden ? NOTIF_POLL_HIDDEN_MS : NOTIF_POLL_VISIBLE_MS);
  }

  function broadcast() {
    try {
      channel?.postMessage('changed');
    } catch {
      /* ignore */
    }
  }

  function openPanel() {
    panel.classList.remove('hidden');
    panel.classList.add('flex');
    bellBtn.setAttribute('aria-expanded', 'true');
    renderList();
    renderDesktopToggle();
    loadList();
  }
  function closePanel() {
    panel.classList.add('hidden');
    panel.classList.remove('flex');
    bellBtn.setAttribute('aria-expanded', 'false');
  }

  async function setRead(n, read) {
    if (n.read_status === read) return;
    n.read_status = read;
    state.unread = Math.max(0, state.unread + (read ? -1 : 1));
    renderBadge();
    if (isOpen()) renderList();
    try {
      await apiFetch(`/api/notifications/${n.id}/${read ? 'read' : 'unread'}`, { method: 'PATCH' });
      broadcast();
    } catch {
      await loadList(); // put the UI back in line with the server
    }
  }

  function openFromNotification(n) {
    setRead(n, true);
    closePanel();
    if (n.issue_id) openIssueDetail(n.issue_id);
  }

  bellBtn.addEventListener('click', () => (isOpen() ? closePanel() : openPanel()));

  panel.addEventListener('click', async (event) => {
    const filterBtn = event.target.closest('[data-notif-filter]');
    if (filterBtn) {
      state.filter = filterBtn.dataset.notifFilter;
      renderList();
      return;
    }
    if (event.target.closest('[data-notif-readall]')) {
      state.items.forEach((n) => (n.read_status = true));
      state.unread = 0;
      renderBadge();
      renderList();
      try {
        await apiFetch('/api/notifications/read-all', { method: 'POST' });
        broadcast();
      } catch {
        await loadList();
      }
      return;
    }
    if (event.target.closest('[data-notif-clear]')) {
      state.items = state.items.filter((n) => !n.read_status);
      renderList();
      try {
        await apiFetch('/api/notifications', { method: 'DELETE' });
        broadcast();
      } catch {
        await loadList();
      }
      return;
    }
    if (event.target.closest('[data-notif-desktop]')) {
      if (!('Notification' in window)) return;
      if (desktopEnabled()) {
        writePref(NOTIF_DESKTOP_PREF_KEY, 'off');
      } else {
        const permission =
          window.Notification.permission === 'granted' ? 'granted' : await window.Notification.requestPermission();
        writePref(NOTIF_DESKTOP_PREF_KEY, permission === 'granted' ? 'on' : 'off');
        if (permission === 'granted') {
          showToast({ icon: 'notifications_active', title: 'Desktop alerts on', body: 'You\'ll get a system alert for new notifications while this tab is in the background.', timeout: 4000 });
        }
      }
      renderDesktopToggle();
      return;
    }

    const row = event.target.closest('[data-notif-row]');
    if (!row) return;
    const n = state.items.find((item) => item.id === row.dataset.notifRow);
    if (!n) return;

    if (event.target.closest('[data-notif-toggle]')) {
      setRead(n, !n.read_status);
    } else if (event.target.closest('[data-notif-delete]')) {
      state.items = state.items.filter((item) => item !== n);
      if (!n.read_status) state.unread = Math.max(0, state.unread - 1);
      renderBadge();
      renderList();
      try {
        await apiFetch(`/api/notifications/${n.id}`, { method: 'DELETE' });
        broadcast();
      } catch {
        await loadList();
      }
    } else if (event.target.closest('[data-notif-open]')) {
      openFromNotification(n);
    }
  });

  document.addEventListener('click', (event) => {
    // isConnected: row actions re-render the list, detaching the clicked
    // node -- that click was inside the panel. Toasts can open the panel.
    if (
      isOpen() &&
      event.target.isConnected &&
      !panel.contains(event.target) &&
      !bellBtn.contains(event.target) &&
      !event.target.closest('#univpulse-toasts')
    ) {
      closePanel();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      closePanel();
      bellBtn.focus();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) poll(); // catch up immediately when the tab comes back
  });
  window.addEventListener('focus', () => poll());
  channel?.addEventListener('message', () => loadList());

  poll();
}

// --- Page bootstrap -----------------------------------------------------------
// Call this once per protected page: checks auth, wires the header menus,
// loads the feed, and wires the submission form if present.
async function initUnivPulsePage(allowedRoles) {
  const auth = requireAuth(allowedRoles);
  if (!auth) return null; // requireAuth already redirected

  renderShell(auth.user);
  wireAccountMenu(auth.user);
  wireNotifications(auth.user);
  const refreshFeed = await initIssuesFeed(auth.user);
  handleIssueHash(); // #issue=<id> deep link (from a notification) -> highlight/open it
  // Reuse the same render() closure returned above rather than calling
  // initIssuesFeed(auth.user) again here -- a second call would (used
  // to) re-attach the feed's click/change listeners on top of the
  // existing ones, so every upvote/status-change after submitting a
  // report fired one extra request per prior submission.
  await wireReportForm(refreshFeed);

  return auth;
}

// Fills [data-stat="open|reported|ongoing|finished|high|total|upvotes"]
// tiles from whatever the feed last loaded (admin dashboards' hero stats).
function wireFeedStats() {
  const listEl = document.getElementById('issues-feed-list');
  if (!listEl) return;
  listEl.addEventListener('univpulse:feed-loaded', (event) => {
    const issues = event.detail.issues;
    const counts = { total: issues.length, open: 0, reported: 0, ongoing: 0, finished: 0, high: 0, upvotes: 0 };
    issues.forEach((issue) => {
      counts[issue.status] += 1;
      if (issue.status !== 'finished') counts.open += 1;
      if (issue.priority === 'high') counts.high += 1;
      counts.upvotes += issue.upvote_count;
    });
    Object.entries(counts).forEach(([key, value]) => {
      document.querySelectorAll(`[data-stat="${key}"]`).forEach((el) => (el.textContent = value));
    });
  });
}
