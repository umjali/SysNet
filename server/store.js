import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

let state = {
  players: {}
};

let saveQueue = Promise.resolve();

export function isSupabaseEnabled() {
  return Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY));
}

function getSupabaseConfig() {
  return {
    url: String(process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    key: String(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '')
  };
}

function buildSupabaseHeaders(key, extra = {}) {
  const headers = { apikey: key, ...extra };
  if (key.split('.').length === 3 && !key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function backfillPlayer(p) {
  if (!Array.isArray(p.knownPlayers)) p.knownPlayers = [];
  if (!Array.isArray(p.firewallLogs)) p.firewallLogs = [];
  if (!p.autoPolicy) p.autoPolicy = 'EQUILIBRADO';
  if (!p.caiLevel) p.caiLevel = 1;
  if (!p.revengeTargets) p.revengeTargets = {};
  if (!Array.isArray(p.history)) p.history = [];
}

function computeRowTier(p) {
  const sum = (p.atkLevel || 1) + (p.defLevel || 1) + (p.sysLevel || 1) + (p.caiLevel || 1);
  return sum >= 17 ? 3 : sum >= 10 ? 2 : 1;
}

export async function loadState() {
  if (isSupabaseEnabled()) {
    try {
      const { url, key } = getSupabaseConfig();
      const res = await fetch(`${url}/rest/v1/sysnet_players?select=handle,data`, {
        headers: buildSupabaseHeaders(key)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      state = { players: {} };
      for (const row of rows) {
        if (row?.handle && row?.data) {
          backfillPlayer(row.data);
          state.players[row.handle] = row.data;
        }
      }
    } catch (err) {
      console.error('Erro ao carregar do Supabase:', err.message);
    }
    return state;
  }

  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.players === 'object') {
        state = parsed;
        for (const p of Object.values(state.players)) {
          backfillPlayer(p);
        }
      }
    }
  } catch (err) {
    console.error('Erro ao carregar state.json:', err.message);
  }
  return state;
}

export function saveState() {
  if (isSupabaseEnabled()) {
    const { url, key } = getSupabaseConfig();
    const rows = Object.values(state.players).map(p => ({
      handle: p.handle,
      rep: p.rep ?? 100,
      credits: p.credits ?? 80,
      tier: computeRowTier(p),
      data: p,
      updated_at: new Date().toISOString()
    }));
    if (rows.length === 0) return;

    saveQueue = saveQueue.then(async () => {
      try {
        const res = await fetch(`${url}/rest/v1/sysnet_players?on_conflict=handle`, {
          method: 'POST',
          headers: buildSupabaseHeaders(key, {
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates'
          }),
          body: JSON.stringify(rows)
        });
        if (!res.ok) {
          console.error('Erro ao salvar no Supabase:', res.status, await res.text());
        }
      } catch (err) {
        console.error('Erro ao salvar no Supabase:', err.message);
      }
    });
    return;
  }

  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('Erro ao salvar state.json:', err.message);
  }
}

export function flushSaves() {
  return saveQueue;
}

export function getState() {
  return state;
}

export function resetState() {
  state = { players: {} };
  if (isSupabaseEnabled()) {
    const { url, key } = getSupabaseConfig();
    saveQueue = saveQueue.then(async () => {
      try {
        await fetch(`${url}/rest/v1/sysnet_players?handle=neq.__none__`, {
          method: 'DELETE',
          headers: buildSupabaseHeaders(key)
        });
      } catch (err) {
        console.error('Erro ao resetar Supabase:', err.message);
      }
    });
    return state;
  }
  saveState();
  return state;
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function authenticatePlayer(rawHandle, { pin, token } = {}) {
  const handle = String(rawHandle || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 14);
  if (handle.length < 3) {
    return { ok: false, status: 400, error: 'Use um apelido de 3 a 14 caracteres (letras/números).' };
  }

  const existing = state.players[handle];
  if (!existing) {
    const cleanPin = String(pin || '').trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { ok: false, status: 400, error: 'Defina um PIN numérico de 4 dígitos para registrar.' };
    }
    const pinSalt = crypto.randomBytes(16).toString('hex');
    const pinHash = crypto.scryptSync(cleanPin, pinSalt, 32).toString('hex');
    const sessionToken = crypto.randomBytes(16).toString('hex');

    state.players[handle] = {
      handle,
      pinSalt,
      pinHash,
      sessionToken,
      rep: 100,
      credits: 80,
      atkLevel: 1,
      defLevel: 1,
      sysLevel: 1,
      caiLevel: 1,
      defaultModule: 'BLOQUEIO',
      autoPolicy: 'EQUILIBRADO',
      shieldUntil: 0,
      revengeTargets: {},
      knownPlayers: [],
      firewallLogs: [],
      history: []
    };
    saveState();
    return { ok: true, player: state.players[handle], created: true };
  }

  if (token && safeEqualHex(String(token), existing.sessionToken || '')) {
    return { ok: true, player: existing, created: false };
  }

  const cleanPin = String(pin || '').trim();
  if (!/^\d{4}$/.test(cleanPin)) {
    return { ok: false, status: 401, error: 'Informe o PIN de 4 dígitos deste apelido.' };
  }

  const candidateHash = crypto.scryptSync(cleanPin, existing.pinSalt || '', 32).toString('hex');
  if (!safeEqualHex(candidateHash, existing.pinHash || '')) {
    return { ok: false, status: 401, error: 'PIN incorreto para este apelido.' };
  }

  if (!existing.sessionToken) {
    existing.sessionToken = crypto.randomBytes(16).toString('hex');
    saveState();
  }
  return { ok: true, player: existing, created: false };
}
