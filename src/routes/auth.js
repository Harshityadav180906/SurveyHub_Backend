const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { User } = require('../models/User');
const { authenticateJWT } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

const BCRYPT_ROUNDS = 10;
const SELF_REGISTER_ROLES = ['owner', 'respondent'];

function signToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      email: user.email,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

router.post('/register', async (req, res, next) => {
  try {
    const { name, email, password, role = 'owner' } = req.body || {};

    if (!name || !email || !password) {
      throw new AppError(400, 'Name, email, and password are required');
    }
    if (String(password).length < 6) {
      throw new AppError(400, 'Password must be at least 6 characters long');
    }
    if (!SELF_REGISTER_ROLES.includes(role)) {
      throw new AppError(400, 'Role must be either "owner" or "respondent"');
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      throw new AppError(409, 'An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(String(password), BCRYPT_ROUNDS);
    const user = await User.create({
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash,
      role,
    });

    const token = signToken(user);
    return res.status(201).json({ token, user: user.toJSON() });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      throw new AppError(400, 'Email and password are required');
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      throw new AppError(401, 'Invalid email or password');
    }

    const isMatch = await bcrypt.compare(String(password), user.passwordHash);
    if (!isMatch) {
      throw new AppError(401, 'Invalid email or password');
    }

    const token = signToken(user);
    return res.json({ token, user: user.toJSON() });
  } catch (err) {
    return next(err);
  }
});

router.get('/me', authenticateJWT, async (req, res) => {
  return res.json({ user: req.user.toJSON() });
});

module.exports = router;
