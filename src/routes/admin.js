const express = require('express');
const { Survey, getSurveyAvailability } = require('../models/Survey');
const { Question } = require('../models/Question');
const { Response } = require('../models/Response');
const { authenticateJWT, authorizeRoles } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('admin'));

router.get('/surveys', async (req, res, next) => {
  try {
    const { search = '', filter = 'all' } = req.query;
    const query = {};
    if (search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { title: { $regex: escaped, $options: 'i' } },
        { description: { $regex: escaped, $options: 'i' } },
        { shareSlug: { $regex: escaped, $options: 'i' } },
      ];
    }

    const surveys = await Survey.find(query)
      .populate('owner', 'name email role')
      .populate('disabledBy', 'name email')
      .sort({ createdAt: -1 })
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

    const qMap = new Map(questionCounts.map((c) => [c._id.toString(), c.count]));
    const rMap = new Map(responseCounts.map((c) => [c._id.toString(), c.count]));

    let enriched = surveys.map((s) => ({
      ...s,
      availability: getSurveyAvailability(s),
      questionCount: qMap.get(s._id.toString()) || 0,
      responseCount: rMap.get(s._id.toString()) || 0,
    }));

    if (filter !== 'all') {
      enriched = enriched.filter((s) => s.availability === filter);
    }

    return res.json({ surveys: enriched });
  } catch (err) {
    return next(err);
  }
});

router.patch('/surveys/:id/moderation', async (req, res, next) => {
  try {
    const { isDisabled, disabledReason = '' } = req.body || {};
    if (typeof isDisabled !== 'boolean') {
      throw new AppError(400, 'isDisabled boolean flag is required');
    }

    const survey = await Survey.findById(req.params.id);
    if (!survey) {
      throw new AppError(404, 'Survey not found');
    }

    if (isDisabled) {
      const reason = String(disabledReason || '').trim();
      if (!reason) {
        throw new AppError(400, 'Please provide a reason for disabling this survey');
      }
      survey.isDisabled = true;
      survey.disabledReason = reason;
      survey.disabledAt = new Date();
      survey.disabledBy = req.user._id;
    } else {
      survey.isDisabled = false;
      survey.disabledReason = '';
      survey.disabledAt = null;
      survey.disabledBy = null;
    }

    await survey.save();

    return res.json({
      survey: {
        ...survey.toJSON(),
        availability: survey.getAvailability(),
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
