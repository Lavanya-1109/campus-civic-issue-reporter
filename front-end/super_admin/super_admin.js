document.addEventListener('DOMContentLoaded', () => {
  wireFeedStats(); // before init so the first feed load fills the hero tiles
  initUnivPulsePage(['super_admin']);
});
