document.addEventListener('DOMContentLoaded', async () => {
  wireFeedStats(); // before init so the first feed load fills the hero tiles
  const auth = await initUnivPulsePage(['administrator']);
  if (!auth) return;
  try {
    const departments = await loadDepartments();
    const mine = departments.find((d) => d.id === auth.user.department_id);
    if (mine) document.getElementById('admin-hero-title').textContent = `${mine.name} queue`;
  } catch {
    /* keep the generic title */
  }
});
