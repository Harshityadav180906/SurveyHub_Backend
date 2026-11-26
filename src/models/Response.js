const mongoose = require('mongoose');
const { QUESTION_TYPES } = require('./Question');

const answerSchema = new mongoose.Schema(
  {
    question: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Question',
      required: true,
    },
    questionType: {
      type: String,
      enum: QUESTION_TYPES,
      required: true,
    },
    selectedOption: {
      type: String,
      default: null,
    },
    selectedOptions: {
      type: [String],
      default: [],
    },
    textAnswer: {
      type: String,
      default: '',
      maxlength: [2000, 'Text answer cannot exceed 2000 characters'],
    },
  },
  { _id: false }
);

const responseSchema = new mongoose.Schema(
  {
    survey: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Survey',
      required: true,
      index: true,
    },
    respondent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    answers: {
      type: [answerSchema],
      default: [],
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Enforces strictly one response per user per survey at the database layer.
responseSchema.index({ survey: 1, respondent: 1 }, { unique: true });

const Response = mongoose.model('Response', responseSchema);

module.exports = { Response };
