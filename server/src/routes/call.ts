import express, { Router } from 'express';
import type { Request } from 'express';
import type { CallService } from '../session.js';
import { renderVoiceXml } from '../telephony.js';

export function callerLine(req: Request) {
  return req.ip ?? req.socket.remoteAddress ?? 'local';
}

const kinds = ['speech', 'text', 'key', 'silence', 'end'] as const;

export function callRoutes(calls: CallService) {
  const router = Router();
  router.post('/start', (req, res) => {
    if (req.body?.reminder !== undefined && typeof req.body.reminder !== 'boolean') {
      return res.status(400).json({ error: 'Choose a regular or reminder call.' });
    }
    if (req.body?.missedCall !== undefined && typeof req.body.missedCall !== 'boolean') {
      return res.status(400).json({ error: 'Invalid missed-call flag.' });
    }
    res.json(calls.start(callerLine(req), {
      reminder: req.body?.reminder === true,
      missedCall: req.body?.missedCall === true,
    }));
  });
  router.post('/input', (req, res) => {
    const { sessionId, kind, value = '', confidence } = req.body ?? {};
    if (typeof sessionId !== 'string' || !kinds.includes(kind) || typeof value !== 'string'
      || value.length > 400 || (confidence !== undefined && (
        typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1
      ))) return res.status(400).json({ error: 'Invalid call input.' });
    res.json(calls.input(callerLine(req), sessionId, kind, value.trim(), confidence));
  });
  router.post('/voice-webhook', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    const line = String(req.body?.CallSid || callerLine(req));
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : String(req.body?.sessionId || '');
    const digits = typeof req.body?.Digits === 'string' ? req.body.Digits.trim() : '';
    const speech = typeof req.body?.SpeechResult === 'string' ? req.body.SpeechResult.trim() : '';
    const turn = !sessionId
      ? calls.start(line, req.query.reminder === '1')
      : digits
        ? calls.input(line, sessionId, 'key', digits)
        : speech
          ? calls.input(line, sessionId, 'speech', speech)
          : calls.input(line, sessionId, 'silence', '');
    res.type('application/xml').send(renderVoiceXml(turn));
  });
  return router;
}
