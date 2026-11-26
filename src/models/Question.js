const mongoose = require('mongoose');

const QUESTION_TYPES = ['single_choice', 'multiple_choice', 'text'];

const questionSchema = new mongoose.Schema(
  {
    survey: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Survey',
      required: true,
      index: true,
    },
    prompt: {
      type: String,
      required: [true, 'Question prompt is required'],
      trim: true,
      minlength: [1, 'Question prompt cannot be empty'],
      maxlength: [500, 'Question prompt cannot exceed 500 characters'],
    },
    type: {
      type: String,
      enum: QUESTION_TYPES,
      required: true,
    },
    options: {
      type: [String],
      default: [],
      validate: {
        validator(opts) {
          if (this.type === 'text') return true;
          const clean = (opts || []).map((o) => String(o).trim()).filter(Boolean);
          return clean.length >= 2 && new Set(clean).size === clean.length;
        },
        message: 'Choice questions require at least 2 distinct non-empty options',
      },
    },
    required: {
      type: Boolean,
      default: true,
    },
    order: {
      type: Number,
      required: true,
      default: 0,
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

questionSchema.index({ survey: 1, order: 1 });

const Question = mongoose.model('Question', questionSchema);

module.exports = { Question, QUESTION_TYPES };
