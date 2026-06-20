/* views/operator.js — Operator production interface */
const OperatorView = (() => {
  let state = {
    lines: [],
    activeDowntimes: {},    // line_id -> downtime obj
    activeSessions: {},     // line_id -> session obj
    stopTypes: [],
    timers: {},             // line_id -> interval
    currentPhoto: null,
  };

  function render() {
    const pt = document.getElementById('page-title');
    if (pt) pt.textContent = 'My Production Lines';
    const content = document.getElementById('page-content');
    content.innerHTML = `
      <div id="operator-loading" style="text-align:center;padding:48px;">
        <div style="font-size:2rem;animation:spin 1s linear infinite;display:inline-block">⟳</div>
        <p style="margin-top:12px;color:var(--text-secondary)">Loading your lines...</p>
      </div>
      <div id="operator-content" class="hidden"></div>
    `;
    loadLines();

    // Real-time updates
    SocketClient.on('downtime:started', onDowntimeStarted);
    SocketClient.on('downtime:ended', onDowntimeEnded);
    SocketClient.on('session:started', onSessionStarted);
    SocketClient.on('session:ended', onSessionEnded);
    SocketClient.on('program:sent', loadLines);
  }

  async function loadLines() {
    try {
      const [lines, stopTypes] = await Promise.all([
        API.get('/lines'),
        API.get('/downtime/stop-types')
      ]);
      state.lines = lines;
      state.stopTypes = stopTypes;

      // Load current open downtimes and sessions
      for (const line of lines) {
        const downtimes = await API.get(`/downtime?line_id=${line.id}&open_only=true`);
        if (downtimes?.length) state.activeDowntimes[line.id] = downtimes[0];
        if (line.active_session_id) {
          state.activeSessions[line.id] = { id: line.active_session_id, started_at: line.session_started };
        }
      }

      renderLines();
    } catch (err) {
      Alerts.show('Error', 'Failed to load lines: ' + err.message, 'error');
    }
  }

  function renderLines() {
    const loading = document.getElementById('operator-loading');
    const content = document.getElementById('operator-content');
    loading.classList.add('hidden');
    content.classList.remove('hidden');

    if (!state.lines.length) {
      content.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📋</div>
          <div class="empty-title">No Lines Assigned</div>
          <div class="empty-sub">Your pilot has not activated any lines for you today.</div>
        </div>`;
      return;
    }

    content.innerHTML = `
      <div class="lines-grid" id="lines-grid">
        ${state.lines.map(l => renderLineCard(l)).join('')}
      </div>
    `;

    // Attach event listeners
    state.lines.forEach(line => {
      attachLineEvents(line.id);
      // Start timers if already in session/downtime
      if (state.activeSessions[line.id]) startSessionTimer(line.id);
      if (state.activeDowntimes[line.id]) startDowntimeTimer(line.id);
    });
  }

  function renderLineCard(line) {
    const session = state.activeSessions[line.id];
    const downtime = state.activeDowntimes[line.id];
    const isRunning = !!session && !downtime;
    const isStopped = !!downtime;
    const statusClass = isStopped ? 'stopped' : (isRunning ? 'running' : 'idle');
    const statusLabel = isStopped ? '🔴 Stopped' : (isRunning ? '🟢 Running' : '⚪ Idle');

    return `
      <div class="line-card ${statusClass}" id="line-card-${line.id}">
        <div class="line-card-header">
          <div>
            <div class="line-name">${escHtml(line.name)}</div>
            <div class="line-machine">${escHtml(line.machine_name || '')}</div>
          </div>
          <div class="line-status-indicator" id="status-${line.id}">
            ${isStopped ? '<span class="pulse red"></span>' : isRunning ? '<span class="pulse"></span>' : ''}
            ${statusLabel}
          </div>
        </div>

        <div class="line-card-body">
          ${isStopped ? `
            <div style="margin-bottom:8px">
              <span class="badge badge-red">⏸ ${escHtml(downtime?.stop_type_name || 'Stopped')}</span>
            </div>
            <div class="timer-display" id="timer-${line.id}">00:00:00</div>
          ` : isRunning ? `
            <div class="timer-display running-timer" id="timer-${line.id}">
              🟢 <span id="session-timer-${line.id}">Running</span>
            </div>
          ` : line.pending_program_id ? `
            <div style="margin-bottom:8px">
              <span class="badge badge-blue">📋 Pending Program</span>
            </div>
            <div style="color:var(--text-muted);font-size:0.875rem">Accept to begin production</div>
          ` : `
            <div style="color:var(--text-muted);font-size:0.875rem">Press Start to begin production</div>
          `}

          ${line.pending_program_id ? `
            <div class="program-info-box" style="margin-top:12px; padding:10px; background: rgba(0,0,0,0.02); border-radius:8px; border: 1px solid var(--border);">
              <div style="font-size:0.75rem; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-muted); margin-bottom:6px; font-weight:600;">📋 Assigned Program</div>
              <div style="display:flex; gap:10px; align-items:center;">
                ${line.pending_program_top_image ? `
                  <img src="${line.pending_program_top_image}" alt="Top Label" style="width:44px; height:44px; object-fit:cover; border-radius:4px; border: 1px solid var(--border); cursor:pointer;" onclick="event.stopPropagation(); OperatorView.showLabelImage('${line.pending_program_top_image}', '${escHtml(line.pending_program_name)} (Top)')" title="Click to view Top Label" />
                ` : ''}
                ${line.pending_program_bottom_image ? `
                  <img src="${line.pending_program_bottom_image}" alt="Bottom Label" style="width:44px; height:44px; object-fit:cover; border-radius:4px; border: 1px solid var(--border); cursor:pointer;" onclick="event.stopPropagation(); OperatorView.showLabelImage('${line.pending_program_bottom_image}', '${escHtml(line.pending_program_name)} (Bottom)')" title="Click to view Bottom Label" />
                ` : ''}
                <div>
                  <div style="font-weight:600; font-size:0.9rem; color:var(--text-main);">${escHtml(line.pending_program_name)}</div>
                  <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                    Weight: <strong>${escHtml(line.pending_program_weight)}</strong>
                  </div>
                </div>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="line-card-actions">
          ${!session ? `
            <button class="btn btn-success btn-sm" id="btn-start-session-${line.id}" onclick="OperatorView.startSession(${line.id}, ${line.pending_program_id || 'null'})">
              ${line.pending_program_id ? '▶ Accept & Start Production' : '▶ Start Production'}
            </button>
          ` : ''}
          ${session && !downtime ? `
            <button class="btn btn-danger btn-sm" id="btn-start-stop-${line.id}" onclick="OperatorView.openStopModal(${line.id})">
              ⏸ Log Stop
            </button>
            <button class="btn btn-secondary btn-sm" onclick="OperatorView.endSession(${line.id}, ${session.id})">
              ■ End Session
            </button>
          ` : ''}
          ${downtime ? `
            <button class="btn btn-success btn-sm" id="btn-end-stop-${line.id}" onclick="OperatorView.endStop(${line.id}, ${downtime.id})">
              ▶ End Stop
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }

  function attachLineEvents(lineId) { /* events bound via onclick in HTML */ }

  async function startSession(lineId, programId = null) {
    const btn = document.getElementById(`btn-start-session-${lineId}`);
    if (btn) btn.disabled = true;
    try {
      const payload = { line_id: lineId };
      if (programId) payload.program_id = programId;
      const res = await API.post('/downtime/sessions/start', payload);
      state.activeSessions[lineId] = { id: res.session_id, started_at: new Date().toISOString() };
      refreshLineCard(lineId);
      startSessionTimer(lineId);
      Alerts.show('Production Started', `Session started on line`, 'success', 3000);
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
      if (btn) btn.disabled = false;
    }
  }

  async function endSession(lineId, sessionId) {
    if (!confirm('End this production session?')) return;
    try {
      await API.patch(`/downtime/sessions/${sessionId}/end`, {});
      delete state.activeSessions[lineId];
      clearTimer(lineId);
      refreshLineCard(lineId);
      Alerts.show('Session Ended', 'Production session closed', 'info', 3000);
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  function openStopModal(lineId) {
    const line = state.lines.find(l => l.id === lineId);
    const categorized = {};
    state.stopTypes.forEach(st => {
      if (!categorized[st.category]) categorized[st.category] = [];
      categorized[st.category].push(st);
    });

    const modal = createModal('log-stop-modal', `Log Downtime — ${escHtml(line?.name || '')}`, `
      <div class="form-group">
        <label>Stop Type *</label>
        <select id="stop-type-select" required>
          <option value="">Select stop type...</option>
          ${Object.entries(categorized).map(([cat, types]) => `
            <optgroup label="${escHtml(cat.toUpperCase())}">
              ${types.map(t => `<option value="${t.id}">${escHtml(t.name)}</option>`).join('')}
            </optgroup>
          `).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Notes (optional)</label>
        <textarea id="stop-notes" rows="2" placeholder="Describe the issue..."></textarea>
      </div>
      <div class="form-group">
        <label>Fault Photo (optional)</label>
        <div class="photo-upload" id="photo-drop">
          <input type="file" id="stop-photo" accept="image/*" capture="environment" onchange="OperatorView.previewPhoto(event)" />
          <div class="photo-upload-icon">📷</div>
          <div class="photo-upload-text">Tap to take/upload a photo</div>
          <img id="photo-preview-img" class="photo-preview hidden" alt="Fault photo preview" />
        </div>
      </div>
    `, [
      { text: 'Cancel', class: 'btn-secondary', onclick: () => closeModal('log-stop-modal') },
      { text: '⏸ Log Stop', class: 'btn-danger', onclick: () => submitStop(lineId) }
    ]);
    document.body.appendChild(modal);
  }

  function previewPhoto(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const img = document.getElementById('photo-preview-img');
      img.src = e.target.result;
      img.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  }

  async function submitStop(lineId) {
    const stopTypeId = document.getElementById('stop-type-select').value;
    const notes = document.getElementById('stop-notes').value;
    const photoInput = document.getElementById('stop-photo');

    if (!stopTypeId) { Alerts.show('Validation', 'Please select a stop type', 'warning', 3000); return; }

    const session = state.activeSessions[lineId];
    const fd = new FormData();
    fd.append('line_id', lineId);
    fd.append('stop_type_id', stopTypeId);
    if (notes) fd.append('notes', notes);
    if (session) fd.append('session_id', session.id);
    if (photoInput?.files[0]) fd.append('photo', photoInput.files[0]);

    try {
      const downtime = await API.post('/downtime/start', fd, true);
      state.activeDowntimes[lineId] = downtime;
      closeModal('log-stop-modal');
      refreshLineCard(lineId);
      startDowntimeTimer(lineId);
      Alerts.show('Stop Logged', `Downtime recorded`, 'warning', 4000);
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  async function endStop(lineId, downtimeId) {
    try {
      await API.patch(`/downtime/${downtimeId}/end`, {});
      const downtime = state.activeDowntimes[lineId];
      delete state.activeDowntimes[lineId];
      clearTimer(lineId);
      refreshLineCard(lineId);
      Alerts.show('Stop Ended', 'Production resumed', 'success', 3000);
    } catch (err) {
      Alerts.show('Error', err.message, 'error');
    }
  }

  function startDowntimeTimer(lineId) {
    const downtime = state.activeDowntimes[lineId];
    if (!downtime) return;
    clearTimer(lineId);
    const startTime = new Date(downtime.started_at);
    state.timers[lineId] = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      const el = document.getElementById(`timer-${lineId}`);
      if (el) el.textContent = formatDuration(elapsed);
    }, 1000);
  }

  function startSessionTimer(lineId) {
    const session = state.activeSessions[lineId];
    if (!session || state.activeDowntimes[lineId]) return;
    const el = document.getElementById(`session-timer-${lineId}`);
    if (!el) return;
    const startTime = new Date(session.started_at);
    setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      el.textContent = formatDuration(elapsed);
    }, 1000);
  }

  function clearTimer(lineId) {
    if (state.timers[lineId]) { clearInterval(state.timers[lineId]); delete state.timers[lineId]; }
  }

  function refreshLineCard(lineId) {
    const line = state.lines.find(l => l.id === lineId);
    if (!line) return;
    const card = document.getElementById(`line-card-${lineId}`);
    if (!card) return;
    card.outerHTML = renderLineCard(line);
    if (state.activeSessions[lineId]) startSessionTimer(lineId);
    if (state.activeDowntimes[lineId]) startDowntimeTimer(lineId);
  }

  function onDowntimeStarted(data) {
    const line = state.lines.find(l => l.id === data.line_id);
    if (!line) return;
    state.activeDowntimes[data.line_id] = data;
    refreshLineCard(data.line_id);
    startDowntimeTimer(data.line_id);
  }

  function onDowntimeEnded(data) {
    delete state.activeDowntimes[data.line_id];
    clearTimer(data.line_id);
    refreshLineCard(data.line_id);
  }

  function onSessionStarted(data) {
    const line = state.lines.find(l => l.id === data.line_id);
    if (!line) return;
    state.activeSessions[data.line_id] = { id: data.session_id, started_at: new Date().toISOString() };
    refreshLineCard(data.line_id);
  }

  function onSessionEnded(data) { /* handled elsewhere */ }

  function showLabelImage(url, name) {
    const modal = createModal('label-image-modal', escHtml(name) + ' Label Image', `
      <div style="text-align:center;">
        <img src="${url}" alt="${escHtml(name)} label" style="max-width:100%; max-height:70vh; border-radius:8px; box-shadow:0 4px 12px rgba(0,0,0,0.15); margin-top:8px;" />
      </div>
    `, [
      { text: 'Close', class: 'btn-secondary', onclick: () => closeModal('label-image-modal') }
    ]);
    document.body.appendChild(modal);
  }

  function destroy() {
    Object.keys(state.timers).forEach(id => clearInterval(state.timers[id]));
    state.timers = {};
    SocketClient.off('downtime:started', onDowntimeStarted);
    SocketClient.off('downtime:ended', onDowntimeEnded);
    SocketClient.off('program:sent', loadLines);
  }

  return { render, startSession, endSession, openStopModal, submitStop, endStop, previewPhoto, destroy, showLabelImage };
})();
