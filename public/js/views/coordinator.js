/* views/coordinator.js — Strategic analytics dashboard */
const CoordinatorView = (() => {
  let refreshInterval = null;
  let currentTab = 'dashboard';

  function render() {
    const pt = document.getElementById('page-title');
    if (pt) pt.textContent = 'Coordinator Dashboard';
    renderTab();

    SocketClient.on('downtime:started', () => { if (currentTab === 'dashboard') renderTab(); });
    SocketClient.on('downtime:ended',   () => { if (currentTab === 'dashboard') renderTab(); });
    SocketClient.on('session:started',  () => { if (currentTab === 'dashboard') renderTab(); });
  }

  function switchTab(tab) {
    currentTab = tab;
    if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
    renderTab();
  }

  async function renderTab() {
    const content = document.getElementById('page-content');
    if (!content) return;
    switch (currentTab) {
      case 'dashboard': await renderDashboard(content); break;
      case 'kpi':       await renderKPIAnalysis(content); break;
      case 'export':    renderExport(content); break;
    }
  }

  async function renderDashboard(el) {
    try {
      const data = await API.get('/kpi/dashboard');
      const { activeSessions, openDowntimes, todayStats, kpiSummary } = data;

      el.innerHTML = `
        <!-- Top KPIs -->
        <div class="stats-grid">
          <div class="stat-card green">
            <div class="stat-icon green">🏭</div>
            <div class="stat-body">
              <div class="stat-value">${activeSessions.length}</div>
              <div class="stat-label">Active Sessions</div>
              <div class="stat-sub">Lines currently producing</div>
            </div>
          </div>
          <div class="stat-card red">
            <div class="stat-icon red">🔴</div>
            <div class="stat-body">
              <div class="stat-value">${openDowntimes.length}</div>
              <div class="stat-label">Live Stoppages</div>
              <div class="stat-sub">Lines currently down</div>
            </div>
          </div>
          <div class="stat-card amber">
            <div class="stat-icon amber">📋</div>
            <div class="stat-body">
              <div class="stat-value">${todayStats?.total_faults || 0}</div>
              <div class="stat-label">Faults Today</div>
              <div class="stat-sub">${todayStats?.affected_lines || 0} lines affected</div>
            </div>
          </div>
          <div class="stat-card blue">
            <div class="stat-icon blue">⏱</div>
            <div class="stat-body">
              <div class="stat-value">${Math.round(todayStats?.total_downtime || 0)}<span style="font-size:1rem;font-weight:500"> min</span></div>
              <div class="stat-label">Total Downtime Today</div>
            </div>
          </div>
        </div>

        <!-- Live Stoppages -->
        ${openDowntimes.length ? `
          <div class="card" style="margin-bottom:20px">
            <div class="card-header">
              <div class="card-title">🔴 Live Stoppages <span class="pulse red" style="margin-left:8px"></span></div>
            </div>
            <div class="table-wrapper">
              <table>
                <thead><tr><th>Machine</th><th>Line</th><th>Stop Type</th><th>Started</th><th>Duration</th></tr></thead>
                <tbody>
                  ${openDowntimes.map(d => `
                    <tr>
                      <td>${escHtml(d.machine_name)}</td>
                      <td>${escHtml(d.line_name)}</td>
                      <td><span class="badge badge-red">${escHtml(d.stop_type_name)}</span></td>
                      <td>${formatDateTime(d.started_at)}</td>
                      <td><span class="duration-badge long" id="c-dur-${d.id}">...</span></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}

        <!-- Machine KPI Summary -->
        <div class="section-header">
          <div class="section-title">📈 Today's KPI by Machine</div>
        </div>
        <div class="table-wrapper">
          <table>
            <thead><tr><th>Machine</th><th>Faults</th><th>Total Downtime</th><th>MTBF</th><th>MTTR</th></tr></thead>
            <tbody>
              ${kpiSummary.map(k => `
                <tr>
                  <td><strong>${escHtml(k.machine_name)}</strong></td>
                  <td><span class="badge ${k.fault_count > 0 ? 'badge-red' : 'badge-green'}">${k.fault_count}</span></td>
                  <td>${k.total_downtime_minutes} min</td>
                  <td>${k.mtbf !== null ? `<span class="badge badge-blue">${k.mtbf} min</span>` : '<span class="badge badge-gray">N/A</span>'}</td>
                  <td>${k.mttr !== null ? `<span class="badge badge-amber">${k.mttr} min</span>` : '<span class="badge badge-gray">N/A</span>'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <!-- Active Sessions -->
        ${activeSessions.length ? `
          <div class="section-header" style="margin-top:24px">
            <div class="section-title">🟢 Active Production Sessions</div>
          </div>
          <div class="lines-grid">
            ${activeSessions.map(s => `
              <div class="line-card running">
                <div class="line-card-header">
                  <div>
                    <div class="line-name">${escHtml(s.line_name)}</div>
                    <div class="line-machine">${escHtml(s.machine_name)}</div>
                  </div>
                  <span class="pulse"></span>
                </div>
                <div class="line-card-body">
                  <div class="line-operator">👤 ${escHtml(s.operator_name)}</div>
                  <div class="timer-display running-timer" style="font-size:1.25rem;margin-top:6px" id="cs-timer-${s.id}">⟳</div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      `;

      // Live duration tickers
      openDowntimes.forEach(d => {
        const el2 = document.getElementById(`c-dur-${d.id}`);
        if (!el2) return;
        const start = new Date(d.started_at);
        setInterval(() => {
          el2.textContent = formatDuration(Math.floor((Date.now() - start) / 1000));
        }, 1000);
      });

      activeSessions.forEach(s => {
        const el2 = document.getElementById(`cs-timer-${s.id}`);
        if (!el2) return;
        const start = new Date(s.started_at);
        setInterval(() => {
          el2.textContent = '🕐 ' + formatDuration(Math.floor((Date.now() - start) / 1000));
        }, 1000);
      });

    } catch (err) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">❌</div><div class="empty-sub">Failed to load dashboard: ${escHtml(err.message)}</div></div>`;
    }
  }

  async function renderKPIAnalysis(el) {
    const machines = await API.get('/machines');
    el.innerHTML = `
      <div class="section-header"><div class="section-title">📈 KPI Analysis</div></div>
      <div class="filter-bar" style="margin-bottom:20px">
        <label>Filter by Date:</label>
        <input type="date" id="kpi-date" />
        <label>Or Month:</label>
        <input type="month" id="kpi-month" />
        <button class="btn btn-primary btn-sm" onclick="CoordinatorView.loadKPIAnalysis()">Calculate</button>
        <button class="btn btn-secondary btn-sm" onclick="CoordinatorView.clearFilters()">Clear</button>
      </div>
      <div id="kpi-results">
        <div class="empty-state">
          <div class="empty-icon">📊</div>
          <div class="empty-sub">Select filters and click Calculate</div>
        </div>
      </div>
    `;
  }

  async function loadKPIAnalysis() {
    const date = document.getElementById('kpi-date')?.value;
    const month = document.getElementById('kpi-month')?.value;
    let url = '/kpi/all?';
    if (date) url += `date=${date}&`;
    if (month) url += `month=${month}&`;

    const kpis = await API.get(url);
    const el = document.getElementById('kpi-results');
    if (!el) return;

    el.innerHTML = `
      <div class="stats-grid">
        ${kpis.map(k => `
          <div class="card">
            <div class="card-header"><div class="card-title">⚙️ ${escHtml(k.machine_name)}</div></div>
            <div class="card-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                <div style="text-align:center;padding:16px;background:var(--bg-elevated);border-radius:var(--radius)">
                  <div style="font-size:1.5rem;font-weight:800;color:var(--blue)">${k.mtbf !== null ? k.mtbf : '—'}</div>
                  <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">MTBF (min)</div>
                </div>
                <div style="text-align:center;padding:16px;background:var(--bg-elevated);border-radius:var(--radius)">
                  <div style="font-size:1.5rem;font-weight:800;color:var(--amber)">${k.mttr !== null ? k.mttr : '—'}</div>
                  <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">MTTR (min)</div>
                </div>
                <div style="text-align:center;padding:12px;background:var(--bg-elevated);border-radius:var(--radius)">
                  <div style="font-size:1.25rem;font-weight:700;color:var(--red)">${k.fault_count}</div>
                  <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">Faults</div>
                </div>
                <div style="text-align:center;padding:12px;background:var(--bg-elevated);border-radius:var(--radius)">
                  <div style="font-size:1.25rem;font-weight:700;color:var(--purple)">${k.total_downtime_minutes}</div>
                  <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">Downtime (min)</div>
                </div>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function clearFilters() {
    const date = document.getElementById('kpi-date');
    const month = document.getElementById('kpi-month');
    if (date) date.value = '';
    if (month) month.value = '';
  }

  function renderExport(el) {
    el.innerHTML = `
      <div class="section-header"><div class="section-title">📥 Export Reports</div></div>
      <div style="max-width:600px; margin:0 auto;">
        <div class="card">
          <div class="card-header"><div class="card-title">⏸ Downtime Report</div></div>
          <div class="card-body">
            <div class="form-group"><label>Filter by Date</label><input type="date" id="c-exp-dt-date" /></div>
            <p style="color:var(--text-secondary);font-size:0.875rem;margin-bottom:16px">Exports all downtime records and KPI summaries for the selected period.</p>
            <button class="btn btn-primary btn-full" onclick="CoordinatorView.exportDowntime()">📥 Download Downtime Excel</button>
          </div>
        </div>
      </div>
    `;
  }

  function exportDowntime() {
    const token = localStorage.getItem('agrosync_token');
    const date = document.getElementById('c-exp-dt-date')?.value;
    let url = `/api/export/downtime?token=${token}&`;
    if (date) url += `date=${date}&`;
    window.location.href = url;
  }

  function destroy() {
    if (refreshInterval) clearInterval(refreshInterval);
  }

  return { render, switchTab, loadKPIAnalysis, clearFilters, exportDowntime, destroy };
})();
