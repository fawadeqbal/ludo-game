// Close the phone menu when a link in it is tapped or Escape is pressed.
(() => {
  const m = document.querySelector('.mnav');
  if (!m) return;
  m.addEventListener('click', e => { if (e.target.closest('a')) m.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') m.open = false; });
  document.addEventListener('click', e => { if (m.open && !m.contains(e.target)) m.open = false; });
})();
