import express, { Router } from 'express';
import type { Request } from 'express';
import { ensureTurnAudio } from '../audio.js';
import { classifyUnknownIntent } from '../classify.js';
import type { Db } from '../db.js';
import { recordReminderResult } from '../reminders.js';
import { hashPhone, normalizePhone } from '../db.js';
import { detectIntent } from '../intents.js';
import { CallError, type CallService } from '../session.js';
import { renderRejectXml, renderVoiceXml, verifyTwilioSignature, type TelephonyAdapter } from '../telephony.js';

export function callerLine(req: Request) {
  return req.ip ?? req.socket.remoteAddress ?? 'local';
}

const kinds = ['speech', 'text', 'key', 'silence', 'end'] as const;

function authorizedWebhook(req: Request) {
  const provider = process.env.TELEPHONY_PROVIDER?.trim().toLowerCase();
  if (!provider) return process.env.NODE_ENV !== 'production';
  if (provider !== 'twilio') return false;
  const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  const token = process.env.TELEPHONY_API_TOKEN?.trim() ?? '';
  const signature = req.get('X-Twilio-Signature') ?? '';
  return Boolean(base && verifyTwilioSignature(token, base + req.originalUrl, req.body ?? {}, signature));
}

export function callRoutes(calls: CallService, telephony?: TelephonyAdapter, db?: Db) {
  const router = Router();
  const recentRingbacks = new Map<string, number>();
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

  router.post('/input', async (req, res) => {
    const startedAt = performance.now();
    const { sessionId, kind, value = '', confidence } = req.body ?? {};
    if (typeof sessionId !== 'string' || !kinds.includes(kind) || typeof value !== 'string'
      || value.length > 400 || (confidence !== undefined && (
        typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1
      ))) return res.status(400).json({ error: 'Invalid call input.' });
    const trimmed = value.trim();
    let override;
    if ((kind === 'speech' || kind === 'text') && calls.allowProvider(sessionId, callerLine(req)) && detectIntent(trimmed) === 'unknown') {
      const classified = await classifyUnknownIntent(trimmed);
      if (classified) override = classified.intent;
    }
    res.json(calls.input(callerLine(req), sessionId, kind, trimmed, confidence, override, startedAt));
  });

  router.post('/voice-webhook', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
    const startedAt = performance.now();
    if (!authorizedWebhook(req)) return res.status(403).type('text/plain').send('Invalid telephony signature.');

    const line = String(req.body?.CallSid || callerLine(req));
    const callerNumber = req.body?.Direction === 'outbound-api' ? req.body?.To : req.body?.From;
    const fromPhone = typeof callerNumber === 'string' ? callerNumber.trim() : '';
    const phoneHash = fromPhone ? hashPhone(fromPhone) ?? undefined : undefined;
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : String(req.body?.sessionId || '');
    const digits = typeof req.body?.Digits === 'string' ? req.body.Digits.trim() : '';
    const speech = typeof req.body?.SpeechResult === 'string' ? req.body.SpeechResult.trim() : '';
    const reminderId = typeof req.query.reminderId === 'string' && /^\d+$/.test(req.query.reminderId)
      ? Number(req.query.reminderId) : undefined;
    const missedCall = req.query.missedCall === '1';

    try {
      let override;
      if (sessionId && !digits && speech && calls.allowProvider(sessionId, line) && detectIntent(speech) === 'unknown') {
        const classified = await classifyUnknownIntent(speech);
        if (classified) override = classified.intent;
      }
      const turn = !sessionId
        ? calls.start(line, { reminder: req.query.reminder === '1', reminderId, missedCall, phoneHash, phone: true })
        : digits
          ? calls.input(line, sessionId, 'key', digits, undefined, undefined, startedAt)
          : speech
            ? calls.input(line, sessionId, 'speech', speech, undefined, override, startedAt)
            : calls.input(line, sessionId, 'silence', '', undefined, undefined, startedAt);
      const audioId = await ensureTurnAudio(turn.text, turn.pace ?? 0.9);
      const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
      const audioUrl = audioId ? `${base}/api/audio/${audioId}.wav` : undefined;
      res.type('application/xml').send(renderVoiceXml(turn, '/api/call/voice-webhook', { audioUrl }));
    } catch (error) {
      const fallbackText = error instanceof CallError && error.status === 404
        ? 'यह कॉल समाप्त हो गई है। कृपया फिर से कॉल कीजिए।'
        : 'सेवा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद कॉल कीजिए।';
      res.type('application/xml').send(renderVoiceXml({ sessionId: sessionId || 'expired', stage: 'ended', text: fallbackText }));
    }
  });

  router.post('/reminder-status', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    if (!db || req.body?.Direction !== 'outbound-api' || !authorizedWebhook(req)) return res.sendStatus(403);
    const reminderId = Number(req.query.reminderId);
    const attempt = Number(req.query.attempt);
    const status = req.body.CallStatus;
    if (Number.isSafeInteger(reminderId) && Number.isSafeInteger(attempt)
      && ['completed', 'busy', 'failed', 'no-answer', 'canceled'].includes(status)) {
      recordReminderResult(db, reminderId, attempt, status === 'completed');
    }
    return res.sendStatus(204);
  });

  router.post('/missed-call-webhook', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    if (!authorizedWebhook(req)) return res.status(403).type('text/plain').send('Invalid telephony signature.');
    const fromPhone = typeof req.body?.From === 'string' ? normalizePhone(req.body.From) : null;
    const now = Date.now();
    for (const [key, until] of recentRingbacks) if (until <= now) recentRingbacks.delete(key);
    if (fromPhone && !recentRingbacks.has(fromPhone) && telephony?.status().status === 'configured') {
      recentRingbacks.set(fromPhone, now + 60_000);
      res.once('finish', () => { void telephony.placeMissedCallRingback(fromPhone); });
    }
    return res.type('application/xml').send(renderRejectXml());
  });

  return router;
}
