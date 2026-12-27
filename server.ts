import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { AUDIO_FRAME_TX } from './server/audioBridge.ts';
import {
  checkLoginRateLimit,
  claimInitialPassword,
  getAuthStatus,
  initAuthStore,
  issueSessionToken,
  requireAuth,
  verifyBearerToken,
  verifyCredentials,
} from './server/auth.ts';
import { scanHardware } from './server/hardwareScanner.ts';
import { RadioManager } from './server/radioManager.ts';
import { checkUpdateStatus, runSelfUpdate } from './server/updater.ts';

interface AuthedSocket {
  id: string;
  ws: WebSocket;
  authenticated: boolean;
  audioSubscribed: boolean;
}

async function startServer() {
  await initAuthStore();
  const radioManager = new RadioManager();
  await radioManager.init();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // Basic security headers for self-hosted remote exposure
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // --- Auth Endpoints ---
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      await claimInitialPassword(password);
      const session = issueSessionToken();
      res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Setup failed';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLoginRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many login attempts. Try again in 5 minutes.' });
      return;
    }
    const credential =
      typeof req.body?.password === 'string'
        ? req.body.password
        : typeof req.body?.token === 'string'
          ? req.body.token
          : '';
    if (!verifyCredentials(credential)) {
      res.status(401).json({ error: 'Invalid password or access token' });
      return;
    }
    const session = issueSessionToken();
    res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
  });

  // --- Protected Radio & Hardware Endpoints ---
  app.get('/api/hardware/scan', requireAuth, async (_req, res) => {
    const result = await scanHardware();
    res.json(result);
  });

  app.get('/api/profiles', requireAuth, (_req, res) => {
    res.json({
      profiles: radioManager.getProfiles(),
      activeProfileId: radioManager.getActiveProfile().id,
    });
  });

  app.put('/api/profiles/:id', requireAuth, async (req, res) => {
    try {
      const updated = await radioManager.updateProfile(req.params.id, req.body ?? {});
      res.json({ profile: updated, profiles: radioManager.getProfiles() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update profile';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/radio/select', requireAuth, async (req, res) => {
    try {
      const profileId = typeof req.body?.profileId === 'string' ? req.body.profileId : '';
      const state = await radioManager.selectProfile(profileId);
      res.json({ state });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to switch radio';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/radio/state', requireAuth, (_req, res) => {
    res.json({
      state: radioManager.getState(),
      catLog: radioManager.getCatLog(),
    });
  });

  app.get('/api/installer/script', requireAuth, async (_req, res) => {
    try {
      const scriptPath = path.resolve(process.cwd(), 'install.sh');
      const content = await fs.readFile(scriptPath, 'utf8');
      res.json({ filename: 'install.sh', content });
    } catch {
      res.status(404).json({ error: 'install.sh not found' });
    }
  });

  app.get('/api/system/update/status', requireAuth, async (_req, res) => {
    const status = await checkUpdateStatus();
    res.json(status);
  });

  app.post('/api/system/update', requireAuth, async (_req, res) => {
    const result = await runSelfUpdate(async () => {
      radioManager.executeAction('setPtt', { active: false, mode: 'ptt' }, 'system');
      radioManager.setAudioStreaming(false);
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // --- Vite / Static Frontend ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // --- HTTP / Optional HTTPS + WebSocket Server ---
  const tlsCertPath = process.env.TLS_CERT_PATH?.trim();
  const tlsKeyPath = process.env.TLS_KEY_PATH?.trim();
  const useTls = Boolean(tlsCertPath && tlsKeyPath);
  const server = useTls
    ? https.createServer(
        {
          cert: await fs.readFile(tlsCertPath!, 'utf8'),
          key: await fs.readFile(tlsKeyPath!, 'utf8'),
        },
        app
      )
    : http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Map<string, AuthedSocket>();

  function broadcastJson(payload: Record<string, unknown>) {
    const serialized = JSON.stringify(payload);
    for (const client of clients.values()) {
      if (client.authenticated && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  radioManager.on('state', (state) => {
    broadcastJson({ type: 'state', state });
  });

  radioManager.on('profiles', (profiles) => {
    broadcastJson({ type: 'profiles', profiles });
  });

  radioManager.on('cat-log', (entry) => {
    broadcastJson({ type: 'cat-log', entry });
  });

  radioManager.on('memories', (memories) => {
    broadcastJson({ type: 'memories', memories });
  });

  radioManager.on('watchdog', (info) => {
    broadcastJson({ type: 'watchdog', info });
  });

  radioManager.on('audio-rx', (packet: Buffer) => {
    for (const client of clients.values()) {
      if (
        client.authenticated &&
        client.audioSubscribed &&
        client.ws.readyState === WebSocket.OPEN &&
        client.ws.bufferedAmount < 32768
      ) {
        client.ws.send(packet, { binary: true });
      }
    }
  });

  wss.on('connection', (ws) => {
    const clientId = crypto.randomBytes(8).toString('hex');
    const record: AuthedSocket = {
      id: clientId,
      ws,
      authenticated: false,
      audioSubscribed: false,
    };
    clients.set(clientId, record);

    const authTimeout = setTimeout(() => {
      if (!record.authenticated) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 5000);

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (!record.authenticated) return;
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (buf.length > 1 && buf[0] === AUDIO_FRAME_TX) {
          radioManager.audioBridge.pushTxAudio(buf.subarray(1));
        }
        return;
      }

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }

      if (!record.authenticated) {
        if (msg.type === 'auth' && typeof msg.token === 'string' && verifyBearerToken(msg.token)) {
          record.authenticated = true;
          clearTimeout(authTimeout);
          ws.send(
            JSON.stringify({
              type: 'init',
              state: radioManager.getState(),
              profiles: radioManager.getProfiles(),
              catLog: radioManager.getCatLog(),
              memories: radioManager.getMemoryChannels(),
            })
          );
        } else {
          ws.close(4003, 'Unauthorized');
        }
        return;
      }

      if (msg.type === 'ping') {
        radioManager.recordHeartbeat(clientId);
        ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
        return;
      }

      if (msg.type === 'audio-subscribe') {
        record.audioSubscribed = Boolean(msg.enabled);
        const anySubscribed = Array.from(clients.values()).some((c) => c.authenticated && c.audioSubscribed);
        radioManager.setAudioStreaming(anySubscribed);
        return;
      }

      if (msg.type === 'action' && typeof msg.action === 'string') {
        radioManager.executeAction(
          msg.action,
          (msg.payload && typeof msg.payload === 'object' ? msg.payload : {}) as Record<string, unknown>,
          clientId
        );
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      clients.delete(clientId);
      const authedCount = Array.from(clients.values()).filter((c) => c.authenticated).length;
      radioManager.handleClientDisconnect(clientId, authedCount);
    });
  });

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    const scheme = useTls ? 'https' : 'http';
    console.log(`Yaesu SCU-Web Console listening on ${scheme}://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
