const { createApp } = require('./server/app');

function installGracefulShutdown(listener, app, interval, exit = code => process.exit(code)) {
  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    process.removeListener('SIGTERM', shutdown);
    process.removeListener('SIGINT', shutdown);
    clearInterval(interval);
    const forceExit = setTimeout(() => {
      try { app.locals.close?.(); } catch { /* best-effort cleanup */ }
      exit(1);
    }, 10000);
    forceExit.unref();
    listener.close(() => {
      clearTimeout(forceExit);
      try {
        app.locals.close?.();
        exit(0);
      } catch {
        exit(1);
      }
    });
    listener.closeIdleConnections?.();
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return shutdown;
}

const app = createApp();
app.locals.installGracefulShutdown = installGracefulShutdown;
if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  const host = process.env.DECISIONFORGE_BIND_HOST || '127.0.0.1';
  const listener = app.listen(port, host, () => console.log(`DecisionForge backend listening at ${host}:${listener.address().port}`));
  const interval = setInterval(() => app.locals.caseOutreach.tick().catch(() => {
    console.warn('[case-outreach] Worker tick failed.');
  }), 5000);
  interval.unref();
  installGracefulShutdown(listener, app, interval);
}

module.exports = app;
