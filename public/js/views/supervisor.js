/* views/supervisor.js — Full administrative interface */
const SupervisorView = (() => {
  let currentTab = 'users';

  function dbToLocalInputVal(dbStr) {
    if (!dbStr) return '';
    const dateStr = dbStr.replace(' ', 'T') + 'Z';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const h = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day}T${h}:${min}`;
  }

  function render() {
    const pt = document.getElementById('page-title');
    if (pt) pt.textContent = 'Supervisor Panel';
    renderTab();
  }

  function switchTab(tab) {
    currentTab = tab;
    renderTab();
  }

  async function renderTab() {
    const content = document.getElementById('page-content');
    if (!content) return;
    switch (currentTab) {
      case 'users':      await renderUsers(content); break;
      case 'machines':   await renderMachines(content); break;
      case 'stoptypes':  await renderStopTypes(content); break;
      case 'downtime':   await renderAllDowntime(content); break;
      case 'seasons':    await renderSeasons(content); break;
      case 'escalation': await renderEscalation(content); break;
      case 'export':     renderExport(content); break;
    }
  }

  /* ── Users ── */
  async function renderUsers(el) {
    const users = await API.get('/users');
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">👥 User Management</div>
        <button class="btn btn-primary btn-sm" onclick="SupervisorView.openUserModal()">+ Add User</button>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>
            ${users.map(u => `
              <tr>
                <td>
                  <div style="display:flex;align-items:center;gap:8px">
                    <div class="user-avatar" style="width:32px;height:32px;font-size:1rem">
                      ${u.photo_path ? `<img src="${u.photo_path}" alt="${escHtml(u.full_name)}" />` : '👤'}
                    </div>
                    ${escHtml(u.full_name)}
                  </div>
                </td>
                <td><code>${escHtml(u.username)}</code></td>
                <td><span class="badge ${roleBadgeClass(u.role)}">${u.role}</span></td>
                <td>${u.is_active ? '<span class="badge badge-green">Active</span>' : '<span class="badge badge-gray">Inactive</span>'}</td>
                <td>${formatDate(u.created_at)}</td>
                <td>
                  <button class="btn btn-sm btn-secondary" onclick="SupervisorView.openUserModal(${u.id})">✏ Edit</button>
                  ${u.is_active ? `<button class="btn btn-sm btn-danger" onclick="SupervisorView.deactivateUser(${u.id})">🚫</button>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function openUserModal(userId = null) {
    const isEdit = !!userId;
    const modal = createModal('user-modal', isEdit ? 'Edit User' : 'Create New User', `
      <div class="form-group">
        <label>Full Name *</label>
        <input type="text" id="u-fullname" placeholder="Employee full name" />
      </div>
      <div class="form-group">
        <label>Username *</label>
        <input type="text" id="u-username" placeholder="Login username" ${isEdit ? 'readonly style="opacity:0.7"' : ''} />
      </div>
      <div class="form-group">
        <label>Password ${isEdit ? '(leave blank to keep current)' : '*'}</label>
        <input type="password" id="u-password" placeholder="Minimum 8 characters" />
      </div>
      <div class="form-group">
        <label>Role *</label>
        <select id="u-role">
          <option value="operator">Operator</option>
          <option value="pilot">Pilot</option>
          <option value="supervisor">Supervisor</option>
          <option value="coordinator">Coordinator</option>
        </select>
      </div>
      <div class="form-group">
        <label>Profile Photo</label>
        <div class="photo-upload">
          <input type="file" id="u-photo" accept="image/*" onchange="SupervisorView.previewUserPhoto(event)" />
          <div class="photo-upload-icon">👤</div>
          <div class="photo-upload-text">Upload profile photo</div>
          <img id="u-photo-preview" class="photo-preview hidden" alt="Profile preview" />
        </div>
      </div>
      <div class="form-group">
        <label class="toggle-wrap" style="cursor:pointer">
          <label class="toggle">
            <input type="checkbox" id="u-active" checked />
            <span class="toggle-slider"></span>
          </label>
          <span class="toggle-label">Account Active</span>
        </label>
      </div>
      <p id="user-modal-error" class="error-msg hidden"></p>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('user-modal') },
      { text: isEdit ? 'Save Changes' : 'Create User', class: 'btn-primary', onclick: () => submitUser(userId) }
    ]);
    document.body.appendChild(modal);

    if (isEdit) {
      API.get('/users').then(users => {
        const u = users.find(x => x.id === userId);
        if (!u) return;
        document.getElementById('u-fullname').value = u.full_name;
        document.getElementById('u-username').value = u.username;
        document.getElementById('u-role').value = u.role;
        document.getElementById('u-active').checked = !!u.is_active;
      });
    }
  }

  function previewUserPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const img = document.getElementById('u-photo-preview');
      img.src = e.target.result;
      img.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  }

  async function submitUser(userId) {
    const fullname = document.getElementById('u-fullname').value.trim();
    const username = document.getElementById('u-username').value.trim();
    const password = document.getElementById('u-password').value;
    const role = document.getElementById('u-role').value;
    const is_active = document.getElementById('u-active').checked;
    const photo = document.getElementById('u-photo').files[0];
    const errEl = document.getElementById('user-modal-error');

    if (!fullname || !username || (!userId && !password) || !role) {
      errEl.textContent = 'Please fill all required fields'; errEl.classList.remove('hidden'); return;
    }
    if (password && password.length < 8) {
      errEl.textContent = 'Password must be at least 8 characters'; errEl.classList.remove('hidden'); return;
    }

    const fd = new FormData();
    fd.append('full_name', fullname);
    fd.append('username', username);
    if (password) fd.append('password', password);
    fd.append('role', role);
    fd.append('is_active', is_active);
    if (photo) fd.append('photo', photo);

    try {
      if (userId) {
        await API.put(`/users/${userId}`, fd, true);
      } else {
        await API.post('/users', fd, true);
      }
      closeModal('user-modal');
      Alerts.show('Saved', userId ? 'User updated' : 'User created successfully', 'success', 3000);
      renderTab();
    } catch (err) {
      errEl.textContent = err.message; errEl.classList.remove('hidden');
    }
  }

  async function deactivateUser(id) {
    if (!confirm('Deactivate this user? They will not be able to log in.')) return;
    try {
      await API.delete(`/users/${id}`);
      Alerts.show('Done', 'User deactivated', 'info', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── Machines ── */
  async function renderMachines(el) {
    const [machines, pilots, lines] = await Promise.all([
      API.get('/machines'), 
      API.get('/users/pilots'),
      API.get('/lines')
    ]);
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">⚙️ Machines</div>
        <button class="btn btn-primary btn-sm" onclick="SupervisorView.openMachineModal()">+ Add Machine</button>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Machine</th><th>Assigned Pilot</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${machines.map(m => {
              const mLines = lines.filter(l => l.machine_id === m.id);
              return `<tr>
              <td>
                <strong>${escHtml(m.name)}</strong>
                <div style="font-size:0.8rem;color:var(--text-secondary);margin-top:4px">
                  ${mLines.length ? 'Lines: ' + mLines.map(l => escHtml(l.name)).join(', ') : 'No lines added'}
                </div>
              </td>
              <td>${escHtml(m.pilot_name||'—')}</td>
              <td>${m.is_active ? '<span class="badge badge-green">Active</span>' : '<span class="badge badge-gray">Inactive</span>'}</td>
              <td>
                <button class="btn btn-sm btn-secondary" onclick="SupervisorView.openMachineModal(${m.id})">✏ Edit</button>
                <button class="btn btn-sm btn-primary" onclick="SupervisorView.openLineModal(${m.id})">+ Line</button>
              </td>
            </tr>`}).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function openMachineModal(id = null) {
    API.get('/users/pilots').then(pilots => {
      const modal = createModal('machine-modal', id ? 'Edit Machine' : 'New Machine', `
        <div class="form-group"><label>Machine Name *</label><input type="text" id="m-name" placeholder="e.g. Packaging Line A" /></div>
        <div class="form-group">
          <label>Assigned Pilot</label>
          <select id="m-pilot">
            <option value="">None</option>
            ${pilots.map(p => `<option value="${p.id}">${escHtml(p.full_name)}</option>`).join('')}
          </select>
        </div>
      `, [
        { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('machine-modal') },
        { text: id ? 'Save' : 'Create', class: 'btn-primary', onclick: () => submitMachine(id) }
      ]);
      document.body.appendChild(modal);
      if (id) {
        API.get(`/machines/${id}`).then(m => {
          document.getElementById('m-name').value = m.name;
          document.getElementById('m-pilot').value = m.pilot_id || '';
        });
      }
    });
  }

  async function submitMachine(id) {
    const name = document.getElementById('m-name').value.trim();
    const pilot_id = document.getElementById('m-pilot').value;
    if (!name) { Alerts.show('Error', 'Machine name required', 'error'); return; }
    try {
      if (id) await API.put(`/machines/${id}`, { name, pilot_id: pilot_id || null });
      else await API.post('/machines', { name, pilot_id: pilot_id || null });
      closeModal('machine-modal');
      Alerts.show('Saved', 'Machine saved', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  function openLineModal(machineId) {
    const modal = createModal('line-modal', 'Add New Line', `
      <div class="form-group"><label>Line Name *</label><input type="text" id="l-name" placeholder="e.g. Line 01" /></div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('line-modal') },
      { text: 'Create Line', class: 'btn-primary', onclick: () => submitLine(machineId) }
    ]);
    document.body.appendChild(modal);
  }

  async function submitLine(machineId) {
    const name = document.getElementById('l-name').value.trim();
    if (!name) { Alerts.show('Error', 'Line name required', 'error'); return; }
    try {
      await API.post('/lines', { name, machine_id: machineId });
      closeModal('line-modal');
      Alerts.show('Created', 'Line added', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── Stop Types ── */
  async function renderStopTypes(el) {
    const types = await API.get('/downtime/stop-types?all=true');
    const categories = [...new Set(types.map(t => t.category).filter(Boolean))];

    el.innerHTML = `
      <div class="stop-types-layout">
        <div>
          <div class="section-header">
            <div class="section-title">📋 Stop Type Catalogue</div>
            <button class="btn btn-primary btn-sm" onclick="SupervisorView.openStopTypeModal()">+ Add Type</button>
          </div>
          <div class="table-wrapper">
            <table>
              <thead><tr><th>Symbol</th><th>Name</th><th>Category</th><th>Maintenance?</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${types.map(t => `<tr>
                  <td style="font-size:1.5rem; vertical-align:middle; text-align:center;">${escHtml(t.icon || '—')}</td>
                  <td style="vertical-align:middle;"><strong>${escHtml(t.name)}</strong></td>
                  <td style="vertical-align:middle;"><span class="badge badge-blue">${escHtml(t.category)}</span></td>
                  <td style="vertical-align:middle;">${t.is_maintenance ? '<span class="badge badge-purple">Yes</span>' : '<span class="badge badge-gray">No</span>'}</td>
                  <td style="vertical-align:middle;">${t.is_active ? '<span class="badge badge-green">Active</span>' : '<span class="badge badge-gray">Inactive</span>'}</td>
                  <td style="vertical-align:middle;">
                    <button class="btn btn-sm btn-secondary" onclick="SupervisorView.openStopTypeModal(${t.id})">✏ Edit</button>
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div class="card">
            <div class="card-header">
              <div class="card-title">🗂 Category Management</div>
            </div>
            <div class="card-body">
              <p style="color:var(--text-secondary);font-size:0.85rem;margin-bottom:12px">
                Manage category labels. Renaming a category updates all associated stop types.
              </p>
              <div class="table-wrapper">
                <table style="width:100%">
                  <thead><tr><th>Category</th><th style="text-align:right">Actions</th></tr></thead>
                  <tbody>
                    ${categories.map(cat => `
                      <tr>
                        <td style="vertical-align:middle;font-weight:600">${escHtml(cat)}</td>
                        <td style="text-align:right;vertical-align:middle">
                          <button class="btn btn-sm btn-secondary" onclick="SupervisorView.renameCategoryModal('${escHtml(cat)}')">✏ Rename</button>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
              <div style="margin-top:16px;background:var(--bg-elevated);border-left:4px solid var(--blue);padding:10px;border-radius:4px;font-size:0.8rem;color:var(--text-secondary)">
                <strong>💡 Pro-Tip:</strong> To add a new category, simply type a new category name in the Category field when adding or editing a Stop Type.
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renameCategoryModal(oldName) {
    const modal = createModal('rename-cat-modal', 'Rename Category', `
      <div class="form-group">
        <label>Current Name</label>
        <input type="text" value="${escHtml(oldName)}" readonly style="opacity:0.7" />
      </div>
      <div class="form-group">
        <label>New Name *</label>
        <input type="text" id="new-cat-name" placeholder="Enter new category name" required />
      </div>
      <p id="rename-cat-error" class="error-msg hidden"></p>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('rename-cat-modal') },
      { text: 'Rename Category', class: 'btn-primary', onclick: () => SupervisorView.submitRenameCategory(oldName) }
    ]);
    document.body.appendChild(modal);
  }

  async function submitRenameCategory(oldName) {
    const newName = document.getElementById('new-cat-name').value.trim();
    const errEl = document.getElementById('rename-cat-error');
    if (!newName) {
      errEl.textContent = 'New name cannot be empty';
      errEl.classList.remove('hidden');
      return;
    }
    try {
      await API.put('/downtime/categories/rename', { oldName, newName });
      closeModal('rename-cat-modal');
      Alerts.show('Success', `Category renamed to '${newName}'`, 'success', 3000);
      renderTab();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  }

  function openStopTypeModal(id = null) {
    API.get('/downtime/stop-types?all=true').then(types => {
      const categories = [...new Set(types.map(t => t.category).filter(Boolean))];
      const datalistHtml = categories.map(cat => `<option value="${escHtml(cat)}">`).join('');

      const modal = createModal('st-modal', id ? 'Edit Stop Type' : 'New Stop Type', `
        <div class="form-group"><label>Name *</label><input type="text" id="st-name" /></div>
        <div class="form-group">
          <label>Category *</label>
          <input type="text" id="st-cat" placeholder="e.g. Technical, Operational, Quality" list="category-list" required />
          <datalist id="category-list">
            ${datalistHtml}
          </datalist>
        </div>
        <div class="form-group">
          <label>Symbol / Sticker (Emoji or text)</label>
          <input type="text" id="st-icon" placeholder="e.g. 🔧, 🔌, 📦, Quality" maxlength="15" />
        </div>
        <div class="form-group">
          <label class="toggle-wrap" style="cursor:pointer">
            <label class="toggle"><input type="checkbox" id="st-maint" /><span class="toggle-slider"></span></label>
            <span class="toggle-label">Counts for MTBF/MTTR (maintenance fault)</span>
          </label>
        </div>
        <div class="form-group">
          <label class="toggle-wrap" style="cursor:pointer">
            <label class="toggle"><input type="checkbox" id="st-active" checked /><span class="toggle-slider"></span></label>
            <span class="toggle-label">Active (visible to operators)</span>
          </label>
        </div>
      `, [
        { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('st-modal') },
        { text: 'Save', class: 'btn-primary', onclick: () => submitStopType(id) }
      ]);
      document.body.appendChild(modal);

      if (id) {
        const t = types.find(x => x.id === id);
        if (!t) return;
        document.getElementById('st-name').value = t.name;
        document.getElementById('st-cat').value = t.category;
        document.getElementById('st-icon').value = t.icon || '';
        document.getElementById('st-maint').checked = !!t.is_maintenance;
        document.getElementById('st-active').checked = !!t.is_active;
      }
    }).catch(err => {
      Alerts.show('Error', 'Failed to load stop types: ' + err.message, 'error');
    });
  }

  async function submitStopType(id) {
    const body = {
      name: document.getElementById('st-name').value.trim(),
      category: document.getElementById('st-cat').value,
      icon: document.getElementById('st-icon').value.trim(),
      is_maintenance: document.getElementById('st-maint').checked,
      is_active: document.getElementById('st-active').checked
    };
    if (!body.name) { Alerts.show('Error', 'Name required', 'error'); return; }
    try {
      if (id) await API.put(`/downtime/stop-types/${id}`, body);
      else await API.post('/downtime/stop-types', body);
      closeModal('st-modal');
      Alerts.show('Saved', 'Stop type saved', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── All Downtime ── */
  async function renderAllDowntime(el) {
    const machines = await API.get('/machines');
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">⏸ All Downtime Records</div>
        <div class="section-actions"><span class="text-sm text-muted">Supervisors can edit any record at any time</span></div>
      </div>
      <div class="filter-bar">
        <label>Date:</label>
        <input type="date" id="dt-filter-date" value="${new Date().toISOString().split('T')[0]}" />
        <label>Machine:</label>
        <select id="dt-filter-machine">
          <option value="">All</option>
          ${machines.map(m => `<option value="${m.id}">${escHtml(m.name)}</option>`).join('')}
        </select>
        <button class="btn btn-primary btn-sm" onclick="SupervisorView.loadAllDowntime()">Search</button>
      </div>
      <div id="all-dt-table"><div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-sub">Click Search to load records</div></div></div>
    `;
    loadAllDowntime();
  }

  async function loadAllDowntime() {
    const date = document.getElementById('dt-filter-date')?.value;
    const machine_id = document.getElementById('dt-filter-machine')?.value;
    let url = '/downtime?';
    if (date) url += `date=${date}&`;
    if (machine_id) url += `machine_id=${machine_id}&`;

    const downtimes = await API.get(url);
    const stopTypes = await API.get('/downtime/stop-types');
    const el = document.getElementById('all-dt-table');
    if (!el) return;

    el.innerHTML = `
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Line</th><th>Machine</th><th>Stop Type</th><th>Started</th><th>Ended</th><th>Duration</th><th>Operator</th><th>Actions</th></tr></thead>
          <tbody>
            ${downtimes.length ? downtimes.map(d => `
              <tr>
                <td>${escHtml(d.line_name)}</td>
                <td>${escHtml(d.machine_name)}</td>
                <td><span class="badge ${d.is_maintenance ? 'badge-purple' : 'badge-amber'}">${escHtml(d.stop_type_name)}</span></td>
                <td>${formatDateTime(d.started_at)}</td>
                <td>${d.ended_at ? formatDateTime(d.ended_at) : '<span class="badge badge-red">Open</span>'}</td>
                <td>${d.duration_minutes ? Math.round(d.duration_minutes) + ' min' : '—'}</td>
                <td>${escHtml(d.operator_name)}</td>
                <td>
                  <button class="btn btn-sm btn-secondary" onclick="SupervisorView.editDowntime(${d.id})">✏ Edit</button>
                  ${!d.ended_at ? `<button class="btn btn-sm btn-success" onclick="SupervisorView.endDowntime(${d.id})">▶ End</button>` : ''}
                </td>
              </tr>
            `).join('') : '<tr><td colspan="8" class="table-empty">No records found.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  async function editDowntime(id) {
    const stopTypes = await API.get('/downtime/stop-types');
    const all = await API.get('/downtime');
    const dt = all.find(x => x.id === id);
    if (!dt) return;

    const modal = createModal('sup-edit-modal', 'Edit Downtime Record (Supervisor)', `
      <div class="form-group">
        <label>Stop Type</label>
        <select id="se-stop-type">
          ${stopTypes.map(st => `<option value="${st.id}" ${dt.stop_type_id === st.id ? 'selected' : ''}>${escHtml(st.name)}</option>`).join('')}
        </select>
      </div>
      <div class="grid-2">
        <div class="form-group"><label>Started At</label><input type="datetime-local" id="se-started" value="${dbToLocalInputVal(dt.started_at)}" /></div>
        <div class="form-group"><label>Ended At</label><input type="datetime-local" id="se-ended" value="${dbToLocalInputVal(dt.ended_at)}" /></div>
      </div>
      <div class="form-group"><label>Notes</label><textarea id="se-notes" rows="2">${escHtml(dt.notes||'')}</textarea></div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('sup-edit-modal') },
      { text: 'Save Changes', class: 'btn-primary', onclick: () => saveDowntime(id) }
    ]);
    document.body.appendChild(modal);
  }

  async function saveDowntime(id) {
    const body = {
      stop_type_id: document.getElementById('se-stop-type').value,
      started_at: document.getElementById('se-started').value?.replace('T', ' '),
      ended_at: document.getElementById('se-ended').value?.replace('T', ' ') || null,
      notes: document.getElementById('se-notes').value
    };
    try {
      await API.put(`/downtime/${id}`, body);
      closeModal('sup-edit-modal');
      Alerts.show('Saved', 'Record updated', 'success', 3000);
      loadAllDowntime();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  async function endDowntime(id) {
    try {
      await API.patch(`/downtime/${id}/end`, {});
      Alerts.show('Done', 'Downtime ended', 'success', 3000);
      loadAllDowntime();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── Seasons ── */
  async function renderSeasons(el) {
    const seasons = await API.get('/seasons');
    const active = seasons.find(s => !s.ended_at);
    el.innerHTML = `
      ${active ? `
        <div class="season-banner">
          <div class="season-banner-icon">🫐</div>
          <div class="season-banner-info">
            <div class="season-banner-name">Active: ${escHtml(active.name)}</div>
            <div class="season-banner-date">Started: ${formatDateTime(active.started_at)}</div>
          </div>
          <div class="season-banner-actions">
            <button class="btn btn-danger btn-sm" onclick="SupervisorView.endSeason()">⏹ End & Archive Season</button>
          </div>
        </div>
      ` : `
        <div style="text-align:center;padding:32px 0">
          <p style="color:var(--text-muted);margin-bottom:16px">No active season. Start a new one to begin tracking.</p>
          <button class="btn btn-success" onclick="SupervisorView.startSeason()">🌱 Start New Season</button>
        </div>
      `}
      <div class="section-header" style="margin-top:24px">
        <div class="section-title">📁 Season Archive</div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Season</th><th>Started</th><th>Ended</th><th>Archive</th></tr></thead>
          <tbody>
            ${seasons.filter(s => s.ended_at).map(s => `<tr>
              <td><strong>${escHtml(s.name)}</strong></td>
              <td>${formatDateTime(s.started_at)}</td>
              <td>${formatDateTime(s.ended_at)}</td>
              <td><code style="font-size:0.75rem;color:var(--text-muted)">${escHtml(s.archive_path||'')}</code></td>
            </tr>`).join('') || '<tr><td colspan="4" class="table-empty">No archived seasons yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  function startSeason() {
    const modal = createModal('season-start-modal', '🌱 Start New Season', `
      <div class="form-group"><label>Season Name *</label><input type="text" id="sn-name" placeholder="e.g. 2025 Q1, Season 2..." /></div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('season-start-modal') },
      { text: '▶ Start Season', class: 'btn-success', onclick: submitStartSeason }
    ]);
    document.body.appendChild(modal);
  }

  async function submitStartSeason() {
    const name = document.getElementById('sn-name').value.trim();
    if (!name) return;
    try {
      await API.post('/seasons/start', { name });
      closeModal('season-start-modal');
      Alerts.show('Season Started', name + ' is now active', 'success', 4000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  async function endSeason() {
    if (!confirm('⚠️ End and archive this season? All operational data will be archived and cleared. Users and configurations will be kept. This cannot be undone.')) return;
    try {
      const res = await API.post('/seasons/end', {});
      Alerts.show('Season Archived', res.message, 'success', 8000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── Escalation Config ── */
  async function renderEscalation(el) {
    const machines = await API.get('/machines');
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">🚨 Escalation Thresholds</div>
        <span class="text-sm text-muted">Set how long before an unresolved stop triggers alerts</span>
      </div>
      <div class="card">
        <div class="card-body">
          <table style="width:100%;border-collapse:collapse">
            ${machines.map(m => `
              <tr style="border-bottom:1px solid var(--border);padding:8px 0">
                <td style="padding:12px 0;font-weight:600;width:50%">${escHtml(m.name)}</td>
                <td style="padding:12px 0">
                  <div style="display:flex;align-items:center;gap:8px">
                    <input type="number" id="esc-${m.id}" min="5" max="480" style="width:80px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius-sm);padding:6px 10px;color:var(--text-primary);font-family:inherit;font-size:0.875rem" />
                    <span style="color:var(--text-secondary)">minutes</span>
                    <button class="btn btn-sm btn-primary" onclick="SupervisorView.saveEscalation(${m.id})">Save</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </table>
        </div>
      </div>
    `;
    // Load current configs
    for (const m of machines) {
      const config = await API.get(`/machines/${m.id}/escalation`);
      const inp = document.getElementById(`esc-${m.id}`);
      if (inp) inp.value = config.threshold_minutes || 30;
    }
  }

  async function saveEscalation(machineId) {
    const val = document.getElementById(`esc-${machineId}`)?.value;
    try {
      await API.put(`/machines/${machineId}/escalation`, { threshold_minutes: parseInt(val) });
      Alerts.show('Saved', 'Escalation threshold updated', 'success', 2000);
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  /* ── Export ── */
  function renderExport(el) {
    el.innerHTML = `
      <div class="section-header"><div class="section-title">📥 Data Export</div></div>
      <div class="grid-2" style="gap:20px">
        <div class="card">
          <div class="card-header"><div class="card-title">⏸ Downtime Log</div></div>
          <div class="card-body">
            <div class="form-group"><label>Filter by Date</label><input type="date" id="exp-dt-date" /></div>
            <div class="form-group"><label>Filter by Machine</label><select id="exp-dt-machine"><option value="">All</option></select></div>
            <button class="btn btn-primary btn-full" onclick="SupervisorView.exportDowntime()">📥 Download Excel</button>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">👥 User List</div></div>
          <div class="card-body">
            <p style="color:var(--text-secondary);margin-bottom:16px;font-size:0.875rem">Export all user accounts and roles.</p>
            <button class="btn btn-primary btn-full" onclick="SupervisorView.exportUsers()">📥 Download Excel</button>
          </div>
        </div>
      </div>
    `;
    API.get('/machines').then(machines => {
      const sel = document.getElementById('exp-dt-machine');
      if (sel) machines.forEach(m => sel.innerHTML += `<option value="${m.id}">${escHtml(m.name)}</option>`);
    });
  }

  function exportDowntime() {
    const token = localStorage.getItem('agrosync_token');
    const date = document.getElementById('exp-dt-date')?.value;
    const machine_id = document.getElementById('exp-dt-machine')?.value;
    let url = `/api/export/downtime?token=${token}&`;
    if (date) url += `date=${date}&`;
    if (machine_id) url += `machine_id=${machine_id}&`;
    window.location.href = url;
  }

  function exportUsers() {
    const token = localStorage.getItem('agrosync_token');
    window.location.href = `/api/export/users?token=${token}`;
  }

  return {
    render, switchTab,
    openUserModal, previewUserPhoto, submitUser, deactivateUser,
    openMachineModal, submitMachine, openLineModal, submitLine,
    openStopTypeModal, submitStopType,
    renameCategoryModal, submitRenameCategory,
    loadAllDowntime, editDowntime, saveDowntime, endDowntime,
    startSeason, submitStartSeason, endSeason,
    saveEscalation,
    exportDowntime, exportUsers
  };
})();
