/* Expire the local demo identity after 15 minutes without activity. */
(() => {
  if (!window.FlashAuth || !FlashAuth.read()) return;
  const duration = 15 * 60 * 1000;
  let lastActivity = Date.now();
  let timer;
  function check() {
    if (Date.now() - lastActivity >= duration) {
      FlashAuth.logout('timeout');
    } else timer = setTimeout(check, duration - (Date.now() - lastActivity));
  }
  function reset() { lastActivity = Date.now(); clearTimeout(timer); timer = setTimeout(check, duration); }
  ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'].forEach(event => window.addEventListener(event, reset, { passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(timer); check(); } });
  reset();
})();
