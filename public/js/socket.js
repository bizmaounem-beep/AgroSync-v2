/* socket.js — Socket.IO client wrapper */
const SocketClient = (() => {
  let socket = null;
  const handlers = {};

  function connect(token) {
    if (socket) socket.disconnect();

    socket = io({ auth: { token } });

    socket.on('connect', () => {
      console.log('🔌 Socket connected:', socket.id);
      document.querySelector('.status-dot')?.classList.replace('disconnected', 'connected');
      document.querySelector('.status-dot')?.classList.add('connected');
    });

    socket.on('disconnect', () => {
      console.log('⚡ Socket disconnected');
      document.querySelector('.status-dot')?.classList.remove('connected');
      document.querySelector('.status-dot')?.classList.add('disconnected');
    });

    // Auto-route all events to registered handlers
    const events = [
      'downtime:started', 'downtime:ended', 'downtime:updated',
      'session:started', 'session:ended',
      'program:started', 'line:status-changed',
      'alert:escalation', 'season:ended'
    ];

    events.forEach(event => {
      socket.on(event, (data) => {
        console.log(`📡 ${event}:`, data);
        if (handlers[event]) handlers[event].forEach(fn => fn(data));
      });
    });
  }

  function on(event, fn) {
    if (!handlers[event]) handlers[event] = [];
    handlers[event].push(fn);
  }

  function off(event, fn) {
    if (!handlers[event]) return;
    handlers[event] = handlers[event].filter(h => h !== fn);
  }

  function disconnect() {
    if (socket) { socket.disconnect(); socket = null; }
  }

  return { connect, on, off, disconnect };
})();
