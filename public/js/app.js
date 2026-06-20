/* app.js — Main SPA router and auth state manager */
const App = (() => {
  let currentUser = null;
  let currentView = null;

  // ── Navigation config per role ─────────────────────────
  const NAV_ITEMS = {
    operator: [
      { icon: '🏭', label: 'Production Lines', view: 'operator' },
    ],
    pilot: [
      { icon: '📊', label: 'Dashboard',      view: 'pilot',     tab: 'dashboard' },
      { icon: '📋', label: 'Daily Programs',  view: 'pilot',     tab: 'programs' },
      { icon: '🗂', label: 'Catalogue',       view: 'pilot',     tab: 'catalogue' },
      { icon: '📜', label: 'History',         view: 'pilot',     tab: 'history' },
      { icon: '🏭', label: 'Lines',          view: 'pilot',     tab: 'lines' },
      { icon: '👥', label: 'Assignments',    view: 'pilot',     tab: 'assignments' },
      { icon: '⏸', label: 'Downtime Log',   view: 'pilot',     tab: 'downtime' },
      { icon: '📈', label: 'KPIs',           view: 'pilot',     tab: 'kpi' },
    ],
    supervisor: [
      { icon: '👥', label: 'Users',         view: 'supervisor', tab: 'users' },
      { icon: '⚙️', label: 'Machines',      view: 'supervisor', tab: 'machines' },
      { icon: '📋', label: 'Stop Types',    view: 'supervisor', tab: 'stoptypes' },
      { icon: '⏸', label: 'All Downtime',  view: 'supervisor', tab: 'downtime' },
      { icon: '🫐', label: 'Seasons',       view: 'supervisor', tab: 'seasons' },
      { icon: '🚨', label: 'Escalation',    view: 'supervisor', tab: 'escalation' },
      { icon: '📥', label: 'Export',        view: 'supervisor', tab: 'export' },
    ],
    coordinator: [
      { icon: '📊', label: 'Live Dashboard', view: 'coordinator', tab: 'dashboard' },
      { icon: '📈', label: 'KPI Analysis',   view: 'coordinator', tab: 'kpi' },
      { icon: '📥', label: 'Export',         view: 'coordinator', tab: 'export' },
    ]
  };

  const VIEWS = {
    operator:    OperatorView,
    pilot:       PilotView,
    supervisor:  SupervisorView,
    coordinator: CoordinatorView,
  };

  function onLogin(data) {
    localStorage.setItem('agrosync_token', data.token);
    localStorage.setItem('agrosync_user', JSON.stringify(data.user));
    currentUser = data.user;
    initApp();
  }

  function logout() {
    localStorage.removeItem('agrosync_token');
    localStorage.removeItem('agrosync_user');
    currentUser = null;
    SocketClient.disconnect();
    Alerts.clearAlerts();
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('main-app').classList.add('hidden');
    document.getElementById('login-form')?.reset();
  }

  function initApp() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('main-app').classList.remove('hidden');

    // Set up sidebar user info
    const role = currentUser.role;
    document.getElementById('sidebar-name').textContent = currentUser.full_name;
    const roleBadge = document.getElementById('sidebar-role');
    roleBadge.textContent = role;
    roleBadge.className = `role-badge ${role}`;

    // Load active season name
    API.get('/seasons/active').then(season => {
      const el = document.getElementById('sidebar-season');
      if (el) el.textContent = season ? `🫐 ${season.name}` : 'No Active Season';
    });

    // User avatar
    if (currentUser.photo_path) {
      const avatar = document.getElementById('sidebar-avatar');
      avatar.innerHTML = `<img src="${currentUser.photo_path}" alt="${escHtml(currentUser.full_name)}" />`;
    }

    // Build sidebar navigation
    buildNav(role);

    // Connect Socket.IO
    const token = localStorage.getItem('agrosync_token');
    SocketClient.connect(token);

    // Season ended event
    SocketClient.on('season:ended', () => {
      Alerts.show('Season Archived', 'The current season has been closed and archived. Data has been cleared.', 'warning', 0);
      API.get('/seasons/active').then(season => {
        const el = document.getElementById('sidebar-season');
        if (el) el.textContent = season ? `🫐 ${season.name}` : 'No Active Season';
      });
    });

    // Navigate to default view
    navigateTo(role, null);
  }

  function buildNav(role) {
    const nav = document.getElementById('sidebar-nav');
    const items = NAV_ITEMS[role] || [];
    nav.innerHTML = items.map((item, i) => `
      <li class="nav-item">
        <button class="nav-link ${i === 0 ? 'active' : ''}" 
                id="nav-btn-${i}"
                onclick="App.navClick(${i}, '${item.view}', '${item.tab || ''}')">
          <span class="nav-icon">${item.icon}</span>
          <span class="nav-label">${item.label}</span>
        </button>
      </li>
    `).join('');
  }

  function navClick(index, viewName, tab) {
    // Update active nav item
    document.querySelectorAll('.nav-link').forEach((btn, i) => {
      btn.classList.toggle('active', i === index);
    });

    // Update page title
    const items = NAV_ITEMS[currentUser?.role] || [];
    if (items[index]) {
      const pt = document.getElementById('page-title');
      if (pt) pt.textContent = items[index].label;
    }

    // Switch tab if same view
    if (tab && currentView === viewName) {
      const view = VIEWS[viewName];
      if (view?.switchTab) { view.switchTab(tab); return; }
    }

    navigateTo(viewName, tab);

    // Close mobile sidebar
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    sidebar?.classList.remove('mobile-open');
    overlay?.classList.remove('active');
  }

  function navigateTo(viewName, tab) {
    const view = VIEWS[viewName];
    if (!view) return;

    // Cleanup previous view
    if (currentView && VIEWS[currentView]?.destroy) {
      VIEWS[currentView].destroy();
    }
    currentView = viewName;

    // Render new view
    view.render();

    // Auto-switch to tab if specified (with small delay for render)
    if (tab && view.switchTab) {
      setTimeout(() => view.switchTab(tab), 50);
    }
  }

  function setupUI() {

    // Mobile menu
    const mobileBtn = document.getElementById('mobile-menu-btn');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.createElement('div');
    overlay.id = 'sidebar-overlay';
    overlay.className = 'sidebar-overlay';
    overlay.addEventListener('click', () => {
      sidebar?.classList.remove('mobile-open');
      overlay.classList.remove('active');
    });
    document.body.appendChild(overlay);

    mobileBtn?.addEventListener('click', () => {
      sidebar?.classList.toggle('mobile-open');
      overlay.classList.toggle('active');
    });

    // Logout
    document.getElementById('logout-btn')?.addEventListener('click', logout);

    // Live clock
    const clockEl = document.getElementById('live-clock');
    function updateClock() {
      if (clockEl) clockEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    updateClock();
    setInterval(updateClock, 1000);
  }

  function init() {
    setupUI();
    LoginView.init();

    // Check for existing session
    const token = localStorage.getItem('agrosync_token');
    const userStr = localStorage.getItem('agrosync_user');
    if (token && userStr) {
      try {
        currentUser = JSON.parse(userStr);
        // Validate token is still good
        API.get('/users/me').then(user => {
          if (user) {
            currentUser = user;
            localStorage.setItem('agrosync_user', JSON.stringify(user));
            initApp();
          }
        }).catch(() => logout());
      } catch { logout(); }
    }
  }

  return { init, onLogin, logout, navClick };
})();

