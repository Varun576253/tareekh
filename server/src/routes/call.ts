import { Router } from 'express';
import type { Request } from 'express';
import type { CallService } from '../session.js';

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
    res.json(calls.start(callerLine(req), req.body?.reminder === true));
  });
  router.post('/input', (req, res) => {
    const { sessionId, kind, value = '', confidence } = req.body ?? {};
    if (typeof sessionId !== 'string' || !kinds.includes(kind) || typeof value !== 'string'
      || value.length > 400 || (confidence !== undefined && (
        typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1
      ))) return res.status(400).json({ error: 'Invalid call input.' });
    res.json(calls.input(callerLine(req), sessionId, kind, value.trim(), confidence));
  });
  return router;
}
