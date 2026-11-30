import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import express, { Router } from 'express';
import type { Request } from 'express';
import { ensureTurnAudio } from '../audio.js';
import { classifyUnknownIntent } from '../classify.js';
import type { Db } from '../db.js';
import { recordReminderResult } from '../reminders.js';
import { hashPhone, normalizePhone } from '../db.js';
import { selectOpenTopics } from '../open-question.js';
import { detectIntent } from '../intents.js';
import { publishLiveTurn } from '../live.js';
import { phoneSafeHindi, maskSensitiveNumbers } from '../numbers.js';
import { transcribe } from '../sarvam.js';
import { CallError, dialFailurePrompt, isAllowedLanguageSwitch, type CallService } from '../session.js';
import {
  deleteTwilioRecording, fetchTwilioRecording, phoneSttMode,
  renderRejectXml, renderVoiceXml, verifyTwilioSignature, type TelephonyAdapter,
} from '../telephony.js';

export function callerLine(req: Request) {
  // On Render, Cloudflare overwrites this header with the client address.
  // The addresses of proxies in the forwarded chain can change between turns.
  const renderClient = process.env.RENDER === 'true' ? req.get('cf-connecting-ip') : undefined;
  if (renderClient && isIP(renderClient)) return renderClient;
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
  const ipQuota = new Map<string, { count: number; until: number }>();

  router.use((req, res, next) => {
    const configured = Number(process.env.CALL_RATE_LIMIT || 120);
    const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : 120;
    const now = Date.now();
    for (const [key, entry] of ipQuota) if (entry.until <= now) ipQuota.delete(key);
    const ip = callerLine(req);
    const prev = ipQuota.get(ip) ?? { count: 0, until: now + 60_000 };
    if (prev.count >= limit) return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    ipQuota.set(ip, { ...prev, count: prev.count + 1 });
    next();
  });
  async function routeUnrecognizedQuestion(sessionId: string, line: string, question: string) {
    const scope = calls.openQuestionScope(sessionId, line, question);
    if (scope) return { topics: await selectOpenTopics(question, scope === 'next_date') };
    if (!calls.languageChosen(sessionId, line)) return { override: (await classifyUnknownIntent(question))?.intent };
    return {};
  }

  router.post('/start', (req, res) => {
    if (req.body?.reminder !== undefined && typeof req.body.reminder !== 'boolean') {
      return res.status(400).json({ error: 'Choose a regular or reminder call.' });
    }
    if (req.body?.missedCall !== undefined && typeof req.body.missedCall !== 'boolean') {
      return res.status(400).json({ error: 'Invalid missed-call flag.' });
    }
    res.json(calls.start(callerLine(req), {
      chooseLanguage: true,
      reminder: req.body?.reminder === true,
      missedCall: req.body?.missedCall === true,
    }));
  });

  router.post('/input', async (req, res) => {
    const startedAt = performance.now();
    const { sessionId, kind, value = '', confidence, alternatives } = req.body ?? {};
    if (typeof sessionId !== 'string' || !kinds.includes(kind) || typeof value !== 'string'
      || value.length > 400
      || (confidence !== undefined && (
        typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1
      ))
      || (alternatives !== undefined && (
        !Array.isArray(alternatives) || alternatives.length > 3
        || !alternatives.every((item) => typeof item === 'string' && item.length <= 400)
      ))) return res.status(400).json({ error: 'Invalid call input.' });
    const trimmed = value.trim();
    const cleanAlts = Array.isArray(alternatives) ? alternatives.map((item) => item.trim()).filter(Boolean) : undefined;
    const priorStage = calls.stage(sessionId, callerLine(req));
    const callerText = (kind === 'speech' || kind === 'text') && priorStage && priorStage !== 'pin' && trimmed
      ? maskSensitiveNumbers(trimmed)
      : undefined;
    const emitSimTurn = (turn: ReturnType<CallService['input']>) => {
      publishLiveTurn({
        id: randomUUID(),
        ts: new Date().toISOString(),
        channel: 'simulator',
        stage: turn.stage,
        language: turn.language,
        intent: turn.intent,
        ...(callerText ? { callerText } : {}),
        text: turn.text,
        gloss: turn.gloss,
        answered: turn.answered,
        caseLabel: turn.caseLabel,
        court: turn.court,
        source: turn.source,
        delayMs: Math.round(performance.now() - startedAt),
      });
      return turn;
    };
    if (kind === 'speech' || kind === 'text') {
      const generated = await calls.askCase(callerLine(req), sessionId, trimmed, startedAt, confidence);
      if (generated) return res.json(emitSimTurn(generated));
    }
    let override;
    let topics: Awaited<ReturnType<typeof selectOpenTopics>> = [];
    if ((kind === 'speech' || kind === 'text') && calls.allowProvider(sessionId, callerLine(req))
      && !isAllowedLanguageSwitch(trimmed)
      && (confidence === undefined || confidence >= 0.55) && detectIntent(trimmed) === 'unknown' && !cleanAlts?.some((alt) => detectIntent(alt) !== 'unknown')) {
      ({ override, topics = [] } = await routeUnrecognizedQuestion(sessionId, callerLine(req), trimmed));
    }
    res.json(emitSimTurn(calls.input(callerLine(req), sessionId, kind, trimmed, confidence, override, startedAt, cleanAlts, topics)));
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
    const recordingUrl = typeof req.body?.RecordingUrl === 'string' ? req.body.RecordingUrl.trim() : '';
    if (recordingUrl) res.once('finish', () => { void deleteTwilioRecording(recordingUrl); });
    const answeredBy = typeof req.body?.AnsweredBy === 'string' ? req.body.AnsweredBy.trim() : '';
    const reminderId = typeof req.query.reminderId === 'string' && /^\d+$/.test(req.query.reminderId)
      ? Number(req.query.reminderId) : undefined;
    const attempt = typeof req.query.attempt === 'string' && /^\d+$/.test(req.query.attempt)
      ? Number(req.query.attempt) : 1;
    const missedCall = req.query.missedCall === '1';

    if (/^(?:machine_|fax)/i.test(answeredBy)) {
      if (db && reminderId !== undefined) recordReminderResult(db, reminderId, attempt, false, 'voicemail');
      return res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    }

    let speech = typeof req.body?.SpeechResult === 'string' ? req.body.SpeechResult.trim() : '';
    let sttMs: number | undefined;
    if (sessionId && !digits && !speech && recordingUrl && phoneSttMode() === 'saaras' && calls.allowProvider(sessionId, line)) {
      const sttStart = performance.now();
      try {
        const wav = await fetchTwilioRecording(recordingUrl);
        if (wav && wav.length > 44) {
          const result = await transcribe(wav, 'audio/wav', 4000, 'unknown');
          speech = result.text;
        }
      } catch {
        speech = '';
      } finally {
        sttMs = performance.now() - sttStart;
      }
    }

    try {
      const logicStart = performance.now();
      const priorStage = sessionId ? calls.stage(sessionId, line) : undefined;
      const callerText = priorStage && priorStage !== 'pin' && !digits && speech ? maskSensitiveNumbers(speech) : undefined;
      let override;
      let topics: Awaited<ReturnType<typeof selectOpenTopics>> = [];
      const generated = sessionId && !digits && speech ? await calls.askCase(line, sessionId, speech, logicStart) : undefined;
      if (!generated && sessionId && !digits && speech && calls.allowProvider(sessionId, line)
        && !isAllowedLanguageSwitch(speech) && detectIntent(speech) === 'unknown') {
        ({ override, topics = [] } = await routeUnrecognizedQuestion(sessionId, line, speech));
      }
      const turn = generated ?? (!sessionId
        ? calls.start(line, { reminder: req.query.reminder === '1', reminderId, missedCall, phoneHash, phone: true, chooseLanguage: true })
        : digits === 'hangup'
          ? calls.input(line, sessionId, 'end', '', undefined, undefined, logicStart)
          : digits
          ? calls.input(line, sessionId, 'key', digits, undefined, undefined, logicStart)
          : speech
            ? calls.input(line, sessionId, 'speech', speech, undefined, override, logicStart, undefined, topics)
            : calls.input(line, sessionId, 'silence', '', undefined, undefined, logicStart));
      const ttsStart = performance.now();
      const audioId = digits === 'hangup' || turn.stage === 'language' ? null : await ensureTurnAudio(turn.text, turn.pace ?? 0.9, 2500, false, turn.language);
      const now = performance.now();
      const delayMs = Math.round(now - startedAt);
      calls.recordTurnTimings(turn, { sttMs, logicMs: ttsStart - logicStart, ttsMs: now - ttsStart, totalMs: delayMs });
      publishLiveTurn({
        id: randomUUID(),
        ts: new Date().toISOString(),
        channel: 'phone',
        stage: turn.stage,
        language: turn.language,
        intent: turn.intent,
        ...(callerText ? { callerText } : {}),
        text: turn.text,
        gloss: turn.gloss,
        answered: turn.answered,
        caseLabel: turn.caseLabel,
        court: turn.court,
        source: turn.source,
        delayMs,
      });
      const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
      const audioUrl = audioId ? `${base}/api/audio/${audioId}.wav` : undefined;
      res.type('application/xml').send(digits === 'hangup' ? '<Response><Hangup/></Response>'
        : renderVoiceXml(turn, '/api/call/voice-webhook', { audioUrl }));
    } catch (error) {
      const fallbackText = error instanceof CallError && error.status === 404
        ? 'यह कॉल समाप्त हो गई है। कृपया फिर से कॉल कीजिए।'
        : 'सेवा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद कॉल कीजिए।';
      res.type('application/xml').send(renderVoiceXml({ sessionId: sessionId || 'expired', stage: 'ended', text: fallbackText }));
    }
  });

  router.post('/dial-status', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
    const startedAt = performance.now();
    if (!authorizedWebhook(req)) return res.status(403).type('text/plain').send('Invalid telephony signature.');
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : String(req.body?.sessionId || '');
    const dialStatus = String(req.body?.DialCallStatus || '').toLowerCase();
    if (dialStatus === 'completed') {
      return res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    }
    const language = calls.language(sessionId, String(req.body?.CallSid || callerLine(req)));
    const text = language === 'hi'
      ? phoneSafeHindi(dialFailurePrompt.text)
      : (dialFailurePrompt[language === 'en' ? 'english' : language === 'kn' ? 'kannada' : 'telugu'] ?? dialFailurePrompt.english!);
    const gloss = language === 'hi' ? dialFailurePrompt.gloss : text;
    const ttsStart = performance.now();
    const audioId = await ensureTurnAudio(text, 0.9, 2500, false, language);
    const now = performance.now();
    const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
    const audioUrl = audioId ? `${base}/api/audio/${audioId}.wav` : undefined;
    const turn = { sessionId: sessionId || 'dial', stage: 'questions' as const, intent: 'legal_aid' as const, text, gloss, language };
    if (sessionId) calls.recordTurnTimings(turn, { logicMs: ttsStart - startedAt, ttsMs: now - ttsStart, totalMs: now - startedAt });
    publishLiveTurn({
      id: randomUUID(),
      ts: new Date().toISOString(),
      channel: 'phone',
      stage: 'questions',
      language,
      intent: 'legal_aid',
      text,
      gloss,
      delayMs: Math.round(now - startedAt),
    });
    return res.type('application/xml').send(renderVoiceXml(turn, '/api/call/voice-webhook', { audioUrl }));
  });

  router.post('/reminder-status', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    if (!db || req.body?.Direction !== 'outbound-api' || !authorizedWebhook(req)) return res.sendStatus(403);
    const reminderId = Number(req.query.reminderId);
    const attempt = Number(req.query.attempt);
    const status = req.body.CallStatus;
    const machine = /^(?:machine_|fax)/i.test(String(req.body?.AnsweredBy || ''));
    if (Number.isSafeInteger(reminderId) && Number.isSafeInteger(attempt)
      && ['completed', 'busy', 'failed', 'no-answer', 'canceled'].includes(status)) {
      recordReminderResult(db, reminderId, attempt, status === 'completed' && !machine, machine ? 'voicemail' : status);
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
