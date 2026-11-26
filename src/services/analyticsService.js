const mongoose = require('mongoose');
const { Question } = require('../models/Question');
const { Response } = require('../models/Response');
const { getSurveyAvailability } = require('../models/Survey');

/**
 * Computes per-question response counts and percentages for a survey
 * using MongoDB aggregation pipelines on the Response collection.
 */
async function getSurveyAnalytics(survey) {
  const surveyObjectId = new mongoose.Types.ObjectId(survey._id);

  const [questions, totalResponses, aggResult] = await Promise.all([
    Question.find({ survey: surveyObjectId }).sort({ order: 1, createdAt: 1 }).lean(),
    Response.countDocuments({ survey: surveyObjectId }),
    Response.aggregate([
      { $match: { survey: surveyObjectId } },
      { $unwind: '$answers' },
      {
        $facet: {
          questionCounts: [
            {
              $match: {
                $or: [
                  { 'answers.questionType': 'single_choice', 'answers.selectedOption': { $nin: [null, ''] } },
                  { 'answers.questionType': 'multiple_choice', 'answers.selectedOptions.0': { $exists: true } },
                  { 'answers.questionType': 'text', 'answers.textAnswer': { $nin: [null, ''] } },
                ],
              },
            },
            {
              $group: {
                _id: '$answers.question',
                answeredCount: { $sum: 1 },
              },
            },
          ],
          singleChoiceBreakdown: [
            {
              $match: {
                'answers.questionType': 'single_choice',
                'answers.selectedOption': { $nin: [null, ''] },
              },
            },
            {
              $group: {
                _id: {
                  question: '$answers.question',
                  option: '$answers.selectedOption',
                },
                count: { $sum: 1 },
              },
            },
          ],
          multipleChoiceBreakdown: [
            {
              $match: {
                'answers.questionType': 'multiple_choice',
              },
            },
            { $unwind: '$answers.selectedOptions' },
            {
              $group: {
                _id: {
                  question: '$answers.question',
                  option: '$answers.selectedOptions',
                },
                count: { $sum: 1 },
              },
            },
          ],
          textResponses: [
            {
              $match: {
                'answers.questionType': 'text',
                'answers.textAnswer': { $nin: [null, ''] },
              },
            },
            { $sort: { submittedAt: -1 } },
            {
              $group: {
                _id: '$answers.question',
                count: { $sum: 1 },
                entries: {
                  $push: {
                    text: '$answers.textAnswer',
                    submittedAt: '$submittedAt',
                  },
                },
              },
            },
          ],
        },
      },
    ]),
  ]);

  const facets = aggResult[0] || {
    questionCounts: [],
    singleChoiceBreakdown: [],
    multipleChoiceBreakdown: [],
    textResponses: [],
  };

  // Run percentage computation inside MongoDB aggregation when there are responses
  // so option percentages are backed directly by aggregation arithmetic as well.
  let optionPercentagesMap = new Map();
  if (totalResponses > 0) {
    const answeredMap = new Map(
      facets.questionCounts.map((item) => [item._id.toString(), item.answeredCount])
    );

    const singleWithPct = await Response.aggregate([
      { $match: { survey: surveyObjectId } },
      { $unwind: '$answers' },
      {
        $match: {
          'answers.questionType': { $in: ['single_choice', 'multiple_choice'] },
        },
      },
      {
        $project: {
          question: '$answers.question',
          options: {
            $cond: [
              { $eq: ['$answers.questionType', 'single_choice'] },
              {
                $cond: [
                  { $and: [{ $ne: ['$answers.selectedOption', null] }, { $ne: ['$answers.selectedOption', ''] }] },
                  ['$answers.selectedOption'],
                  [],
                ],
              },
              '$answers.selectedOptions',
            ],
          },
        },
      },
      { $unwind: '$options' },
      {
        $group: {
          _id: { question: '$question', option: '$options' },
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          questionId: '$_id.question',
          option: '$_id.option',
          count: 1,
          surveyPercentage: {
            $round: [{ $multiply: [{ $divide: ['$count', totalResponses] }, 100] }, 1],
          },
        },
      },
    ]);

    for (const row of singleWithPct) {
      const qId = row.questionId.toString();
      if (!optionPercentagesMap.has(qId)) {
        optionPercentagesMap.set(qId, new Map());
      }
      const qAnswered = answeredMap.get(qId) || 0;
      const questionPercentage = qAnswered > 0 ? Math.round((row.count / qAnswered) * 1000) / 10 : 0;
      optionPercentagesMap.get(qId).set(row.option, {
        count: row.count,
        percentage: questionPercentage,
        surveyPercentage: row.surveyPercentage,
      });
    }
  }

  const answeredCountMap = new Map(
    facets.questionCounts.map((item) => [item._id.toString(), item.answeredCount])
  );
  const textMap = new Map(
    facets.textResponses.map((item) => [item._id.toString(), item])
  );

  const questionAnalytics = questions.map((q) => {
    const qId = q._id.toString();
    const answeredCount = answeredCountMap.get(qId) || 0;
    const responseRate =
      totalResponses > 0 ? Math.round((answeredCount / totalResponses) * 1000) / 10 : 0;

    if (q.type === 'text') {
      const textData = textMap.get(qId);
      return {
        questionId: q._id,
        prompt: q.prompt,
        type: q.type,
        required: q.required,
        order: q.order,
        answeredCount,
        responseRate,
        textAnswers: textData ? textData.entries : [],
      };
    }

    const qOptionsMap = optionPercentagesMap.get(qId) || new Map();
    const optionsBreakdown = (q.options || []).map((opt) => {
      const stats = qOptionsMap.get(opt);
      return {
        option: opt,
        count: stats ? stats.count : 0,
        percentage: stats ? stats.percentage : 0,
        surveyPercentage: stats ? stats.surveyPercentage : 0,
      };
    });

    return {
      questionId: q._id,
      prompt: q.prompt,
      type: q.type,
      required: q.required,
      order: q.order,
      answeredCount,
      responseRate,
      optionsBreakdown,
    };
  });

  return {
    survey: {
      _id: survey._id,
      title: survey.title,
      description: survey.description,
      shareSlug: survey.shareSlug,
      status: survey.status,
      availability: getSurveyAvailability(survey),
      opensAt: survey.opensAt,
      closesAt: survey.closesAt,
      isDisabled: survey.isDisabled,
      disabledReason: survey.disabledReason,
      createdAt: survey.createdAt,
    },
    totalResponses,
    questions: questionAnalytics,
  };
}

module.exports = { getSurveyAnalytics };
