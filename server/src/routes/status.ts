import express, { Router } from 'express';
import { getCachedAudio } from '../audio.js';
import type { Db } from '../db.js';
import { nowIso } from '../db.js';
import { sarvamStatus, sttStatus, synthesize, transcribe } from '../sarvam.js';
import { liveDemoEnabled, recentLiveTurns, subscribeLiveTurns } from '../live.js';
import type { CallService } from '../session.js';
import type { TelephonyAdapter } from '../telephony.js';
import { callerLine } from './call.js';

export function statusRoutes(db: Db, calls: CallService, telephony: TelephonyAdapter) {
  const router = Router();
  const quota = new Map<string, { count: number; until: number }>();

  function allowRequest(line: string) {
    const now = Date.now();
    for (const [key, value] of quota) if (value.until < now) quota.delete(key);
    const previous = quota.get(line) ?? { count: 0, until: now + 60_000 };
    if (previous.count >= 12) return false;
    quota.set(line, { ...previous, count: previous.count + 1 });
    return true;
  }

  router.get('/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });
  router.get('/status', (_req, res) => res.json({
    sarvam: sarvamStatus(), stt: sttStatus(), telephony: telephony.status(), synthetic: true, clock: nowIso(db),
    usingDefaultPassword: !process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'tareekh-demo',
    liveCalls: liveDemoEnabled(),
  }));
  router.get('/telephony/status', (_req, res) => res.json(telephony.status()));
  router.get('/reminders/incoming', (_req, res) => res.json({ pending: calls.hasIncoming() }));
  router.get('/live', (req, res) => {
    if (!liveDemoEnabled()) return res.sendStatus(404);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive',
    });
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');
    for (const event of recentLiveTurns()) {
      res.write(`event: turn\ndata: ${JSON.stringify(event)}\n\n`);
    }
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
    const unsubscribe = subscribeLiveTurns((event) => {
      res.write(`event: turn\ndata: ${JSON.stringify(event)}\n\n`);
    });
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
  router.get('/audio/:turnId.wav', (req, res) => {
    const wav = getCachedAudio(req.params.turnId);
    if (!wav) return res.status(404).end();
    res.type('audio/wav').send(wav);
  });

  router.post('/voice/stt', express.raw({ type: ['audio/*', 'video/webm'], limit: '2mb' }), async (req, res) => {
    if (sttStatus().status === 'key not set') return res.status(503).json({ error: 'Speech provider key not set.' });
    const mime = req.get('content-type')?.split(';')[0] ?? '';
    if (!Buffer.isBuffer(req.body) || !req.body.length || !/^(?:audio\/(?:webm|wav|ogg|mp4)|video\/webm)$/.test(mime)) {
      return res.status(400).json({ error: 'Record a short utterance in a supported audio format.' });
    }
    const line = callerLine(req);
    if (!calls.allowProvider(req.get('X-Tareekh-Call') ?? '', line)) return res.status(401).json({ error: 'Open an authorised call first.' });
    if (!allowRequest(line)) return res.status(429).json({ error: 'Please use the browser or keypad.' });
    try {
      res.json(await transcribe(req.body, mime, 8500, 'unknown'));
    } catch {
      res.status(502).json({ error: 'Speech provider unavailable. You can use the browser microphone or keypad.' });
    }
  });
  router.post('/voice/tts', async (req, res) => {
    if (sarvamStatus().status === 'key not set') return res.status(503).json({ error: 'Speech provider key not set.' });
    const text: unknown = req.body?.text;
    const pace: unknown = req.body?.pace;
    const line = callerLine(req);
    if (typeof text !== 'string' || !text.length || text.length > 2500
      || !calls.allowProvider(req.get('X-Tareekh-Call') ?? '', line, text)) {
      return res.status(400).json({ error: 'Only the latest call response can be read.' });
    }
    if (!allowRequest(line)) return res.status(429).json({ error: 'Please use the browser voice.' });
    try {
      res.type('audio/wav').send(await synthesize(text, typeof pace === 'number' ? pace : 0.9, undefined, 8500, calls.language(req.get('X-Tareekh-Call') ?? '', line)));
    } catch {
      res.status(502).json({ error: 'Speech provider unavailable. Use the browser voice.' });
    }
  });
  return router;
}
