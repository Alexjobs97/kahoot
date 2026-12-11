'use strict';
/*
 * Quiz in Aula — server opzionale (HTTP statico + WebSocket).
 * Serve solo se NON usi la versione su GitHub Pages: la logica di gioco è in public/engine.js.
 * Avvio:  npm start     (porta: variabile PORT, default 3000)
 * Link pubblico dietro proxy/tunnel: variabile PUBLIC_URL (es. https://quiz.example.com)
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const QuizEngine = require('./public/engine.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_ROOMS = 100;
const ROOM_TTL_MS = 8 * 3600 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function lanIp() {
  const nets = os.networkInterfaces();
  const found = [];
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) found.push(n.address);
    }
  }
  return found.find((ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) || found[0] || null;
}

function baseUrlFor(req, port) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || `localhost:${port}`).split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostHeader);
  const h = m ? m[1] : hostHeader;
  const p = m && m[2] ? m[2] : String(port);
  if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(h)) {
    const ip = lanIp();
    if (ip) return `http://${ip}:${p}`;
  }
  return `${proto}://${hostHeader}`;
}


const GOOGLE_FORMS_CONFIG = path.join(__dirname, '.google-forms.local.json');
const MAX_GOOGLE_FORM_PAYLOAD = 2 * 1024 * 1024;

function readGoogleFormsConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(GOOGLE_FORMS_CONFIG, 'utf8'));
    const webAppUrl = String(config.webAppUrl || '').trim();
    const sharedSecret = String(config.sharedSecret || '');
    const parsedUrl = new URL(webAppUrl);
    const validUrl = parsedUrl.protocol === 'https:' &&
      parsedUrl.hostname === 'script.google.com' &&
      /^\/macros\/s\/[^/]+\/exec\/?$/.test(parsedUrl.pathname);
    return {
      configured: validUrl && sharedSecret.length >= 32 && !/^CHANGE_ME/i.test(sharedSecret),
      webAppUrl,
      sharedSecret,
    };
  } catch (e) {
    return { configured: false, webAppUrl: '', sharedSecret: '' };
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

function readJsonRequest(req, limit = MAX_GOOGLE_FORM_PAYLOAD) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > limit) {
        tooLarge = true;
        reject(new Error('Richiesta troppo grande.'));
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try { resolve(JSON.parse(body || '{}')); }
      catch (e) { reject(new Error('Il contenuto inviato non è JSON valido.')); }
    });
    req.on('error', reject);
  });
}

function validateGoogleFormPayload(input) {
  if (!input || !Array.isArray(input.questions) || !input.questions.length || input.questions.length > 500) {
    throw new Error('Il quiz deve contenere da 1 a 500 domande.');
  }
  const questions = input.questions.map((q, index) => {
    if (!q || typeof q.text !== 'string' || !q.text.trim() || q.text.length > 1000) {
      throw new Error('Testo non valido nella domanda ' + (index + 1) + '.');
    }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) {
      throw new Error('La domanda ' + (index + 1) + ' deve avere da 2 a 4 opzioni.');
    }
    const options = q.options.map((o) => {
      if (typeof o !== 'string' || !o.trim() || o.length > 500) {
        throw new Error('Opzione non valida nella domanda ' + (index + 1) + '.');
      }
      return o.trim();
    });
    if (new Set(options).size !== options.length) {
      throw new Error('La domanda ' + (index + 1) + ' contiene opzioni duplicate: Google Forms non potrebbe distinguere la risposta corretta.');
    }
    return { text: q.text.trim(), options };
  });
  return {
    questions,
    settings: { shuffleQuestions: !!(input.settings && input.settings.shuffleQuestions) },
  };
}

function requestAppsScript(urlValue, payload, redirectsLeft = 5, method = 'POST') {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlValue); } catch (e) { return reject(new Error('URL Google Apps Script non valido.')); }
    if (url.protocol !== 'https:' || !['script.google.com', 'script.googleusercontent.com'].includes(url.hostname)) {
      return reject(new Error('Reindirizzamento Google non attendibile.'));
    }
    const body = method === 'POST' ? JSON.stringify(payload) : '';
    const headers = method === 'POST' ? {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
    } : {};
    const request = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method,
      headers,
    }, (response) => {
      const status = response.statusCode || 0;
      const location = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.resume();
        if (redirectsLeft <= 0) return reject(new Error('Troppi reindirizzamenti da Google Apps Script.'));
        const nextUrl = new URL(location, url);
        const nextMethod = (status === 307 || status === 308) ? method : 'GET';
        return requestAppsScript(nextUrl.toString(), nextMethod === 'POST' ? payload : null, redirectsLeft - 1, nextMethod)
          .then(resolve, reject);
      }

      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        responseBody += chunk;
        if (Buffer.byteLength(responseBody, 'utf8') > MAX_GOOGLE_FORM_PAYLOAD) {
          response.destroy(new Error('Risposta troppo grande da Google Apps Script.'));
        }
      });
      response.on('end', () => {
        let data;
        try { data = JSON.parse(responseBody); }
        catch (e) {
          return reject(new Error('Google Apps Script ha restituito una risposta non valida (HTTP ' + status + '). Verifica la distribuzione Web App e i permessi.'));
        }
        if (status < 200 || status >= 300 || !data.ok) {
          return reject(new Error(data.error || ('Google Apps Script ha risposto con HTTP ' + status + '.')));
        }
        resolve(data);
      });
      response.on('error', reject);
    });
    request.setTimeout(35000, () => request.destroy(new Error('Timeout durante la creazione del Google Form.')));
    request.on('error', reject);
    if (method === 'POST') request.write(body);
    request.end();
  });
}

async function handleGoogleFormRequest(req, res) {
  const config = readGoogleFormsConfig();
  if (!config.configured) {
    return sendJson(res, 503, {
      ok: false,
      error: 'Google Forms non è ancora configurato. Segui i passaggi nel README e crea .google-forms.local.json.',
    });
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return sendJson(res, 403, { ok: false, error: 'Richiesta non autorizzata.' });
      }
    } catch (e) {
      return sendJson(res, 403, { ok: false, error: 'Origine della richiesta non valida.' });
    }
  }

  let payload;
  try { payload = validateGoogleFormPayload(await readJsonRequest(req)); }
  catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }

  try {
    const result = await requestAppsScript(config.webAppUrl, Object.assign({
      secret: config.sharedSecret,
    }, payload));
    return sendJson(res, 200, {
      ok: true,
      responderUrl: result.responderUrl,
      editUrl: result.editUrl,
    });
  } catch (e) {
    console.error('Errore Google Forms:', e.message);
    return sendJson(res, 502, { ok: false, error: e.message || 'Errore durante la creazione del Google Form.' });
  }
}


const GOOGLE_FORMS_CONFIG = path.join(__dirname, '.google-forms.local.json');
const MAX_GOOGLE_FORM_PAYLOAD = 2 * 1024 * 1024;

function isLoopbackRequest(req) {
  let hostname = '';
  try { hostname = new URL('http://' + String(req.headers.host || '')).hostname.toLowerCase(); }
  catch (e) { return false; }
  const hostIsLocal = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  const remote = String(req.socket && req.socket.remoteAddress || '').toLowerCase();
  const addressIsLocal = remote === '::1' || remote === '127.0.0.1' || remote.startsWith('::ffff:127.');
  return hostIsLocal && addressIsLocal;
}

function readGoogleFormsConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(GOOGLE_FORMS_CONFIG, 'utf8'));
    const webAppUrl = String(config.webAppUrl || '').trim();
    const sharedSecret = String(config.sharedSecret || '');
    const parsedUrl = new URL(webAppUrl);
    const validUrl = parsedUrl.protocol === 'https:' &&
      parsedUrl.hostname === 'script.google.com' &&
      /^\/macros\/s\/[^/]+\/exec\/?$/.test(parsedUrl.pathname);
    return {
      configured: validUrl && sharedSecret.length >= 32 && !/^CHANGE_ME/i.test(sharedSecret),
      webAppUrl,
      sharedSecret,
    };
  } catch (e) {
    return { configured: false, webAppUrl: '', sharedSecret: '' };
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

function readJsonRequest(req, limit = MAX_GOOGLE_FORM_PAYLOAD) {
  return new Promise((resolve, reject) => {
    let body = '';
    let finished = false;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (finished) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > limit) {
        finished = true;
        reject(new Error('Richiesta troppo grande.'));
      }
    });
    req.on('end', () => {
      if (finished) return;
      try { resolve(JSON.parse(body || '{}')); }
      catch (e) { reject(new Error('Il contenuto inviato non è JSON valido.')); }
    });
    req.on('error', (e) => {
      if (!finished) { finished = true; reject(e); }
    });
  });
}

function validateGoogleFormPayload(input) {
  if (!input || !Array.isArray(input.questions) || !input.questions.length || input.questions.length > 500) {
    throw new Error('Il quiz deve contenere da 1 a 500 domande.');
  }

  const questions = input.questions.map((q, index) => {
    if (!q || typeof q.text !== 'string' || !q.text.trim() || q.text.length > 1000) {
      throw new Error('Testo non valido nella domanda ' + (index + 1) + '.');
    }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) {
      throw new Error('La domanda ' + (index + 1) + ' deve avere da 2 a 4 opzioni.');
    }
    const options = q.options.map((value) => {
      if (typeof value !== 'string' || !value.trim() || value.length > 500) {
        throw new Error('Opzione non valida nella domanda ' + (index + 1) + '.');
      }
      return value.trim();
    });
    if (new Set(options).size !== options.length) {
      throw new Error('La domanda ' + (index + 1) + ' contiene opzioni duplicate.');
    }
    return { text: q.text.trim(), options };
  });

  return {
    questions,
    settings: { shuffleQuestions: !!(input.settings && input.settings.shuffleQuestions) },
  };
}

function requestAppsScript(urlValue, payload, redirectsLeft = 5, method = 'POST') {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlValue); }
    catch (e) { return reject(new Error('URL Google Apps Script non valido.')); }

    if (url.protocol !== 'https:' ||
        !['script.google.com', 'script.googleusercontent.com'].includes(url.hostname)) {
      return reject(new Error('Reindirizzamento Google non attendibile.'));
    }

    const body = method === 'POST' ? JSON.stringify(payload) : '';
    const headers = method === 'POST' ? {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
    } : {};

    const request = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method,
      headers,
    }, (response) => {
      const status = response.statusCode || 0;
      const location = response.headers.location;

      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.resume();
        if (redirectsLeft <= 0) return reject(new Error('Troppi reindirizzamenti da Google Apps Script.'));
        const nextUrl = new URL(location, url);
        const preserveMethod = status === 307 || status === 308;
        return requestAppsScript(
          nextUrl.toString(),
          preserveMethod ? payload : null,
          redirectsLeft - 1,
          preserveMethod ? method : 'GET'
        ).then(resolve, reject);
      }

      let responseBody = '';
      let tooLarge = false;
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        if (tooLarge) return;
        responseBody += chunk;
        if (Buffer.byteLength(responseBody, 'utf8') > MAX_GOOGLE_FORM_PAYLOAD) {
          tooLarge = true;
          response.destroy(new Error('Risposta troppo grande da Google Apps Script.'));
        }
      });
      response.on('end', () => {
        if (tooLarge) return;
        let data;
        try { data = JSON.parse(responseBody); }
        catch (e) {
          return reject(new Error(
            'Google Apps Script ha restituito una risposta non valida (HTTP ' + status +
            '). Controlla la distribuzione Web App e i permessi.'
          ));
        }
        if (status < 200 || status >= 300 || !data.ok) {
          return reject(new Error(data.error || ('Google Apps Script ha risposto con HTTP ' + status + '.')));
        }
        resolve(data);
      });
      response.on('error', reject);
    });

    request.setTimeout(35000, () => request.destroy(new Error('Timeout durante la creazione del Google Form.')));
    request.on('error', reject);
    if (method === 'POST') request.write(body);
    request.end();
  });
}

async function handleGoogleFormRequest(req, res) {
  if (!isLoopbackRequest(req)) return sendJson(res, 404, { ok: false, error: 'Non trovato.' });

  const origin = req.headers.origin;
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (!['localhost', '127.0.0.1', '::1'].includes(originUrl.hostname) ||
          originUrl.host !== req.headers.host) {
        return sendJson(res, 403, { ok: false, error: 'Richiesta non autorizzata.' });
      }
    } catch (e) {
      return sendJson(res, 403, { ok: false, error: 'Origine della richiesta non valida.' });
    }
  }

  const config = readGoogleFormsConfig();
  if (!config.configured) {
    return sendJson(res, 503, {
      ok: false,
      error: 'Google Forms non è ancora configurato. Segui i passaggi nel README e crea .google-forms.local.json.',
    });
  }

  let payload;
  try { payload = validateGoogleFormPayload(await readJsonRequest(req)); }
  catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }

  try {
    const result = await requestAppsScript(config.webAppUrl, Object.assign({
      secret: config.sharedSecret,
    }, payload));
    if (!result.responderUrl || !result.editUrl) {
      throw new Error('Google non ha restituito i link del modulo.');
    }
    return sendJson(res, 200, {
      ok: true,
      responderUrl: result.responderUrl,
      editUrl: result.editUrl,
    });
  } catch (e) {
    console.error('Errore Google Forms:', e.message);
    return sendJson(res, 502, { ok: false, error: e.message || 'Errore durante la creazione del Google Form.' });
  }
}

function start(port = parseInt(process.env.PORT, 10) || 3000) {
  const engine = QuizEngine.create();
  const rooms = engine.rooms;

  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end('Bad request'); }
    if (pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (pathname === '/api/google-form/status' && req.method === 'GET') {
      if (!isLoopbackRequest(req)) return sendJson(res, 404, { configured: false });
      const config = readGoogleFormsConfig();
      return sendJson(res, 200, { configured: config.configured });
    }
    if (pathname === '/api/google-form' && req.method === 'POST') {
      handleGoogleFormRequest(req, res).catch((e) => {
        console.error('Errore endpoint Google Forms:', e.message);
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Errore interno durante la creazione del Google Form.' });
      });
      return;
    }
    if (pathname === '/api/google-form') {
      res.writeHead(405, { 'Allow': 'GET, POST', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method not allowed');
    }
    // le pagine usano il WebSocket di questo server, non WebRTC
    if (pathname === '/config.js') {
      res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-cache' });
      return res.end("window.QUIZ_TRANSPORT = 'ws';\n");
    }
    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/host' || pathname === '/host/') pathname = '/host.html';
    const file = path.normalize(path.join(PUBLIC_DIR, pathname));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Pagina non trovata'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    });
  });

  const wss = new WebSocketServer({ server, maxPayload: 2 * 1024 * 1024 });
  let actualPort = port;

  async function createRoom(ws, msg) {
    if (rooms.size >= MAX_ROOMS) return ws.send(JSON.stringify({ t: 'error', msg: 'Server pieno, riprova tra poco.' }));
    const v = engine.validateNew(msg);
    if (v.error) return ws.send(JSON.stringify(v.error));
    const code = engine.newCode();
    const joinUrl = `${baseUrlFor(ws.req, actualPort)}/?c=${code}`;
    const qr = await QRCode.toDataURL(joinUrl, {
      errorCorrectionLevel: 'M', margin: 1, width: 640, color: { dark: '#14213d', light: '#ffffff' },
    });
    engine.createRoom(ws, msg, { code, joinUrl, qr });
  }

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.req = req;
    ws.ctx = null;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});
    ws.on('message', async (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      try {
        if (!ws.ctx && msg.t === 'host_create') return await createRoom(ws, msg);
        engine.handle(ws, msg);
      } catch (e) {
        console.error('Errore messaggio:', e);
      }
    });
    ws.on('close', () => engine.onClose(ws));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 25000);

  const janitor = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) if (now - room.lastActivity > ROOM_TTL_MS) engine.destroyRoom(room);
  }, 10 * 60 * 1000);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      actualPort = server.address().port;
      resolve({
        port: actualPort,
        rooms,
        close: () => new Promise((r) => {
          clearInterval(heartbeat); clearInterval(janitor);
          for (const room of [...rooms.values()]) engine.destroyRoom(room);
          for (const ws of wss.clients) ws.terminate();
          wss.close(() => server.close(() => r()));
        }),
      });
    });
  });
}

if (require.main === module) {
  start().then(({ port }) => {
    const ip = lanIp();
    console.log('\n  Quiz in Aula avviato ✔\n');
    console.log(`  Pannello istruttore:  http://localhost:${port}/host`);
    if (ip) console.log(`  Studenti (stessa rete Wi-Fi):  http://${ip}:${port}`);
    if (process.env.PUBLIC_URL) console.log(`  Indirizzo pubblico:   ${process.env.PUBLIC_URL}`);
    console.log('');
  }).catch((e) => { console.error('Impossibile avviare il server:', e.message); process.exit(1); });
}

module.exports = { start, isLoopbackRequest, validateGoogleFormPayload };
