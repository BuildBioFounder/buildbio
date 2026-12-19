// Small request helpers for the serverless functions (waitlist). These came from the retired coming-soon vault
const crypto = require('crypto');
// module; the vault itself was removed 2026-12-19 (founder approval, ledger 1668 item 9).

const NO_STORE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Pragma': 'no-cache',
};

function callerKey(req) {
  const fwd = req.headers['x-forwarded-for'];
  const ip = (typeof fwd === 'string' && fwd.split(',')[0].trim()) ||
    (req.socket && req.socket.remoteAddress) || 'unknown';
  return crypto.createHash('sha256').update(ip).digest('hex');
}

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise(resolve => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 4096) { raw = ''; req.destroy(); resolve({}); }
    });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

function json(res, status, payload, extraHeaders) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...NO_STORE, ...(extraHeaders || {}) });
  res.end(JSON.stringify(payload));
}

module.exports = { callerKey, readJsonBody, json };
