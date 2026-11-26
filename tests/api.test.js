const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const { createApp } = require('../src/app');
const { User } = require('../src/models/User');
const { Survey } = require('../src/models/Survey');
const { Question } = require('../src/models/Question');
const { Response } = require('../src/models/Response');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/surveyhub_test';

let server;
let baseUrl;

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  await mongoose.connect(TEST_DB_URI);
  await Promise.all([
    Response.deleteMany({}),
    Question.deleteMany({}),
    Survey.deleteMany({}),
    User.deleteMany({}),
  ]);
  await Response.syncIndexes();

  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}/api`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
  }
});

test('SurveyHub end-to-end: Auth, Builder, Public Dates, 1-Response Limit, Aggregation, and Admin RBAC', async () => {
  // 1. Register Owner & Respondent, reject self-registered Admin
  const adminRegisterAttempt = await api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Fake Admin',
      email: 'fakeadmin@test.dev',
      password: 'Password123!',
      role: 'admin',
    },
  });
  assert.equal(adminRegisterAttempt.status, 400);

  const ownerReg = await api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Owner One',
      email: 'owner1@test.dev',
      password: 'Password123!',
      role: 'owner',
    },
  });
  assert.equal(ownerReg.status, 201);
  const ownerToken = ownerReg.data.token;

  const resp1Reg = await api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Respondent One',
      email: 'resp1@test.dev',
      password: 'Password123!',
      role: 'respondent',
    },
  });
  assert.equal(resp1Reg.status, 201);
  const resp1Token = resp1Reg.data.token;

  const resp2Reg = await api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Respondent Two',
      email: 'resp2@test.dev',
      password: 'Password123!',
      role: 'respondent',
    },
  });
  assert.equal(resp2Reg.status, 201);
  const resp2Token = resp2Reg.data.token;

  // Create real Admin directly in DB and log in
  const adminHash = await bcrypt.hash('Password123!', 10);
  await User.create({
    name: 'Platform Admin',
    email: 'admin@test.dev',
    passwordHash: adminHash,
    role: 'admin',
  });
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'admin@test.dev', password: 'Password123!' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // Respondent cannot create surveys (RBAC)
  const forbiddenCreate = await api('/surveys', {
    method: 'POST',
    token: resp1Token,
    body: {
      title: 'Unauthorized Poll',
      questions: [{ prompt: 'Q?', type: 'text' }],
    },
  });
  assert.equal(forbiddenCreate.status, 403);

  // 2. Owner creates survey with all 3 question types and open/close window
  const now = Date.now();
  const createdSurvey = await api('/surveys', {
    method: 'POST',
    token: ownerToken,
    body: {
      title: 'Framework Satisfaction Survey',
      description: 'Quick team poll',
      status: 'published',
      opensAt: new Date(now - 60_000).toISOString(),
      closesAt: new Date(now + 3_600_000).toISOString(),
      questions: [
        {
          prompt: 'Favorite frontend library?',
          type: 'single_choice',
          options: ['React', 'Vue', 'Svelte'],
          required: true,
        },
        {
          prompt: 'Which tools do you use?',
          type: 'multiple_choice',
          options: ['Vite', 'TypeScript', 'ESLint'],
          required: true,
        },
        {
          prompt: 'Any comments?',
          type: 'text',
          required: false,
        },
      ],
    },
  });
  assert.equal(createdSurvey.status, 201);
  const surveyId = createdSurvey.data.survey._id;
  const shareSlug = createdSurvey.data.survey.shareSlug;
  const [q1, q2, q3] = createdSurvey.data.questions;

  // 3. Public access works without auth
  const publicView = await api(`/public/surveys/${shareSlug}`);
  assert.equal(publicView.status, 200);
  assert.equal(publicView.data.survey.availability, 'open');
  assert.equal(publicView.data.questions.length, 3);

  // 4. Submit responses & enforce 1 response per user per survey
  const submit1 = await api(`/public/surveys/${shareSlug}/responses`, {
    method: 'POST',
    token: resp1Token,
    body: {
      answers: [
        { questionId: q1._id, selectedOption: 'React' },
        { questionId: q2._id, selectedOptions: ['Vite', 'TypeScript'] },
        { questionId: q3._id, textAnswer: 'Great tooling!' },
      ],
    },
  });
  assert.equal(submit1.status, 201);

  const duplicateSubmit = await api(`/public/surveys/${shareSlug}/responses`, {
    method: 'POST',
    token: resp1Token,
    body: {
      answers: [
        { questionId: q1._id, selectedOption: 'Vue' },
        { questionId: q2._id, selectedOptions: ['Vite'] },
      ],
    },
  });
  assert.equal(duplicateSubmit.status, 409);

  const submit2 = await api(`/public/surveys/${shareSlug}/responses`, {
    method: 'POST',
    token: resp2Token,
    body: {
      answers: [
        { questionId: q1._id, selectedOption: 'Vue' },
        { questionId: q2._id, selectedOptions: ['Vite', 'ESLint'] },
        { questionId: q3._id, textAnswer: '' },
      ],
    },
  });
  assert.equal(submit2.status, 201);

  // 5. Verify MongoDB Aggregation analytics (counts & percentages)
  const analyticsRes = await api(`/surveys/${surveyId}/analytics`, {
    token: ownerToken,
  });
  assert.equal(analyticsRes.status, 200);
  assert.equal(analyticsRes.data.totalResponses, 2);

  const q1Stats = analyticsRes.data.questions[0];
  const reactRow = q1Stats.optionsBreakdown.find((o) => o.option === 'React');
  const vueRow = q1Stats.optionsBreakdown.find((o) => o.option === 'Vue');
  const svelteRow = q1Stats.optionsBreakdown.find((o) => o.option === 'Svelte');
  assert.equal(reactRow.count, 1);
  assert.equal(reactRow.percentage, 50);
  assert.equal(vueRow.count, 1);
  assert.equal(vueRow.percentage, 50);
  assert.equal(svelteRow.count, 0);
  assert.equal(svelteRow.percentage, 0);

  const q2Stats = analyticsRes.data.questions[1];
  const viteRow = q2Stats.optionsBreakdown.find((o) => o.option === 'Vite');
  assert.equal(viteRow.count, 2);
  assert.equal(viteRow.percentage, 100);

  const q3Stats = analyticsRes.data.questions[2];
  assert.equal(q3Stats.answeredCount, 1);
  assert.equal(q3Stats.responseRate, 50);
  assert.equal(q3Stats.textAnswers.length, 1);
  assert.equal(q3Stats.textAnswers[0].text, 'Great tooling!');

  // 6. Admin RBAC moderation
  const ownerAdminAttempt = await api('/admin/surveys', { token: ownerToken });
  assert.equal(ownerAdminAttempt.status, 403);

  const disableRes = await api(`/admin/surveys/${surveyId}/moderation`, {
    method: 'PATCH',
    token: adminToken,
    body: { isDisabled: true, disabledReason: 'Abusive spam test' },
  });
  assert.equal(disableRes.status, 200);
  assert.equal(disableRes.data.survey.availability, 'disabled');

  const blockedSubmit = await api(`/public/surveys/${shareSlug}/responses`, {
    method: 'POST',
    token: ownerToken,
    body: {
      answers: [
        { questionId: q1._id, selectedOption: 'React' },
        { questionId: q2._id, selectedOptions: ['Vite'] },
      ],
    },
  });
  assert.equal(blockedSubmit.status, 403);

  // 7. Re-enable and verify close date enforcement
  await api(`/admin/surveys/${surveyId}/moderation`, {
    method: 'PATCH',
    token: adminToken,
    body: { isDisabled: false },
  });

  await Survey.findByIdAndUpdate(surveyId, {
    opensAt: new Date(now - 7_200_000),
    closesAt: new Date(now - 60_000),
  });

  const closedPublic = await api(`/public/surveys/${shareSlug}`);
  assert.equal(closedPublic.status, 200);
  assert.equal(closedPublic.data.survey.availability, 'closed');

  const closedSubmit = await api(`/public/surveys/${shareSlug}/responses`, {
    method: 'POST',
    token: ownerToken,
    body: {
      answers: [
        { questionId: q1._id, selectedOption: 'React' },
        { questionId: q2._id, selectedOptions: ['Vite'] },
      ],
    },
  });
  assert.equal(closedSubmit.status, 403);
});
