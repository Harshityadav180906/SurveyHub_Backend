const express = require('express');
const mongoose = require('mongoose');
const { Survey, SURVEY_STATUSES, getSurveyAvailability } = require('../models/Survey');
const { Question, QUESTION_TYPES } = require('../models/Question');
const { Response } = require('../models/Response');
const { authenticateJWT, authorizeRoles } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');
const { getSurveyAnalytics } = require('../services/analyticsService');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('owner', 'admin'));

function parseSurveyDates(opensAt, closesAt) {
  const parsedOpens = opensAt ? new Date(opensAt) : null;
  const parsedCloses = closesAt ? new Date(closesAt) : null;

  if (parsedOpens && Number.isNaN(parsedOpens.getTime())) {
    throw new AppError(400, 'Invalid open date');
  }
  if (parsedCloses && Number.isNaN(parsedCloses.getTime())) {
    throw new AppError(400, 'Invalid close date');
  }
  if (parsedOpens && parsedCloses && parsedCloses <= parsedOpens) {
    throw new AppError(400, 'Close date must be after open date');
  }

  return { opensAt: parsedOpens, closesAt: parsedCloses };
}

function normalizeQuestionsInput(rawQuestions) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new AppError(400, 'A survey must contain at least one question');
  }

  return rawQuestions.map((q, index) => {
    const prompt = String(q.prompt || '').trim();
    if (!prompt) {
      throw new AppError(400, `Question ${index + 1} prompt cannot be empty`);
    }
    if (!QUESTION_TYPES.includes(q.type)) {
      throw new AppError(400, `Question ${index + 1} has an invalid type`);
    }

    let options = [];
    if (q.type === 'single_choice' || q.type === 'multiple_choice') {
      options = Array.isArray(q.options)
        ? q.options.map((opt) => String(opt || '').trim()).filter(Boolean)
        : [];
      if (options.length < 2) {
        throw new AppError(400, `Question ${index + 1} must have at least 2 options`);
      }
      if (new Set(options).size !== options.length) {
        throw new AppError(400, `Question ${index + 1} cannot have duplicate options`);
      }
    }

    return {
      _id: q._id && mongoose.Types.ObjectId.isValid(q._id) ? q._id : null,
      prompt,
      type: q.type,
      options,
      required: q.required !== undefined ? Boolean(q.required) : true,
      order: index,
    };
  });
}

function assertOwnerOrAdmin(survey, user) {
  if (user.role === 'admin') return;
  if (survey.owner.toString() !== user._id.toString()) {
    throw new AppError(403, 'You do not have permission to access this survey');
  }
}

