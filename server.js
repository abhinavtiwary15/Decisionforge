const { createApp } = require('./server/app');

const app = createApp();
if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  app.listen(port, () => console.log(`DecisionForge backend listening on port ${port}`));
}

module.exports = app;
