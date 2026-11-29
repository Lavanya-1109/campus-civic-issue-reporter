document.addEventListener('DOMContentLoaded', async () => {
  // Campus-wide feed, open to every role. Role-specific behavior (upvote
  // button vs. status dropdown) is decided inside initIssuesFeed. Filing a
  // report lives on the student/faculty dashboard -- this page is for
  // browsing and endorsing.
  const listEl = document.getElementById('issues-feed-list');
  const countEl = document.getElementById('feed-count');
  if (listEl && countEl) {
    listEl.addEventListener('univpulse:feed-loaded', (event) => {
      const n = event.detail.issues.length;
      countEl.textContent = `${n} report${n === 1 ? '' : 's'}`;
    });
  }

  const auth = await initUnivPulsePage(['student', 'faculty', 'administrator', 'super_admin']);
  if (!auth) return;

  const cta = document.getElementById('report-cta');
  if (cta && ['student', 'faculty'].includes(auth.user.role)) {
    cta.classList.remove('hidden');
    cta.classList.add('inline-flex');
  }
});
