const express = require('express');
const { Survey, getSurveyAvailability } = require('../models/Survey');
const { Question } = require('../models/Question');
const { Response } = require('../models/Response');
const { authenticateJWT, optionalAuth } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

router.get('/public/surveys', async (_req, res, next) => {
  try {
    const surveys = await Survey.find({
      status: 'published',
      isDisabled: false,
    })
      .populate('owner', 'name')
      .sort({ createdAt: -1 })
      .limit(24)
      .lean();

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

    const qMap = new Map(questionCounts.map((q) => [q._id.toString(), q.count]));
    const rMap = new Map(responseCounts.map((r) => [r._id.toString(), r.count]));

    const items = surveys.map((s) => ({
      _id: s._id,
      title: s.title,
      description: s.description,
      shareSlug: s.shareSlug,
      opensAt: s.opensAt,
      closesAt: s.closesAt,
      availability: getSurveyAvailability(s),
      ownerName: s.owner ? s.owner.name : 'Survey Owner',
      questionCount: qMap.get(s._id.toString()) || 0,
      responseCount: rMap.get(s._id.toString()) || 0,
      createdAt: s.createdAt,
    }));

    return res.json({ surveys: items });
  } catch (err) {
    return next(err);
  }
});

router.get('/public/surveys/:slug', optionalAuth, async (req, res, next) => {
  try {
    const survey = await Survey.findOne({ shareSlug: req.params.slug })
      .populate('owner', 'name')
      .lean();

    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }

    const availability = getSurveyAvailability(survey);
    const questions =
      availability === 'disabled'
        ? []
        : await Question.find({ survey: survey._id }).sort({ order: 1, createdAt: 1 }).lean();

    let existingResponse = null;
    if (req.user) {
      existingResponse = await Response.findOne({
        survey: survey._id,
        respondent: req.user._id,
      })
        .select('submittedAt')
        .lean();
    }

    return res.json({
      survey: {
        _id: survey._id,
        title: survey.title,
        description: survey.description,
        shareSlug: survey.shareSlug,
        status: survey.status,
        availability,
        opensAt: survey.opensAt,
        closesAt: survey.closesAt,
        isDisabled: survey.isDisabled,
        disabledReason: survey.isDisabled ? survey.disabledReason : '',
        ownerName: survey.owner ? survey.owner.name : 'Survey Owner',
      },
      questions,
      hasResponded: Boolean(existingResponse),
      submittedAt: existingResponse ? existingResponse.submittedAt : null,
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/public/surveys/:slug/responses', authenticateJWT, async (req, res, next) => {
  try {
    const survey = await Survey.findOne({ shareSlug: req.params.slug });
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }

    const availability = survey.getAvailability();
    if (availability === 'disabled') {
      throw new AppError(403, 'This survey has been disabled by an administrator due to policy violations');
    }
    if (availability === 'draft') {
      throw new AppError(403, 'This survey is not currently accepting responses');
    }
    if (availability === 'scheduled') {
      throw new AppError(403, 'This survey has not opened yet');
    }
    if (availability === 'closed') {
      throw new AppError(403, 'This survey is closed and no longer accepting responses');
    }

    const existing = await Response.findOne({
      survey: survey._id,
      respondent: req.user._id,
    });
    if (existing) {
      throw new AppError(409, 'You have already submitted a response to this survey');
    }

    const questions = await Question.find({ survey: survey._id }).sort({ order: 1, createdAt: 1 });
    const rawAnswers = Array.isArray(req.body?.answers) ? req.body.answers : [];
    const answersByQuestionId = new Map(
      rawAnswers.map((a) => [String(a.questionId || a.question || ''), a])
    );

    const validatedAnswers = [];

    for (const q of questions) {
      const qId = q._id.toString();
      const input = answersByQuestionId.get(qId) || {};

      if (q.type === 'single_choice') {
        const selectedOption = input.selectedOption ? String(input.selectedOption).trim() : '';
        if (!selectedOption) {
          if (q.required) {
            throw new AppError(400, `Please select an option for: "${q.prompt}"`);
          }
          continue;
        }
        if (!q.options.includes(selectedOption)) {
          throw new AppError(400, `Invalid option selected for: "${q.prompt}"`);
        }
        validatedAnswers.push({
          question: q._id,
          questionType: q.type,
          selectedOption,
          selectedOptions: [],
          textAnswer: '',
        });
      } else if (q.type === 'multiple_choice') {
        const rawList = Array.isArray(input.selectedOptions) ? input.selectedOptions : [];
        const uniqueSelected = [...new Set(rawList.map((o) => String(o).trim()).filter(Boolean))];
        if (uniqueSelected.length === 0) {
          if (q.required) {
            throw new AppError(400, `Please choose at least one option for: "${q.prompt}"`);
          }
          continue;
        }
        for (const opt of uniqueSelected) {
          if (!q.options.includes(opt)) {
            throw new AppError(400, `Invalid option selected for: "${q.prompt}"`);
          }
        }
        validatedAnswers.push({
          question: q._id,
          questionType: q.type,
          selectedOption: null,
          selectedOptions: uniqueSelected,
          textAnswer: '',
        });
      } else if (q.type === 'text') {
        const textAnswer = input.textAnswer ? String(input.textAnswer).trim() : '';
        if (!textAnswer) {
          if (q.required) {
            throw new AppError(400, `Please provide an answer for: "${q.prompt}"`);
          }
          continue;
        }
        validatedAnswers.push({
          question: q._id,
          questionType: q.type,
          selectedOption: null,
          selectedOptions: [],
          textAnswer,
        });
      }
    }

    const response = await Response.create({
      survey: survey._id,
      respondent: req.user._id,
      answers: validatedAnswers,
      submittedAt: new Date(),
    });

    return res.status(201).json({
      message: 'Thank you! Your response has been recorded.',
      responseId: response._id,
      submittedAt: response.submittedAt,
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/responses/mine', authenticateJWT, async (req, res, next) => {
  try {
    const responses = await Response.find({ respondent: req.user._id })
      .populate({
        path: 'survey',
        select: 'title description shareSlug status isDisabled opensAt closesAt',
      })
      .sort({ submittedAt: -1 })
      .lean();

    const items = responses.map((r) => ({
      _id: r._id,
      submittedAt: r.submittedAt,
      answerCount: (r.answers || []).length,
      survey: r.survey
        ? {
            ...r.survey,
            availability: getSurveyAvailability(r.survey),
          }
        : null,
    }));

    return res.json({ responses: items });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
