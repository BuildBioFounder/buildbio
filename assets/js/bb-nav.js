/* Signed-in menu for the public pages (QA run 2026-12-30, ledger 1760).
   These pages do not load the sign-in library, so the menu always offered
   "Log in" and "Create Your Free Profile", even to a signed-in member. This
   reads the saved session the sign-in library keeps in this browser and, when
   one is there, offers Account instead. It changes the menu only; every page
   that needs a real session still checks it with the server. */
(function () {
  function signedIn() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!/^sb-.+-auth-token$/.test(k)) continue;
        var v = JSON.parse(localStorage.getItem(k) || 'null');
        if (v && (v.refresh_token || (v.currentSession && v.currentSession.refresh_token))) return true;
      }
    } catch (e) { /* private mode or blocked storage: leave the menu as it is */ }
    return false;
  }
  function apply() {
    if (!signedIn()) return;
    var scope = '.nav a[href="/login.html"], .mob-menu a[href="/login.html"]';
    document.querySelectorAll(scope).forEach(function (a) { a.style.display = 'none'; });
    document.querySelectorAll('.nav a[href="/signup.html"], .mob-menu a[href="/signup.html"]').forEach(function (a) {
      a.textContent = 'Account'; a.setAttribute('href', '/account.html');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})();
