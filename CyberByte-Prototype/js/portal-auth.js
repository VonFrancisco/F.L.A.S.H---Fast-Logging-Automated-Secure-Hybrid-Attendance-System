/* Supabase authentication bridge with strict public.users allowlist check
   and role routing for F.L.A.S.H. (ready for Microsoft Entra ID swap). */
window.FlashAuth = (() => {
  const routes = {
    student: 'studentdashboard.html',
    professor: 'professordashboard.html',
    director: 'directordashboard.html'
  };
  const allowedEmailDomains = {
    student: '@student.apc.edu.ph',
    professor: '@apc.edu.ph',
    director: '@apc.edu.ph'
  };

  const key = 'flash.demo.account';
  // ------------------------------------------------------------------------
  // Account and role validation
  // ------------------------------------------------------------------------
  function isAllowedEmail(email, role) {
    return (
      typeof allowedEmailDomains[role] === 'string' &&
      email.toLowerCase().endsWith(allowedEmailDomains[role])
    );
  }

  function normalizeRole(dbRole) {
    const clean = String(dbRole || '').trim().toLowerCase();
    if (clean === 'faculty' || clean === 'professor') return 'professor';
    if (clean === 'student') return 'student';
    if (clean === 'director') return 'director';
    if (clean === 'admin') return 'admin';
    return null;
  }

  function formatDisplayName(email, profile) {
    const first = typeof profile?.first_name === 'string' ? profile.first_name.trim() : '';
    const last = typeof profile?.last_name === 'string' ? profile.last_name.trim() : '';
    const combined = `${first} ${last}`.trim();
    if (combined) return combined;

    if (profile && typeof profile.full_name === 'string' && profile.full_name.trim()) {
      return profile.full_name.trim();
    }
    if (profile && typeof profile.name === 'string' && profile.name.trim()) {
      return profile.name.trim();
    }
    return (
      email
        .split('@')[0]
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ') || 'User'
    );
  }

  // ------------------------------------------------------------------------
  // Session storage helpers
  // ------------------------------------------------------------------------
  function read() {
    try {
      const account = JSON.parse(sessionStorage.getItem(key));
      if (
        !account ||
        !Object.hasOwn(routes, account.role) ||
        typeof account.email !== 'string' ||
        !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(account.email) ||
        !isAllowedEmail(account.email, account.role)
      ) {
        return null;
      }
      return {
        email: account.email,
        role: account.role,
        name: account.name || formatDisplayName(account.email, account.profile),
        userId: account.userId || null,
        entraId: account.entraId || null,
        studentId: account.studentId || null,
        profile: account.profile || null
      };
    } catch {
      return null;
    }
  }

  function clear() {
    sessionStorage.removeItem(key);
    ['flashUser', 'flashRole'].forEach((item) => sessionStorage.removeItem(item));
  }

  // ------------------------------------------------------------------------
  // Authentication lifecycle
  // ------------------------------------------------------------------------
  async function logout(reason = '') {
    try {
      const sb = window.FlashBackend?.supabase;
      if (sb && sb.auth) {
        await sb.auth.signOut();
      }
    } catch (err) {
      console.warn('Supabase signOut warning:', err);
    }
    clear();
    location.replace('index.html' + (reason === 'timeout' ? '?timeout=true' : ''));
  }

  function requireRole(role) {
    const account = read();
    if (!account) {
      location.replace('index.html');
      return null;
    }
    if (account.role !== role) {
      location.replace(routes[account.role]);
      return null;
    }
    return account;
  }

  // ------------------------------------------------------------------------
  // Protected-page guards and session revocation
  // ------------------------------------------------------------------------
  function watchSessionRevocation() {
    const sb = window.FlashBackend?.supabase;
    if (!sb?.auth || !read() || location.pathname.endsWith('index.html')) return;
    sb.auth.onAuthStateChange((event) => {
      if (event !== 'SIGNED_OUT' || !read()) return;
      clear();
      location.replace('index.html?session=revoked');
    });
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('.logout-menu a')) {
      event.preventDefault();
      void logout();
    }
  });

  window.addEventListener('pageshow', () => {
    const expected = Object.keys(routes).find((role) =>
      location.pathname.endsWith(routes[role])
    );
    if (expected) requireRole(expected);
  });

  // ------------------------------------------------------------------------
  // Login form and role selector
  // ------------------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    if (!form) return;

    const credential = document.getElementById('credential');
    const password = document.getElementById('password');
    const status = document.getElementById('status');
    const submitBtn = form.querySelector('[type=submit]');
    const buttons = document.querySelectorAll('.role-button');
    let selectedRole = 'student';
    let isSubmitting = false;

    function render(role) {
      selectedRole = role;
      credential.placeholder = 'name' + allowedEmailDomains[role];
      buttons.forEach((button) => {
        const active = button.dataset.role === role;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active);
      });
      submitBtn.textContent =
        'Sign in as ' + role.charAt(0).toUpperCase() + role.slice(1);
    }

    buttons.forEach((button) =>
      button.addEventListener('click', () => {
        render(button.dataset.role);
        status.textContent = '';
      })
    );

    document.getElementById('togglePassword').addEventListener('click', (event) => {
      const visible = password.type === 'password';
      password.type = visible ? 'text' : 'password';
      event.currentTarget.textContent = visible ? 'Hide' : 'Show';
      event.currentTarget.setAttribute(
        'aria-label',
        visible ? 'Hide password' : 'Show password'
      );
    });

    render(selectedRole);

    if (new URLSearchParams(location.search).has('timeout')) {
      status.textContent =
        'Session expired after 15 minutes of inactivity. Sign in again to continue.';
    }
    if (new URLSearchParams(location.search).has('session')) {
      status.textContent =
        'This account was signed in on another device. Sign in again to continue here.';
    }

    try {
      ['flashUser', 'flashRole'].forEach((item) => sessionStorage.removeItem(item));
    } catch {}

    // Login submission and Supabase authentication.
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSubmitting) return;

      const email = credential.value.trim().toLowerCase();
      const pass = password.value;

      if (!credential.checkValidity() || !pass.trim()) {
        status.textContent = 'Enter a valid email and password to continue.';
        return;
      }

      if (!isAllowedEmail(email, selectedRole)) {
        status.textContent =
          'Please log in as ' +
          selectedRole +
          ' using an email address ending in ' +
          allowedEmailDomains[selectedRole] +
          '.';
        return;
      }

      const backend = window.FlashBackend;
      const supabase = backend?.supabase;

      if (!supabase || !supabase.auth || typeof backend.getUserSessionProfile !== 'function') {
        status.textContent =
          'Authentication service is still loading. Please try again in a moment.';
        return;
      }

      isSubmitting = true;
      submitBtn.disabled = true;
      status.textContent = 'Signing in...';

      try {
        const { data: authData, error: authError } =
          await supabase.auth.signInWithPassword({
            email,
            password: pass
          });

        if (authError || !authData?.user) {
          status.textContent =
            authError?.message || 'Invalid email or password.';
          isSubmitting = false;
          submitBtn.disabled = false;
          return;
        }

        const profile = await backend.getUserSessionProfile(email, authData.user.id);
        if (!profile) {
          await supabase.auth.signOut();
          clear();
          status.textContent =
            'This email is not registered in F.L.A.S.H. Contact your administrator.';
          isSubmitting = false;
          submitBtn.disabled = false;
          return;
        }

        const resolvedRole = normalizeRole(profile.role);
        if (!resolvedRole || !Object.hasOwn(routes, resolvedRole)) {
          await supabase.auth.signOut();
          clear();
          status.textContent =
            resolvedRole === 'admin'
              ? 'Admin portal is not available on this sign-in screen.'
              : 'Your account role is not authorized for this portal.';
          isSubmitting = false;
          submitBtn.disabled = false;
          return;
        }

        if (resolvedRole !== selectedRole) {
          await supabase.auth.signOut();
          clear();
          status.textContent = `This account is registered as ${resolvedRole}. Switch to the ${resolvedRole} role and try again.`;
          isSubmitting = false;
          submitBtn.disabled = false;
          return;
        }

        const studentRecord = Array.isArray(profile.shs_students)
          ? profile.shs_students[0]
          : profile.shs_students;

        const account = {
          email,
          role: resolvedRole,
          name: formatDisplayName(email, profile),
          userId: profile.user_id || profile.id || authData.user.id,
          entraId: profile.entra_id || null,
          studentId:
            studentRecord?.student_id ||
            studentRecord?.id ||
            profile.student_id ||
            null,
          profile
        };

        clear();
        sessionStorage.setItem(key, JSON.stringify(account));
        password.value = '';
        location.assign(routes[account.role]);
      } catch (err) {
        console.error('Login error:', err);
        try { await supabase.auth.signOut(); } catch {}
        clear();
        status.textContent =
          'Unable to complete sign-in right now. Check your connection and try again.';
        isSubmitting = false;
        submitBtn.disabled = false;
      }
    });
  });

  window.addEventListener('load', watchSessionRevocation);
  setTimeout(watchSessionRevocation, 0);

  return { read, requireRole, logout };
})();
