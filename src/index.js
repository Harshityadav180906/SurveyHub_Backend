const mongoose = require('mongoose');
const config = require('./config/env');
const { createApp } = require('./app');

async function start() {
  try {
    await mongoose.connect(config.mongodbUri);
    console.log('Connected to MongoDB');

    const app = createApp();
    app.listen(config.port, () => {
      console.log(`SurveyHub API server running on http://localhost:${config.port}`);
    });
  } catch (err) {
    console.error('Failed to start SurveyHub server:', err);
    process.exit(1);
  }
}

start();
