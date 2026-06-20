/* alerts.js — Toast notifications & audio alerts */
const Alerts = (() => {
  let alertCount = 0;
  const overlay = document.getElementById('alert-overlay');

  // Create audio context for alert tones
  function playAlertSound(type = 'warning') {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const freqs = type === 'critical' ? [880, 1100, 880, 1100] : [660, 880];
      let time = ctx.currentTime;
      freqs.forEach(freq => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = freq;
        osc.type = 'sine';
        gain.gain.setValueAtTime(0.3, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.3);
        osc.start(time);
        osc.stop(time + 0.3);
        time += 0.35;
      });
    } catch (e) { /* Audio not available */ }
  }

  function show(title, message, type = 'info', duration = 6000) {
    if (!overlay) return;
    overlay.classList.remove('hidden');

    const toast = document.createElement('div');
    toast.className = `alert-toast ${type}`;
    toast.innerHTML = `
      <button class="alert-toast-close" title="Dismiss">✕</button>
      <div class="alert-toast-title">${title}</div>
      <div class="alert-toast-msg">${message}</div>
    `;

    toast.querySelector('.alert-toast-close').onclick = () => removeToast(toast);
    overlay.appendChild(toast);

    if (type === 'warning' || type === 'error' || type === 'escalation') {
      playAlertSound(type === 'escalation' ? 'critical' : 'warning');
    }

    if (duration > 0) {
      setTimeout(() => removeToast(toast), duration);
    }

    return toast;
  }

  function removeToast(toast) {
    toast.style.transition = 'all 0.3s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(120%)';
    setTimeout(() => toast.remove(), 300);
  }

  function showEscalation(data) {
    alertCount++;
    const badge = document.getElementById('alert-badge');
    const countEl = document.getElementById('alert-count');
    if (badge) {
      badge.classList.remove('hidden');
      countEl.textContent = alertCount;
    }

    const level = data.level === 'supervisor' ? '🆘 URGENT ESCALATION' : '⚠️ Downtime Alert';
    show(
      level,
      `${data.message || 'A line has exceeded the stop threshold.'}<br><small>Line ID: ${data.line_id} | ${data.elapsed_minutes} min elapsed</small>`,
      'escalation',
      0 // persist until dismissed
    );
  }

  function clearAlerts() {
    alertCount = 0;
    const badge = document.getElementById('alert-badge');
    const countEl = document.getElementById('alert-count');
    if (badge) badge.classList.add('hidden');
    if (countEl) countEl.textContent = '0';
    overlay.querySelectorAll('.alert-toast').forEach(t => t.remove());
  }

  // Listen for escalation events
  SocketClient.on('alert:escalation', showEscalation);

  // Alert badge click to view
  document.getElementById('alert-badge')?.addEventListener('click', () => {
    overlay.querySelectorAll('.alert-toast').forEach(t => {
      t.scrollIntoView({ behavior: 'smooth' });
    });
  });

  return { show, showEscalation, clearAlerts };
})();
