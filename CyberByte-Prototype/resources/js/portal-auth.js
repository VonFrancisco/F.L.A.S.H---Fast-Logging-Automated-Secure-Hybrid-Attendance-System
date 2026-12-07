/* Temporary demo identity adapter. Replace this file's implementation when
   institutional Microsoft Entra ID integration is agreed. No real authentication. */
window.FlashAuth = (() => {
  const routes = { student: 'studentdashboard.html', professor: 'professordashboard.html', director: 'directordashboard.html' };
  const allowedEmailDomains = { student: '@student.apc.edu.ph', professor: '@apc.edu.ph', director: '@apc.edu.ph' };

  const key = 'flash.demo.account';
  function isAllowedEmail(email, role) {
    return typeof allowedEmailDomains[role] === 'string' && email.toLowerCase().endsWith(allowedEmailDomains[role]);
  }
  function read() {
    try {
      const account = JSON.parse(sessionStorage.getItem(key));
      if (!account || !Object.hasOwn(routes, account.role) || typeof account.email !== 'string' || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(account.email) || !isAllowedEmail(account.email, account.role)) return null;
      const name = account.email.split('@')[0].replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') || 'Demo User';
      return { email: account.email, role: account.role, name };
    } catch { return null; }
  }
  function clear() {
    sessionStorage.removeItem(key);
    ['flashUser', 'flashRole'].forEach(item => sessionStorage.removeItem(item));
  }
  function logout(reason = '') {
    clear();
    location.replace('index.html' + (reason === 'timeout' ? '?timeout=true' : ''));
  }
  function requireRole(role) {
    const account = read();
    if (!account) { location.replace('index.html'); return null; }
    if (account.role !== role) { location.replace(routes[account.role]); return null; }
    return account;
  }
  document.addEventListener('click', event => {
    if (event.target.closest('.logout-menu a')) { event.preventDefault(); logout(); }
  });
  window.addEventListener('pageshow', () => {
    const expected = Object.keys(routes).find(role => location.pathname.endsWith(routes[role]));
    if (expected) requireRole(expected);
  });
  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    if (!form) return;
    const credential = document.getElementById('credential');
    const password = document.getElementById('password');
    const status = document.getElementById('status');
    const buttons = document.querySelectorAll('.role-button');
    let selectedRole = 'student';
    function render(role) {
      selectedRole = role;
      credential.placeholder = 'name' + allowedEmailDomains[role];
      buttons.forEach(button => { const active = button.dataset.role === role; button.classList.toggle('active', active); button.setAttribute('aria-pressed', active); });
      form.querySelector('[type=submit]').textContent = 'Sign in as ' + role.charAt(0).toUpperCase() + role.slice(1);
    }
    buttons.forEach(button => button.addEventListener('click', () => { render(button.dataset.role); status.textContent = ''; }));
    document.getElementById('togglePassword').addEventListener('click', event => {
      const visible = password.type === 'password';
      password.type = visible ? 'text' : 'password';
      event.currentTarget.textContent = visible ? 'Hide' : 'Show';
      event.currentTarget.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    });
    render(selectedRole);
    if (new URLSearchParams(location.search).has('timeout')) status.textContent = 'Demo session expired after 15 minutes of inactivity. Sign in again to continue.';
    try { ['flashUser', 'flashRole'].forEach(item => sessionStorage.removeItem(item)); } catch {}
    form.addEventListener('submit', event => {
      event.preventDefault();
      const email = credential.value.trim().toLowerCase();
      if (!credential.checkValidity() || !password.value.trim()) { status.textContent = 'Enter a valid email and password to continue.'; return; }
      if (!isAllowedEmail(email, selectedRole)) { status.textContent = 'Please log in as ' + selectedRole + ' using an email address ending in ' + allowedEmailDomains[selectedRole] + '.'; return; }
      const account = { email, role: selectedRole };
      try { clear(); sessionStorage.setItem(key, JSON.stringify(account)); password.value = ''; location.assign(routes[account.role]); }
      catch { status.textContent = 'Allow browser session storage to open the demo portal.'; }
    });
  });
  return { read, requireRole, logout };
})();