router.get('/', async (req, res, next) => {
  try {
    const filter = req.user.role === 'admin' && req.query.scope === 'all'
      ? {}
      : { owner: req.user._id };

    const surveys = await Survey.find(filter).sort({ createdAt: -1 }).lean();
    const surveyIds = surveys.map((s) => s._id);

    const [questionCounts, responseCounts] = await Promise.all([
      Question.aggregate([
        { $match: { survey: { $in: surveyIds } } },
        { $group: { _id: '$survey', count: { $sum: 1 } } },
      ]),
      Response.aggregate([
        { $match: { survey: { $in: surveyIds } } },
        { $group: { _id: '$survey', count: { $sum: 1 } } },
      ]),
    ]);

    const qCountMap = new Map(questionCounts.map((c) => [c._id.toString(), c.count]));
    const rCountMap = new Map(responseCounts.map((c) => [c._id.toString(), c.count]));

    const enriched = surveys.map((s) => ({
      ...s,
      availability: getSurveyAvailability(s),
      questionCount: qCountMap.get(s._id.toString()) || 0,
      responseCount: rCountMap.get(s._id.toString()) || 0,
    }));

    return res.json({ surveys: enriched });
  } catch (err) {
    return next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { title, description = '', status = 'published', opensAt, closesAt, questions } = req.body || {};

    if (!title || !String(title).trim()) {
      throw new AppError(400, 'Survey title is required');
    }
    if (!SURVEY_STATUSES.includes(status)) {
      throw new AppError(400, 'Invalid survey status');
    }

    const dates = parseSurveyDates(opensAt, closesAt);
    const normalizedQuestions = normalizeQuestionsInput(questions);

    const survey = await Survey.create({
      title: String(title).trim(),
      description: String(description || '').trim(),
      owner: req.user._id,
      status,
      opensAt: dates.opensAt,
      closesAt: dates.closesAt,
    });

    const createdQuestions = await Question.insertMany(
      normalizedQuestions.map((q) => ({
        survey: survey._id,
        prompt: q.prompt,
        type: q.type,
        options: q.options,
        required: q.required,
        order: q.order,
      }))
    );

    return res.status(201).json({
      survey: {
        ...survey.toJSON(),
        availability: survey.getAvailability(),
      },
      questions: createdQuestions,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const survey = await Survey.findById(req.params.id);
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }
    assertOwnerOrAdmin(survey, req.user);

    const questions = await Question.find({ survey: survey._id }).sort({ order: 1, createdAt: 1 });
    return res.json({
      survey: {
        ...survey.toJSON(),
        availability: survey.getAvailability(),
      },
      questions,
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const survey = await Survey.findById(req.params.id);
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }
    assertOwnerOrAdmin(survey, req.user);

    const { title, description = '', status, opensAt, closesAt, questions } = req.body || {};
    if (!title || !String(title).trim()) {
      throw new AppError(400, 'Survey title is required');
    }
    if (status !== undefined && !SURVEY_STATUSES.includes(status)) {
      throw new AppError(400, 'Invalid survey status');
    }

    const dates = parseSurveyDates(opensAt, closesAt);
    const normalizedQuestions = normalizeQuestionsInput(questions);

    survey.title = String(title).trim();
    survey.description = String(description || '').trim();
    if (status !== undefined) survey.status = status;
    survey.opensAt = dates.opensAt;
    survey.closesAt = dates.closesAt;
    await survey.save();

    const existingQuestions = await Question.find({ survey: survey._id });
    const existingIds = new Set(existingQuestions.map((q) => q._id.toString()));

    const keptIds = new Set();
    const updatedQuestions = [];

    for (const q of normalizedQuestions) {
      if (q._id && existingIds.has(q._id.toString())) {
        const updated = await Question.findOneAndUpdate(
          { _id: q._id, survey: survey._id },
          {
            prompt: q.prompt,
            type: q.type,
            options: q.options,
            required: q.required,
            order: q.order,
          },
          { new: true, runValidators: true }
        );
        keptIds.add(updated._id.toString());
        updatedQuestions.push(updated);
      } else {
        const created = await Question.create({
          survey: survey._id,
          prompt: q.prompt,
          type: q.type,
          options: q.options,
          required: q.required,
          order: q.order,
        });
        keptIds.add(created._id.toString());
        updatedQuestions.push(created);
      }
    }

    const toDelete = [...existingIds].filter((id) => !keptIds.has(id));
    if (toDelete.length > 0) {
      await Question.deleteMany({ _id: { $in: toDelete }, survey: survey._id });
    }

    return res.json({
      survey: {
        ...survey.toJSON(),
        availability: survey.getAvailability(),
      },
      questions: updatedQuestions,
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const survey = await Survey.findById(req.params.id);
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }
    assertOwnerOrAdmin(survey, req.user);

    await Promise.all([
      Question.deleteMany({ survey: survey._id }),
      Response.deleteMany({ survey: survey._id }),
      Survey.deleteOne({ _id: survey._id }),
    ]);

    return res.json({ message: 'Survey deleted successfully' });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/analytics', async (req, res, next) => {
  try {
    const survey = await Survey.findById(req.params.id);
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }
    assertOwnerOrAdmin(survey, req.user);

    const analytics = await getSurveyAnalytics(survey);
    return res.json(analytics);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
