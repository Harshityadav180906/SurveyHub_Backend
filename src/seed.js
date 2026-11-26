const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const config = require('./config/env');
const { User } = require('./models/User');
const { Survey } = require('./models/Survey');
const { Question } = require('./models/Question');
const { Response } = require('./models/Response');

async function seedDatabase({ closeConnection = true } = {}) {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(config.mongodbUri);
  }

  await Promise.all([
    Response.deleteMany({}),
    Question.deleteMany({}),
    Survey.deleteMany({}),
    User.deleteMany({}),
  ]);

  const passwordHash = await bcrypt.hash('Password123!', 10);

  const [owner, respondent1, respondent2, admin] = await User.insertMany([
    {
      name: 'Maya Lin',
      email: 'owner@surveyhub.dev',
      passwordHash,
      role: 'owner',
    },
    {
      name: 'Alex Rivera',
      email: 'respondent@surveyhub.dev',
      passwordHash,
      role: 'respondent',
    },
    {
      name: 'Priya Nair',
      email: 'priya@surveyhub.dev',
      passwordHash,
      role: 'respondent',
    },
    {
      name: 'Samira Chen',
      email: 'admin@surveyhub.dev',
      passwordHash,
      role: 'admin',
    },
  ]);

  const now = new Date();
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const oneMonthLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

  const openSurvey = await Survey.create({
    title: 'Developer Tooling & Workflow Poll 2026',
    description: 'Help our engineering team prioritize editor integrations, testing pipelines, and AI workflows.',
    owner: owner._id,
    shareSlug: 'dev-tooling-2026',
    status: 'published',
    opensAt: oneWeekAgo,
    closesAt: oneMonthLater,
  });

  const q1 = await Question.create({
    survey: openSurvey._id,
    prompt: 'Which primary runtime do you ship to production most often?',
    type: 'single_choice',
    options: ['Node.js', 'Python', 'Go', 'Rust'],
    required: true,
    order: 0,
  });

  const q2 = await Question.create({
    survey: openSurvey._id,
    prompt: 'Which areas need better tooling in our weekly workflow?',
    type: 'multiple_choice',
    options: ['API testing', 'Database migrations', 'Observability', 'CI build speed'],
    required: true,
    order: 1,
  });

  const q3 = await Question.create({
    survey: openSurvey._id,
    prompt: 'What is one improvement that would save you 30+ minutes a week?',
    type: 'text',
    options: [],
    required: false,
    order: 2,
  });

  await Response.insertMany([
    {
      survey: openSurvey._id,
      respondent: respondent1._id,
      answers: [
        {
          question: q1._id,
          questionType: 'single_choice',
          selectedOption: 'Node.js',
        },
        {
          question: q2._id,
          questionType: 'multiple_choice',
          selectedOptions: ['API testing', 'CI build speed'],
        },
        {
          question: q3._id,
          questionType: 'text',
          textAnswer: 'Faster local seed scripts and preconfigured test containers.',
        },
      ],
      submittedAt: twoDaysAgo,
    },
    {
      survey: openSurvey._id,
      respondent: respondent2._id,
      answers: [
        {
          question: q1._id,
          questionType: 'single_choice',
          selectedOption: 'Python',
        },
        {
          question: q2._id,
          questionType: 'multiple_choice',
          selectedOptions: ['API testing', 'Observability'],
        },
        {
          question: q3._id,
          questionType: 'text',
          textAnswer: 'One-click preview environments on pull requests.',
        },
      ],
      submittedAt: now,
    },
  ]);

  const closedSurvey = await Survey.create({
    title: 'Q3 Team Offsite Venue Vote',
    description: 'Final voting closed earlier this week.',
    owner: owner._id,
    shareSlug: 'q3-offsite-vote',
    status: 'published',
    opensAt: oneWeekAgo,
    closesAt: twoDaysAgo,
  });

  await Question.create({
    survey: closedSurvey._id,
    prompt: 'Preferred offsite location?',
    type: 'single_choice',
    options: ['Mountain Lodge', 'Coastal Retreat', 'City Workshop'],
    required: true,
    order: 0,
  });

  console.log('Seeded SurveyHub database:');
  console.log('  Owner:      owner@surveyhub.dev / Password123!');
  console.log('  Respondent: respondent@surveyhub.dev / Password123!');
  console.log('  Admin:      admin@surveyhub.dev / Password123!');
  console.log(`  Public URL: /s/${openSurvey.shareSlug}`);

  if (closeConnection) {
    await mongoose.connection.close();
  }
}

if (require.main === module) {
  seedDatabase().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}

module.exports = { seedDatabase };
