import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function contactKey() {
  const key = process.env.PHONE_CONTACT_KEY?.trim() ?? '';
  return /^[0-9a-f]{64}$/i.test(key) ? Buffer.from(key, 'hex') : null;
}

export function encryptContact(phone: string): string | null {
  const key = contactKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(phone, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function decryptContact(value: string | null): string | null {
  const key = contactKey();
  if (!value || !key) return null;
  const encrypted = Buffer.from(value, 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
