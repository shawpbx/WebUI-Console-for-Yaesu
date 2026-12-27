import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

interface StoredAuthRecord {
  saltHex: string;
  hashHex: string;
  createdAt: number;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// Simple per-IP login rate limiter (10 attempts / 5 min)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

let cachedAuthRecord: StoredAuthRecord | null = null;

function getEnvPassword(): string | null {
  const pw = process.env.RIG_AUTH_PASSWORD?.trim();
  return pw && pw.length > 0 ? pw : null;
}

function getEnvStaticToken(): string | null {
  const tok = process.env.RIG_AUTH_TOKEN?.trim();
  return tok && tok.length > 0 ? tok : null;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password: string, saltHex?: string): { saltHex: string; hashHex: string } {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    saltHex: salt.toString('hex'),
    hashHex: derived.toString('hex'),
  };
}

export async function initAuthStore(): Promise<void> {
  try {
    const raw = await fs.readFile(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredAuthRecord;
    if (parsed.saltHex && parsed.hashHex) {
      cachedAuthRecord = parsed;
    }
  } catch {
    cachedAuthRecord = null;
  }
}

export function isSetupRequired(): boolean {
  if (getEnvPassword() || getEnvStaticToken()) return false;
  return cachedAuthRecord === null;
}

export function getAuthStatus(): {
  setupRequired: boolean;
  envConfigured: boolean;
  tokenAuthEnabled: boolean;
} {
  return {
    setupRequired: isSetupRequired(),
    envConfigured: Boolean(getEnvPassword()),
    tokenAuthEnabled: Boolean(getEnvStaticToken()),
  };
}

export async function claimInitialPassword(password: string): Promise<void> {
  if (!isSetupRequired()) {
    throw new Error('Operator password is already configured');
  }
  if (typeof password !== 'string' || password.trim().length < 6) {
    throw new Error('Password must be at least 6 characters');
  }
  const { saltHex, hashHex } = hashPassword(password.trim());
  const record: StoredAuthRecord = {
    saltHex,
    hashHex,
    createdAt: Date.now(),
  };
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(AUTH_FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
  cachedAuthRecord = record;
}

export function verifyCredentials(secretInput: string): boolean {
  if (typeof secretInput !== 'string' || secretInput.length === 0) return false;

  const envToken = getEnvStaticToken();
  if (envToken && timingSafeStringEqual(secretInput, envToken)) {
    return true;
  }

  const envPassword = getEnvPassword();
  if (envPassword) {
    return timingSafeStringEqual(secretInput, envPassword);
  }

  if (cachedAuthRecord) {
    const candidate = hashPassword(secretInput, cachedAuthRecord.saltHex);
    return timingSafeStringEqual(candidate.hashHex, cachedAuthRecord.hashHex);
  }

  return false;
}

export function issueSessionToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');
  return {
    token: `${payload}.${sig}`,
    expiresAt,
  };
}

export function verifyBearerToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') return false;

  const envToken = getEnvStaticToken();
  if (envToken && timingSafeStringEqual(token, envToken)) {
    return true;
  }

  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp || !nonce || !sig) return false;

  const payload = `${expStr}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');

  return timingSafeStringEqual(sig, expectedSig);
}

export function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  rec.count += 1;
  return rec.count <= 15;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!verifyBearerToken(token)) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  next();
}
