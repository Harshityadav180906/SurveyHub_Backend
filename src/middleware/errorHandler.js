class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }

  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => e.message);
    return res.status(400).json({ error: messages.join('; ') });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier format' });
  }

  if (err.code === 11000) {
    const keys = Object.keys(err.keyPattern || {});
    if (keys.includes('email')) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    if (keys.includes('survey') && keys.includes('respondent')) {
      return res.status(409).json({ error: 'You have already submitted a response to this survey' });
    }
    return res.status(409).json({ error: 'Duplicate resource conflict' });
  }

  console.error('Unhandled API error:', err);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { AppError, errorHandler };
