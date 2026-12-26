'use strict';

const cctvSvc = require('./cctv.service');

async function getFeeds(req, res, next) {
  try {
    const feeds = await cctvSvc.listFeeds(req.user.tenantId);
    res.status(200).json({ success: true, feeds });
  } catch (err) {
    next(err);
  }
}

async function upsertFeed(req, res, next) {
  try {
    const feed = await cctvSvc.registerOrHeartbeatFeed(req.user.tenantId, req.user.id, req.body);
    res.status(200).json({ success: true, feed });
  } catch (err) {
    next(err);
  }
}

async function getFootage(req, res, next) {
  try {
    const clips = await cctvSvc.listFootageClips(req.user.tenantId, {
      decision: req.query.decision || 'ALL',
      cameraFeedId: req.query.cameraFeedId || null,
      limit: req.query.limit || 30
    });
    res.status(200).json({ success: true, clips });
  } catch (err) {
    next(err);
  }
}

async function postFootageDecision(req, res, next) {
  try {
    const clip = await cctvSvc.recordFootageDecision(req.user.tenantId, req.user.id, req.body);
    const saved = clip.save_decision === 'SAVED';
    res.status(saved ? 201 : 200).json({
      success: true,
      code: saved ? 'CCTV_FOOTAGE_SAVED' : 'CCTV_FOOTAGE_IGNORED',
      message: saved
        ? 'CCTV footage clip saved to secure organization storage.'
        : 'CCTV temporary footage discarded without storing media bytes.',
      clip
    });
  } catch (err) {
    next(err);
  }
}

async function removeFootage(req, res, next) {
  try {
    const out = await cctvSvc.deleteFootageClip(req.user.tenantId, req.user, req.params.clipId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getFeeds,
  upsertFeed,
  getFootage,
  postFootageDecision,
  removeFootage
};
