const crypto = require('crypto');
const mongoose = require('mongoose');

const SURVEY_STATUSES = ['draft', 'published'];

function generateShareSlug() {
  return crypto.randomBytes(5).toString('hex');
}

const surveySchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Survey title is required'],
      trim: true,
      minlength: [3, 'Survey title must be at least 3 characters'],
      maxlength: [160, 'Survey title cannot exceed 160 characters'],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
      default: '',
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    shareSlug: {
      type: String,
      required: true,
      unique: true,
      default: generateShareSlug,
      index: true,
    },
    status: {
      type: String,
      enum: SURVEY_STATUSES,
      default: 'published',
    },
    opensAt: {
      type: Date,
      default: null,
    },
    closesAt: {
      type: Date,
      default: null,
    },
    isDisabled: {
      type: Boolean,
      default: false,
      index: true,
    },
    disabledReason: {
      type: String,
      trim: true,
      maxlength: [500, 'Disabled reason cannot exceed 500 characters'],
      default: '',
    },
    disabledAt: {
      type: Date,
      default: null,
    },
    disabledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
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

/**
 * Computes the effective availability state of a survey at a given timestamp.
 * @param {object} survey - Plain or Mongoose Survey object
 * @param {Date} now - Reference timestamp
 * @returns {'disabled'|'draft'|'scheduled'|'closed'|'open'}
 */
function getSurveyAvailability(survey, now = new Date()) {
  if (survey.isDisabled) return 'disabled';
  if (survey.status !== 'published') return 'draft';
  if (survey.opensAt && new Date(survey.opensAt) > now) return 'scheduled';
  if (survey.closesAt && new Date(survey.closesAt) <= now) return 'closed';
  return 'open';
}

surveySchema.methods.getAvailability = function getAvailability(now = new Date()) {
  return getSurveyAvailability(this, now);
};

const Survey = mongoose.model('Survey', surveySchema);

module.exports = { Survey, SURVEY_STATUSES, getSurveyAvailability, generateShareSlug };