// ── Global Helpers ──────────────────────────────────────
function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

function formatDateTime(dt) {
  if (!dt) return '—';
  try {
    let dateStr = dt;
    if (typeof dateStr === 'string' && !dateStr.includes('T') && !dateStr.endsWith('Z')) {
      dateStr = dateStr.replace(' ', 'T') + 'Z';
    }
    return new Date(dateStr)
      .toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return dt; }
}

function formatDate(dt) {
  if (!dt) return '—';
  try { return new Date(dt).toLocaleDateString(); } catch { return dt; }
}

function roleBadgeClass(role) {
  return { operator: 'badge-blue', pilot: 'badge-amber', supervisor: 'badge-purple', coordinator: 'badge-cyan' }[role] || 'badge-gray';
}

function createModal(id, title, bodyHTML, buttons) {
  const existing = document.getElementById(id);
  if (existing) existing.remove();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.id = id;
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="${escHtml(title)}">
      <div class="modal-header">
        <div class="modal-title">${title}</div>
        <button class="modal-close" onclick="closeModal('${id}')" title="Close">✕</button>
      </div>
      <div class="modal-body">${bodyHTML}</div>
      <div class="modal-footer">
        ${buttons.map(b => `<button class="btn ${b.class}" id="modal-btn-${b.text.replace(/\s/g,'')}">${b.text}</button>`).join('')}
      </div>
    </div>
  `;

  // Close on backdrop click
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal(id);
  });

  // Bind button actions
  setTimeout(() => {
    buttons.forEach(b => {
      const btn = document.getElementById(`modal-btn-${b.text.replace(/\s/g,'')}`);
      if (btn && b.onclick) btn.addEventListener('click', b.onclick);
    });
  }, 0);

  return backdrop;
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.remove();
}

// ── Boot ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => App.init());
