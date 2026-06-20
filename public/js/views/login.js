/* views/login.js */
const LoginView = (() => {
  function init() {
    const form = document.getElementById('login-form');
    const toggleBtn = document.getElementById('toggle-password');
    const passInput = document.getElementById('login-password');

    toggleBtn?.addEventListener('click', () => {
      passInput.type = passInput.type === 'password' ? 'text' : 'password';
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('login-btn');
      const errEl = document.getElementById('login-error');
      const username = document.getElementById('login-username').value.trim();
      const password = document.getElementById('login-password').value;

      btn.querySelector('.btn-text').classList.add('hidden');
      btn.querySelector('.btn-spinner').classList.remove('hidden');
      btn.disabled = true;
      errEl.classList.add('hidden');

      try {
        const data = await API.post('/auth/login', { username, password });
        if (data) App.onLogin(data);
      } catch (err) {
        errEl.textContent = err.message || 'Login failed. Check your credentials.';
        errEl.classList.remove('hidden');
      } finally {
        btn.querySelector('.btn-text').classList.remove('hidden');
        btn.querySelector('.btn-spinner').classList.add('hidden');
        btn.disabled = false;
      }
    });
  }

  return { init };
})();
