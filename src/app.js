const express = require('express');
const config = require('./config/env');
const authRoutes = require('./routes/auth');
const surveyRoutes = require('./routes/surveys');
const publicSurveyRoutes = require('./routes/publicSurveys');
const adminRoutes = require('./routes/admin');
const { errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();

  app.use((req, res, next) => {
    const allowedOrigins = config.clientOrigin.split(',').map((o) => o.trim());
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes('*') || allowedOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    } else if (!origin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigins[0] || '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'surveyhub-api' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/surveys', surveyRoutes);
  app.use('/api', publicSurveyRoutes);
  app.use('/api/admin', adminRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
