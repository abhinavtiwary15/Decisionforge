const { createApp } = require('./server/app');

const app = createApp();
if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  const host = process.env.DECISIONFORGE_BIND_HOST || '127.0.0.1';
  const listener = app.listen(port, host, () => console.log(`DecisionForge backend listening at ${host}:${listener.address().port}`));
  const interval = setInterval(() => app.locals.caseOutreach.tick().catch(() => {
    console.warn('[case-outreach] Worker tick failed.');
  }), 5000);
  interval.unref();
}

module.exports = app;
