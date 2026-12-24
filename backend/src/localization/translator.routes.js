'use strict';

const express = require('express');
const { z } = require('zod');
const translatorSvc = require('./translator.service');
const { authenticate } = require('../middleware/auth.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const preferenceSchema = z.object({
  languageCode: z.string().min(2).max(16)
});

const translateSchema = z.object({
  text: z.string().max(2500).optional().default(''),
  targetLanguage: z.string().min(2).max(16).optional().default('en'),
  sourceLanguage: z.string().max(16).optional().default('auto'),
  imageDataUrl: z.string().max(2200000).optional().nullable()
});

router.get('/languages', (_req, res) => {
  res.status(200).json({
    success: true,
    languages: translatorSvc.SUPPORTED_LANGUAGES
  });
});

router.get('/preference', authenticate, async (req, res, next) => {
  try {
    const language = await translatorSvc.getUserLanguagePreference(req.user.id);
    res.status(200).json({ success: true, preferredLanguage: language.code, language });
  } catch (err) {
    next(err);
  }
});

router.put('/preference', authenticate, validateRequest(preferenceSchema), async (req, res, next) => {
  try {
    const out = await translatorSvc.setUserLanguagePreference(req.user.id, req.body.languageCode);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/translate', authenticate, validateRequest(translateSchema), async (req, res, next) => {
  try {
    const translation = await translatorSvc.translateContent(req.body);
    res.status(200).json({ success: true, translation });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
