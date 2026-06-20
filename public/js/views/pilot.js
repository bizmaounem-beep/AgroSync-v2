/* views/pilot.js — Pilot/Line Manager interface */
const PilotView = (() => {
  let currentTab = 'dashboard';
  let machines = [], lines = [], operators = [];

  function render() {
    const pt = document.getElementById('page-title');
    if (pt) pt.textContent = 'Pilot Dashboard';
    loadData();

    SocketClient.on('downtime:started', () => { if (currentTab === 'dashboard') renderTab(); });
    SocketClient.on('downtime:ended',   () => { if (currentTab === 'dashboard') renderTab(); });
    SocketClient.on('line:status-changed', () => { if (currentTab === 'lines') renderTab(); });
  }

  async function loadData() {
    try {
      [machines, lines, operators] = await Promise.all([
        API.get('/machines'),
        API.get('/lines'),
        API.get('/users/operators')
      ]);
      renderTab();
    } catch (err) {
      Alerts.show('Error', 'Failed to load pilot data', 'error');
    }
  }

  function switchTab(tab) {
    currentTab = tab;
    renderTab();
  }

  async function renderTab() {
    const content = document.getElementById('page-content');
    if (!content) return;
    switch (currentTab) {
      case 'dashboard':   await renderDashboard(content); break;
      case 'programs':    await renderPrograms(content); break;
      case 'catalogue':   await renderCatalogue(content); break;
      case 'history':     await renderHistory(content); break;
      case 'lines':       await renderLines(content); break;
      case 'assignments': await renderAssignments(content); break;
      case 'downtime':    await renderDowntime(content); break;
      case 'kpi':         await renderKPI(content); break;
    }
  }

  async function renderDashboard(el) {
    const today = new Date().toISOString().split('T')[0];
    const [downtimes, openStops] = await Promise.all([
      API.get(`/downtime?date=${today}`),
      API.get('/downtime?open_only=true')
    ]);

    const running = lines.filter(l => l.active_session_id).length;
    const stopped = openStops.length;

    el.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card green">
          <div class="stat-icon green">🟢</div>
          <div class="stat-body">
            <div class="stat-value">${running}</div>
            <div class="stat-label">Lines Running</div>
          </div>
        </div>
        <div class="stat-card red">
          <div class="stat-icon red">🔴</div>
          <div class="stat-body">
            <div class="stat-value">${stopped}</div>
            <div class="stat-label">Active Stops</div>
          </div>
        </div>
        <div class="stat-card amber">
          <div class="stat-icon amber">📋</div>
          <div class="stat-body">
            <div class="stat-value">${downtimes.length}</div>
            <div class="stat-label">Stops Today</div>
          </div>
        </div>
        <div class="stat-card blue">
          <div class="stat-icon blue">⏱</div>
          <div class="stat-body">
            <div class="stat-value">${Math.round(downtimes.reduce((s,d) => s+(d.duration_minutes||0),0))} min</div>
            <div class="stat-label">Total Downtime Today</div>
          </div>
        </div>
      </div>

      ${openStops.length ? `
        <div class="card" style="margin-bottom:20px">
          <div class="card-header">
            <div class="card-title">🔴 Active Stops (${openStops.length})</div>
          </div>
          <div class="table-wrapper">
            <table>
              <thead><tr>
                <th>Line</th><th>Machine</th><th>Stop Type</th><th>Started</th><th>Duration</th><th>Operator</th><th>Actions</th>
              </tr></thead>
              <tbody>
                ${openStops.map(d => `
                  <tr>
                    <td>${escHtml(d.line_name)}</td>
                    <td>${escHtml(d.machine_name)}</td>
                    <td><span class="badge badge-red">${escHtml(d.stop_type_name)}</span></td>
                    <td>${formatDateTime(d.started_at)}</td>
                    <td><span class="duration-badge long" id="dt-dur-${d.id}">...</span></td>
                    <td>${escHtml(d.operator_name)}</td>
                    <td>
                      <button class="btn btn-sm btn-secondary" onclick="PilotView.editStop(${d.id})">✏ Edit</button>
                      <button class="btn btn-sm btn-success" onclick="PilotView.endStop(${d.id})">▶ End</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      <div class="card">
        <div class="card-header"><div class="card-title">🏭 Line Overview</div></div>
        <div class="lines-grid" style="padding:16px">
          ${lines.map(l => {
            const openStop = openStops.find(d => d.line_id === l.id);
            const status = openStop ? 'stopped' : l.active_session_id ? 'running' : 'idle';
            return `
              <div class="line-card ${status}" style="cursor:default">
                <div class="line-card-header">
                  <div><div class="line-name">${escHtml(l.name)}</div><div class="line-machine">${escHtml(l.machine_name||'')}</div></div>
                  <div>${status === 'stopped' ? '<span class="pulse red"></span>' : status === 'running' ? '<span class="pulse"></span>' : ''}</div>
                </div>
                <div class="line-card-body">
                  ${openStop ? `<span class="badge badge-red">${escHtml(openStop.stop_type_name)}</span>` :
                    l.active_session_id ? `<span class="badge badge-green">🟢 Running</span>` :
                    `<span class="badge badge-gray">Idle</span>`}
                  ${l.operator_name ? `<div class="line-operator" style="margin-top:6px">👤 ${escHtml(l.operator_name)}</div>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // Live duration tickers
    openStops.forEach(d => {
      const el2 = document.getElementById(`dt-dur-${d.id}`);
      if (!el2) return;
      const start = new Date(d.started_at);
      const tick = () => {
        const secs = Math.floor((Date.now() - start) / 1000);
        el2.textContent = formatDuration(secs);
      };
      tick();
      setInterval(tick, 1000);
    });
  }

  // ─── Daily Programs Tab ───────────────────────────────────────────────────
  async function renderPrograms(el) {
    const today = new Date().toISOString().split('T')[0];
    const assignments = await API.get(`/programs/assignments?date=${today}`);

    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">📋 Today's Line Programs</div>
        <div class="section-actions">
          <button class="btn btn-primary btn-sm" onclick="PilotView.openProgramModal()">+ Assign Program to Line</button>
        </div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr>
            <th>Line</th><th>Machine</th><th>Catalogue Program</th><th>Clamshell Weight</th><th>Operator</th><th>Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${assignments.length ? assignments.map(a => `
              <tr>
                <td><strong>${escHtml(a.line_name)}</strong></td>
                <td>${escHtml(a.machine_name)}</td>
                <td>
                  <div style="display:flex; align-items:center; gap:8px;">
                    ${a.top_label_image_path ? `
                      <img src="${a.top_label_image_path}" alt="Top Label" style="width:36px; height:36px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${a.top_label_image_path}', '${escHtml(a.program_name)} (Top)')" title="View Top Label" />
                    ` : ''}
                    ${a.bottom_label_image_path ? `
                      <img src="${a.bottom_label_image_path}" alt="Bottom Label" style="width:36px; height:36px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${a.bottom_label_image_path}', '${escHtml(a.program_name)} (Bottom)')" title="View Bottom Label" />
                    ` : ''}
                    <span>${escHtml(a.program_name)}</span>
                  </div>
                </td>
                <td>${escHtml(a.clamshell_weight)}</td>
                <td>👤 ${escHtml(a.operator_name)}</td>
                <td>${a.is_started ? '<span class="badge badge-green">Sent</span>' : '<span class="badge badge-gray">Pending</span>'}</td>
                <td>
                  <div style="display:flex; gap:6px;">
                    ${!a.is_started ? `
                      <button class="btn btn-sm btn-success" onclick="PilotView.sendProgram(${a.id})">📤 Send to Operator</button>
                      <button class="btn btn-sm btn-secondary" onclick="PilotView.openProgramModal(${a.id})">✏️ Edit</button>
                      <button class="btn btn-sm btn-danger" onclick="PilotView.deleteProgramAssignment(${a.id})">🗑 Delete</button>
                    ` : `
                      <span style="color:var(--text-muted); font-size:0.875rem;">Sent at ${formatDateTime(a.started_at).split(',')[1] || ''}</span>
                    `}
                  </div>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="7" class="table-empty">No program assigned to any lines today. Create one above.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  function openProgramModal(assignmentId = null) {
    const isEdit = !!assignmentId;
    API.get('/programs').then(catalogue => {
      const modal = createModal('program-modal', isEdit ? 'Edit Program Assignment' : 'Assign Catalogue Program to Line', `
        <div class="form-group">
          <label>Machine *</label>
          <select id="prog-machine">
            <option value="">Select machine...</option>
            ${machines.map(m => `<option value="${m.id}">${escHtml(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Line *</label>
          <select id="prog-line">
            <option value="">Select line...</option>
          </select>
        </div>
        <div class="form-group">
          <label>Catalogue Program *</label>
          <select id="prog-template">
            <option value="">Select program...</option>
            ${catalogue.map(p => `<option value="${p.id}">${escHtml(p.name)} (Weight: ${escHtml(p.clamshell_weight)})</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Operator *</label>
          <select id="prog-operator">
            <option value="">Select operator...</option>
            ${operators.map(o => `<option value="${o.id}">${escHtml(o.full_name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Date *</label>
          <input type="date" id="prog-date" min="${new Date().toISOString().split('T')[0]}" value="${new Date().toISOString().split('T')[0]}" />
        </div>
      `, [
        { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('program-modal') },
        { text: isEdit ? 'Save Changes' : 'Assign Program', class: 'btn-primary', onclick: () => submitProgram(assignmentId) }
      ]);
      document.body.appendChild(modal);

      // Dynamic line binding
      const machSel = document.getElementById('prog-machine');
      const lineSel = document.getElementById('prog-line');

      const updateLines = (machineId, selectId = null) => {
        lineSel.innerHTML = '<option value="">Select line...</option>';
        if (machineId) {
          const filteredLines = lines.filter(l => l.machine_id === machineId);
          filteredLines.forEach(l => {
            const selectedAttr = (selectId && l.id === selectId) ? 'selected' : '';
            lineSel.innerHTML += `<option value="${l.id}" ${selectedAttr}>${escHtml(l.name)}</option>`;
          });
        }
      };

      if (machSel && lineSel) {
        machSel.addEventListener('change', function() {
          updateLines(parseInt(this.value));
        });
      }

      if (isEdit) {
        // Find assignment
        API.get('/programs/assignments').then(assignments => {
          const a = assignments.find(x => x.id === assignmentId);
          if (!a) return;
          machSel.value = a.machine_id || '';
          updateLines(a.machine_id, a.line_id);
          document.getElementById('prog-template').value = a.program_id;
          document.getElementById('prog-operator').value = a.operator_id;
          document.getElementById('prog-date').value = a.date;
        });
      }
    }).catch(err => {
      Alerts.show('Error', 'Failed to load catalogue programs: ' + err.message, 'error');
    });
  }

  async function submitProgram(assignmentId = null) {
    const program_id = document.getElementById('prog-template').value;
    const line_id = document.getElementById('prog-line').value;
    const operator_id = document.getElementById('prog-operator').value;
    const date = document.getElementById('prog-date').value;

    if (!program_id || !line_id || !operator_id || !date) {
      Alerts.show('Validation', 'Please fill in all required fields (*)', 'warning', 3000);
      return;
    }

    try {
      const payload = { program_id, line_id, operator_id, date };
      if (assignmentId) {
        await API.put(`/programs/assignments/${assignmentId}`, payload);
      } else {
        await API.post('/programs/assignments', payload);
      }
      closeModal('program-modal');
      Alerts.show('Success', assignmentId ? 'Assignment updated' : 'Program assigned to line', 'success', 3000);
      renderTab();
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  async function sendProgram(id) {
    try {
      await API.patch(`/programs/assignments/${id}/send`, {});
      Alerts.show('Success', 'Program sent to Operator line', 'success', 3000);
      renderTab();
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  async function deleteProgramAssignment(id) {
    if (!confirm('Are you sure you want to delete this program assignment?')) return;
    try {
      await API.delete(`/programs/assignments/${id}`);
      Alerts.show('Success', 'Program assignment deleted', 'success', 3000);
      renderTab();
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  // ─── Catalogue Templates Tab ──────────────────────────────────────────────
  async function renderCatalogue(el) {
    const catalogue = await API.get('/programs');

    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">🗂 Catalogue Templates</div>
        <div class="section-actions">
          <button class="btn btn-primary btn-sm" onclick="PilotView.openAddCatalogueModal()">+ Add Template</button>
        </div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr>
            <th>Top Label</th><th>Bottom Label</th><th>Program Name</th><th>Clamshell Weight</th><th>Date Created</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${catalogue.length ? catalogue.map(p => `
              <tr>
                <td style="vertical-align: middle;">
                  ${p.top_label_image_path ? `
                    <img src="${p.top_label_image_path}" alt="Top Label" style="width:48px; height:48px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${p.top_label_image_path}', '${escHtml(p.name)} (Top)')" title="Click to view Top Label" />
                  ` : '<span style="color:var(--text-muted); font-size:0.875rem;">None</span>'}
                </td>
                <td style="vertical-align: middle;">
                  ${p.bottom_label_image_path ? `
                    <img src="${p.bottom_label_image_path}" alt="Bottom Label" style="width:48px; height:48px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${p.bottom_label_image_path}', '${escHtml(p.name)} (Bottom)')" title="Click to view Bottom Label" />
                  ` : '<span style="color:var(--text-muted); font-size:0.875rem;">None</span>'}
                </td>
                <td style="vertical-align: middle;"><strong>${escHtml(p.name)}</strong></td>
                <td style="vertical-align: middle;">${escHtml(p.clamshell_weight)}</td>
                <td style="vertical-align: middle;">${formatDateTime(p.created_at)}</td>
                <td style="vertical-align: middle;">
                  <button class="btn btn-sm btn-danger" onclick="PilotView.deleteCatalogueProgram(${p.id})">🗑 Delete</button>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="6" class="table-empty">No catalogue templates created yet. Add one above.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  function openAddCatalogueModal() {
    const modal = createModal('catalogue-modal', 'Add Catalogue Program Template', `
      <div class="form-group">
        <label>Program Name *</label>
        <input type="text" id="cat-name" placeholder="e.g. Blueberry Premium" required />
      </div>
      <div class="form-group">
        <label>Clamshell Weight *</label>
        <input type="text" id="cat-weight" placeholder="e.g. 500g, 125g, 1kg" required />
      </div>
      <div class="form-group">
        <label>Top Label Image</label>
        <div class="photo-upload">
          <input type="file" id="cat-top-label-image" accept="image/*" onchange="PilotView.previewTopLabelPhoto(event)" />
          <div class="photo-upload-icon">📷</div>
          <div class="photo-upload-text">Upload top label image</div>
          <img id="top-label-photo-preview-img" class="photo-preview hidden" alt="Top Label preview" style="max-height:100px; margin-top:8px; border-radius:6px;" />
        </div>
      </div>
      <div class="form-group">
        <label>Bottom Label Image</label>
        <div class="photo-upload">
          <input type="file" id="cat-bottom-label-image" accept="image/*" onchange="PilotView.previewBottomLabelPhoto(event)" />
          <div class="photo-upload-icon">📷</div>
          <div class="photo-upload-text">Upload bottom label image</div>
          <img id="bottom-label-photo-preview-img" class="photo-preview hidden" alt="Bottom Label preview" style="max-height:100px; margin-top:8px; border-radius:6px;" />
        </div>
      </div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('catalogue-modal') },
      { text: 'Add Program', class: 'btn-primary', onclick: submitCatalogueProgram }
    ]);
    document.body.appendChild(modal);
  }

  function previewTopLabelPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const img = document.getElementById('top-label-photo-preview-img');
      if (img) {
        img.src = e.target.result;
        img.classList.remove('hidden');
      }
    };
    reader.readAsDataURL(file);
  }

  function previewBottomLabelPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const img = document.getElementById('bottom-label-photo-preview-img');
      if (img) {
        img.src = e.target.result;
        img.classList.remove('hidden');
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitCatalogueProgram() {
    const name = document.getElementById('cat-name').value;
    const weight = document.getElementById('cat-weight').value;
    const topFileInput = document.getElementById('cat-top-label-image');
    const bottomFileInput = document.getElementById('cat-bottom-label-image');

    if (!name || !weight) {
      Alerts.show('Validation', 'Name and Clamshell Weight are required', 'warning', 3000);
      return;
    }

    const fd = new FormData();
    fd.append('name', name);
    fd.append('clamshell_weight', weight);
    if (topFileInput?.files[0]) {
      fd.append('top_label_image', topFileInput.files[0]);
    }
    if (bottomFileInput?.files[0]) {
      fd.append('bottom_label_image', bottomFileInput.files[0]);
    }

    try {
      await API.post('/programs', fd, true);
      closeModal('catalogue-modal');
      Alerts.show('Success', 'Catalogue program template created', 'success', 3000);
      renderTab();
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  async function deleteCatalogueProgram(id) {
    if (!confirm('Are you sure you want to delete this catalogue template? This will delete it permanently.')) return;
    try {
      await API.delete(`/programs/${id}`);
      Alerts.show('Success', 'Catalogue program template deleted', 'success', 3000);
      renderTab();
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  function showLabelImage(url, name) {
    const modal = createModal('pilot-label-modal', escHtml(name) + ' Label Image', `
      <div style="text-align:center;">
        <img src="${url}" alt="${escHtml(name)} label" style="max-width:100%; max-height:70vh; border-radius:8px; box-shadow:0 4px 12px rgba(0,0,0,0.15); margin-top:8px;" />
      </div>
    `, [
      { text: 'Close', class: 'btn-secondary', onclick: () => closeModal('pilot-label-modal') }
    ]);
    document.body.appendChild(modal);
  }

  // ─── History Tab ──────────────────────────────────────────────────────────
  async function renderHistory(el) {
    const assignments = await API.get('/programs/assignments');

    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">📜 Program Assignment History</div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr>
            <th>Date</th><th>Machine / Line</th><th>Program Name</th><th>Weight</th><th>Operator</th><th>Season</th><th>Status</th>
          </tr></thead>
          <tbody>
            ${assignments.length ? assignments.map(a => `
              <tr>
                <td>${a.date}</td>
                <td><strong>${escHtml(a.machine_name)}</strong> / ${escHtml(a.line_name)}</td>
                <td>
                  <div style="display:flex; align-items:center; gap:8px;">
                    ${a.top_label_image_path ? `
                      <img src="${a.top_label_image_path}" alt="Top Label" style="width:32px; height:32px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${a.top_label_image_path}', '${escHtml(a.program_name)} (Top)')" title="View Top Label" />
                    ` : ''}
                    ${a.bottom_label_image_path ? `
                      <img src="${a.bottom_label_image_path}" alt="Bottom Label" style="width:32px; height:32px; object-fit:cover; border-radius:4px; border:1px solid var(--border); cursor:pointer;" onclick="PilotView.showLabelImage('${a.bottom_label_image_path}', '${escHtml(a.program_name)} (Bottom)')" title="View Bottom Label" />
                    ` : ''}
                    <span>${escHtml(a.program_name)}</span>
                  </div>
                </td>
                <td>${escHtml(a.clamshell_weight)}</td>
                <td>👤 ${escHtml(a.operator_name)}</td>
                <td><span class="badge badge-purple">${escHtml(a.season_name || 'No Season')}</span></td>
                <td>${a.is_started ? '<span class="badge badge-green">Sent</span>' : '<span class="badge badge-gray">Pending</span>'}</td>
              </tr>
            `).join('') : '<tr><td colspan="7" class="table-empty">No assignments found in history.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  // ─── Lines Tab ────────────────────────────────────────────────────────────
  async function renderLines(el) {
    const freshLines = await API.get('/lines');
    lines = freshLines;

    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">🏭 Line Management</div>
        <div class="section-actions"><span class="text-muted text-sm">Toggle lines active for today</span></div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Line</th><th>Machine</th><th>Active Today</th><th>Status</th></tr></thead>
          <tbody>
            ${lines.map(l => `
              <tr>
                <td><strong>${escHtml(l.name)}</strong></td>
                <td>${escHtml(l.machine_name||'')}</td>
                <td>
                  <label class="toggle toggle-wrap">
                    <input type="checkbox" ${l.active_today ? 'checked' : ''} onchange="PilotView.toggleLine(${l.id}, this.checked)" />
                    <span class="toggle-slider"></span>
                  </label>
                </td>
                <td>${l.is_active ? '<span class="badge badge-green">Active</span>' : '<span class="badge badge-gray">Inactive</span>'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function toggleLine(lineId, active) {
    try {
      await API.patch(`/lines/${lineId}/active-today`, { active_today: active });
      Alerts.show('Updated', `Line ${active ? 'activated' : 'deactivated'} for today`, 'success', 2000);
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  // ─── Operator Assignments Tab ─────────────────────────────────────────────
  async function renderAssignments(el) {
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">👥 Operator Assignments</div>
        <div class="section-actions"><span class="text-sm text-muted">Assign operators to multiple lines</span></div>
      </div>
      <div class="grid-2">
        ${lines.filter(l => l.active_today).map(line => `
          <div class="card">
            <div class="card-header">
              <div class="card-title">${escHtml(line.name)}</div>
              <button class="btn btn-sm btn-primary" onclick="PilotView.openAssignModal(${line.id}, '${escHtml(line.name)}')">+ Assign</button>
            </div>
            <div class="card-body" id="assignments-${line.id}">
              <div style="color:var(--text-muted);font-size:0.875rem">Loading...</div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    // Load assignments per line
    for (const line of lines.filter(l => l.active_today)) {
      const assignments = await API.get(`/lines/${line.id}/assignments`);
      const el2 = document.getElementById(`assignments-${line.id}`);
      if (!el2) continue;
      if (!assignments.length) {
        el2.innerHTML = `<div class="empty-state" style="padding:16px"><div class="empty-icon">👤</div><div class="empty-sub">No operators assigned</div></div>`;
      } else {
        el2.innerHTML = assignments.map(a => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
            <span>👤 ${escHtml(a.full_name)}</span>
            <button class="btn btn-sm btn-ghost" onclick="PilotView.removeAssignment(${line.id}, ${a.operator_id})">✕</button>
          </div>
        `).join('');
      }
    }
  }

  function openAssignModal(lineId, lineName) {
    const modal = createModal('assign-modal', `Assign Operator to ${lineName}`, `
      <div class="form-group">
        <label>Select Operator</label>
        <select id="assign-operator">
          <option value="">Choose operator...</option>
          ${operators.map(o => `<option value="${o.id}">${escHtml(o.full_name)} (${escHtml(o.username)})</option>`).join('')}
        </select>
      </div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('assign-modal') },
      { text: 'Assign', class: 'btn-primary', onclick: () => submitAssignment(lineId) }
    ]);
    document.body.appendChild(modal);
  }

  async function submitAssignment(lineId) {
    const opId = document.getElementById('assign-operator').value;
    if (!opId) return;
    try {
      await API.post(`/lines/${lineId}/assignments`, { operator_id: opId });
      closeModal('assign-modal');
      Alerts.show('Assigned', 'Operator assigned to line', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  async function removeAssignment(lineId, opId) {
    try {
      await API.delete(`/lines/${lineId}/assignments/${opId}`);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  // ─── Downtime Log Tab ─────────────────────────────────────────────────────
  async function renderDowntime(el) {
    const today = new Date().toISOString().split('T')[0];
    const downtimes = await API.get(`/downtime?date=${today}`);

    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">⏸ Today's Downtime Log</div>
        <div class="section-actions"><span class="text-sm text-muted">Pilots may edit today's records only</span></div>
      </div>
      <div class="table-wrapper">
        <table>
          <thead><tr>
            <th>Line</th><th>Stop Type</th><th>Started</th><th>Ended</th><th>Duration</th><th>Operator</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${downtimes.length ? downtimes.map(d => `
              <tr>
                <td>${escHtml(d.line_name)}</td>
                <td><span class="badge ${d.is_maintenance ? 'badge-purple' : 'badge-amber'}">${escHtml(d.stop_type_name)}</span></td>
                <td>${formatDateTime(d.started_at)}</td>
                <td>${d.ended_at ? formatDateTime(d.ended_at) : '<span class="badge badge-red">Open</span>'}</td>
                <td>${d.duration_minutes ? `<span class="duration-badge">${Math.round(d.duration_minutes)} min</span>` : '—'}</td>
                <td>${escHtml(d.operator_name)}</td>
                <td>
                  <button class="btn btn-sm btn-secondary" onclick="PilotView.editStop(${d.id})">✏ Edit</button>
                  ${!d.ended_at ? `<button class="btn btn-sm btn-success" onclick="PilotView.endStop(${d.id})">▶ End</button>` : ''}
                </td>
              </tr>
            `).join('') : '<tr><td colspan="7" class="table-empty">No downtime records for today.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  async function editStop(downtimeId) {
    const stopTypes = await API.get('/downtime/stop-types');
    const allDt = await API.get('/downtime');
    const dt = allDt.find(x => x.id === downtimeId);
    if (!dt) return;

    const modal = createModal('edit-stop-modal', 'Edit Downtime Record', `
      <div class="form-group">
        <label>Stop Type</label>
        <select id="edit-stop-type">
          ${stopTypes.map(st => `<option value="${st.id}" ${dt.stop_type_id === st.id ? 'selected' : ''}>${escHtml(st.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Started At</label>
        <input type="datetime-local" id="edit-started" value="${dt.started_at?.replace(' ','T')?.slice(0,16)||''}" />
      </div>
      <div class="form-group">
        <label>Ended At</label>
        <input type="datetime-local" id="edit-ended" value="${dt.ended_at?.replace(' ','T')?.slice(0,16)||''}" />
      </div>
      <div class="form-group">
        <label>Notes</label>
        <textarea id="edit-notes" rows="2">${escHtml(dt.notes||'')}</textarea>
      </div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('edit-stop-modal') },
      { text: 'Save Changes', class: 'btn-primary', onclick: () => saveStop(downtimeId) }
    ]);
    document.body.appendChild(modal);
  }

  async function saveStop(id) {
    const body = {
      stop_type_id: document.getElementById('edit-stop-type').value,
      started_at: document.getElementById('edit-started').value?.replace('T', ' '),
      ended_at: document.getElementById('edit-ended').value?.replace('T', ' ') || null,
      notes: document.getElementById('edit-notes').value
    };
    try {
      await API.put(`/downtime/${id}`, body);
      closeModal('edit-stop-modal');
      Alerts.show('Saved', 'Downtime record updated', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  async function endStop(downtimeId) {
    try {
      await API.patch(`/downtime/${downtimeId}/end`, {});
      Alerts.show('Stopped', 'Downtime ended', 'success', 3000);
      renderTab();
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  // ─── KPI Tab ──────────────────────────────────────────────────────────────
  async function renderKPI(el) {
    el.innerHTML = `
      <div class="section-header">
        <div class="section-title">📈 KPI Configuration & Results</div>
      </div>
      ${machines.map(m => `
        <div class="card" style="margin-bottom:16px" id="kpi-card-${m.id}">
          <div class="card-header">
            <div class="card-title">⚙️ ${escHtml(m.name)}</div>
            <button class="btn btn-sm btn-outline" onclick="PilotView.loadKPI(${m.id})">Calculate</button>
          </div>
          <div class="card-body">
            <div class="form-group" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
              <label style="margin:0">KPI Filter:</label>
              <label class="toggle-wrap">
                <label class="toggle">
                  <input type="checkbox" id="kpi-filter-${m.id}" onchange="PilotView.saveKPIConfig(${m.id}, this.checked)" />
                  <span class="toggle-slider"></span>
                </label>
                <span class="toggle-label">Technical faults only (MTBF/MTTR)</span>
              </label>
            </div>
            <div id="kpi-result-${m.id}" style="margin-top:12px;color:var(--text-muted);font-size:0.875rem">
              Click "Calculate" to view KPIs
            </div>
          </div>
        </div>
      `).join('')}
    `;

    // Load existing configs
    for (const m of machines) {
      const config = await API.get(`/machines/${m.id}/kpi`);
      const cb = document.getElementById(`kpi-filter-${m.id}`);
      if (cb) cb.checked = !!config.use_technical_only;
    }
  }

  async function loadKPI(machineId) {
    try {
      const kpi = await API.get(`/kpi/machine/${machineId}`);
      const el = document.getElementById(`kpi-result-${machineId}`);
      if (!el) return;
      el.innerHTML = `
        <div class="stats-grid" style="margin:0">
          <div class="stat-card blue">
            <div class="stat-icon blue">⏱</div>
            <div class="stat-body">
              <div class="stat-value">${kpi.mtbf !== null ? kpi.mtbf + ' min' : 'N/A'}</div>
              <div class="stat-label">MTBF</div>
            </div>
          </div>
          <div class="stat-card amber">
            <div class="stat-icon amber">🔧</div>
            <div class="stat-body">
              <div class="stat-value">${kpi.mttr !== null ? kpi.mttr + ' min' : 'N/A'}</div>
              <div class="stat-label">MTTR</div>
            </div>
          </div>
          <div class="stat-card red">
            <div class="stat-icon red">🚨</div>
            <div class="stat-body">
              <div class="stat-value">${kpi.fault_count}</div>
              <div class="stat-label">Total Faults</div>
            </div>
          </div>
          <div class="stat-card purple">
            <div class="stat-icon purple">⏰</div>
            <div class="stat-body">
              <div class="stat-value">${kpi.total_downtime_minutes} min</div>
              <div class="stat-label">Total Downtime</div>
            </div>
          </div>
        </div>
      `;
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  async function saveKPIConfig(machineId, techOnly) {
    try {
      await API.put(`/machines/${machineId}/kpi`, { use_technical_only: techOnly });
      Alerts.show('Saved', 'KPI configuration updated', 'success', 2000);
    } catch (err) { Alerts.show('Error', err.message, 'error'); }
  }

  function destroy() {
    SocketClient.off('downtime:started');
    SocketClient.off('downtime:ended');
    SocketClient.off('line:status-changed');
  }

  return {
    render, switchTab, toggleLine,
    sendProgram, openProgramModal, submitProgram,
    openAssignModal, submitAssignment, removeAssignment,
    editStop, saveStop, endStop, loadKPI, saveKPIConfig,
    deleteProgramAssignment,
    renderCatalogue, openAddCatalogueModal, submitCatalogueProgram, previewTopLabelPhoto, previewBottomLabelPhoto, deleteCatalogueProgram, showLabelImage,
    renderHistory, destroy
  };
})();
