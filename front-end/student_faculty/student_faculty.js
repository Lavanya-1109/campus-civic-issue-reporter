document.addEventListener('DOMContentLoaded', async () => {
  const listEl = document.getElementById('issues-feed-list');

  // Stat tiles summarise *all* of the user's reports, so they're computed
  // from the unfiltered list -- the status filter/search only narrow the
  // feed below them. Registered before init so the first load is caught.
  async function refreshStats(event) {
    try {
      // The feed's own payload is the full list unless a server-side status
      // filter narrowed it -- only then is a separate request needed.
      const statusFilter = document.getElementById('status-filter');
      const mine =
        statusFilter && statusFilter.value ? await fetchFeed({ mine: true }) : event.detail.issues;
      const counts = { total: mine.length, reported: 0, ongoing: 0, finished: 0, upvotes: 0 };
      mine.forEach((issue) => {
        counts[issue.status] += 1;
        counts.upvotes += issue.upvote_count;
      });
      Object.entries(counts).forEach(([key, value]) => {
        const el = document.querySelector(`[data-stat="${key}"]`);
        if (el) el.textContent = value;
      });
    } catch {
      /* tiles just keep their placeholder dash */
    }
  }
  if (listEl) listEl.addEventListener('univpulse:feed-loaded', refreshStats);

  const auth = await initUnivPulsePage(['student', 'faculty']);
  if (!auth) return;
  const greeting = document.getElementById('dashboard-greeting');
  if (greeting) greeting.textContent = `Welcome back, ${auth.user.name.split(' ')[0]}`;
});
