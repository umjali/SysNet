import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  VECTORS,
  MODULES,
  AUTO_POLICIES,
  PVE_TARGETS,
  computeTier,
  computeBalance,
  upgradeCost,
  getUnlockedVectors,
  getUnlockedModules,
  computeBaseEta,
  computeAutoChance,
  computeSpeedMultiplier,
  computeRealEtaSeconds,
  computePvpSettlement,
  createInvasion,
  applyAttackerAction,
  applyFirewallAction,
  stepInvasion,
  investigateFirewallLog
} from './engine.js';
import { loadState, saveState, getState, resetState, authenticatePlayer, isSupabaseEnabled, flushSaves } from './store.js';

const app = express();
app.use(express.json());
app.use(express.static(path.resolve(process.cwd(), 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const activeInvasions = new Map(); // id -> invasion
const clients = new Map(); // ws -> handle

function getPlayerInvasion(handle) {
  for (const inv of activeInvasions.values()) {
    if (inv.status === 'active' && (inv.attackerHandle === handle || (inv.targetType === 'pvp' && inv.targetId === handle))) {
      return inv;
    }
  }
  return null;
}

function buildPublicPlayer(p, nowMs = Date.now()) {
  const tierInfo = computeTier(p);
  const rawLogs = (p.firewallLogs || []).slice(-15).reverse();
  const firewallLogs = rawLogs.map(l => ({
    id: l.id,
    timestamp: l.timestamp,
    attackerHandle: l.stealthHidden ? null : l.attackerHandle,
    vector: l.vector,
    mode: l.mode,
    autoPolicy: l.autoPolicy || 'EQUILIBRADO',
    myModule: l.myModule,
    outcome: l.outcome,
    rollChance: l.rollChance,
    repDelta: l.repDelta,
    crDelta: l.crDelta,
    stealthHidden: !!l.stealthHidden,
    investigated: !!l.investigated
  }));
  const autoFinished = rawLogs.filter(l => (l.mode === 'CAI' || l.mode === 'AUTO') && l.outcome !== 'ABORTADO');
  const autoBlocked = autoFinished.filter(l => l.outcome === 'BLOQUEADO').length;
  const autoStats = {
    total: autoFinished.length,
    blocked: autoBlocked,
    rate: autoFinished.length > 0 ? Math.round((autoBlocked / autoFinished.length) * 100) : 0
  };

  return {
    handle: p.handle,
    rep: p.rep,
    credits: p.credits,
    atkLevel: p.atkLevel,
    defLevel: p.defLevel,
    sysLevel: p.sysLevel,
    caiLevel: p.caiLevel || 1,
    defaultModule: p.defaultModule,
    autoPolicy: p.autoPolicy || 'EQUILIBRADO',
    tier: tierInfo.tier,
    tierSum: tierInfo.sum,
    tierLabel: tierInfo.label,
    balance: computeBalance(p),
    shieldActive: p.shieldUntil > nowMs,
    shieldRemainingSec: Math.max(0, Math.ceil((p.shieldUntil - nowMs) / 1000)),
    unlockedVectors: getUnlockedVectors(p.atkLevel),
    unlockedModules: getUnlockedModules(p.defLevel),
    revengeTargets: p.revengeTargets || {},
    firewallLogs,
    autoStats,
    uninvestigatedCount: rawLogs.filter(l => l.stealthHidden).length,
    freeInvestigation: (p.sysLevel || 1) >= 3,
    history: (p.history || []).slice(-8).reverse()
  };
}

function recordInteraction(atk, target, vector) {
  if (!atk || !target) return;
  if (!Array.isArray(atk.knownPlayers)) atk.knownPlayers = [];
  if (!Array.isArray(target.knownPlayers)) target.knownPlayers = [];
  if (!atk.knownPlayers.includes(target.handle)) atk.knownPlayers.push(target.handle);
  if (vector !== 'STEALTH' && !target.knownPlayers.includes(atk.handle)) {
    target.knownPlayers.push(atk.handle);
  }
}

function buildStateSnapshot(handle) {
  const nowMs = Date.now();
  const st = getState();
  const me = st.players[handle] ? buildPublicPlayer(st.players[handle], nowMs) : null;
  const known = new Set(st.players[handle]?.knownPlayers || []);

  const pvpTargets = Object.values(st.players)
    .filter(p => p.handle !== handle)
    .map(p => ({
      handle: p.handle,
      rep: known.has(p.handle) ? p.rep : null,
      repKnown: known.has(p.handle),
      isRich: p.credits >= 150,
      tier: computeTier(p).tier,
      defLevel: p.defLevel,
      shieldRemainingSec: Math.max(0, Math.ceil((p.shieldUntil - nowMs) / 1000)),
      isRevenge: !!(me?.revengeTargets?.[p.handle] > nowMs)
    }));

  const ranking = Object.values(st.players)
    .map(p => ({
      handle: p.handle,
      rep: (p.handle === handle || known.has(p.handle)) ? p.rep : null,
      trueRep: p.rep,
      isRich: p.credits >= 150,
      tier: computeTier(p).tier,
      balance: computeBalance(p)
    }))
    .sort((a, b) => b.trueRep - a.trueRep)
    .map(({ trueRep, ...rest }) => rest);

  const inv = getPlayerInvasion(handle);
  let invasionView = null;
  if (inv) {
    // Se for Stealth e ainda não deu o tempo de alerta, ou se delegou ao CAI, esconde do Firewall
    if (inv.targetId === handle && (nowMs < inv.stealthAlertAt || inv.delegatedToCai)) {
      invasionView = null;
    } else {
      invasionView = sanitizeInvasionFor(inv, handle, nowMs);
    }
  }

  return { me, pvpTargets, pveTargets: PVE_TARGETS, ranking, invasion: invasionView };
}

function buildMySummary(inv, isAttacker) {
  if (inv.status !== 'finished' || !inv.outcome) return null;
  const w = inv.outcome.winner;
  const reason = inv.outcome.reason;
  const rollChance = inv.outcome.roll?.chance;

  if (w === 'aborted') {
    return {
      didWin: 'aborted',
      repDelta: 0,
      crDelta: 0,
      headline: isAttacker ? 'CONEXÃO ABORTADA' : 'INVASOR ABORTOU',
      detail: isAttacker ? 'Logs limpos a tempo. Nenhum REP foi perdido.' : 'O Vetor de Ataque recuou antes de concluir.'
    };
  }

  if (isAttacker) {
    const win = w === 'attacker';
    return {
      didWin: win ? 'win' : 'loss',
      repDelta: inv.outcome.attackerRepDelta ?? 0,
      crDelta: inv.outcome.attackerCrDelta ?? 0,
      headline: win
        ? (reason === 'manual_breach' ? 'VITÓRIA · FIREWALL SUPERADO' : 'VITÓRIA · CAI SUPERADO')
        : (reason === 'manual_trace' ? 'DERROTA · RASTREADO PELO FIREWALL' : 'DERROTA · RASTREADO PELO CAI AUTOMÁTICO'),
      detail: win
        ? 'Penetração chegou a 100% antes do Trace.'
        : 'Trace chegou a 100% antes da penetração concluir.'
    };
  } else {
    const win = w === 'firewall';
    const rev = inv.outcome.revengeUnlocked ? ' Contra-ataque liberado!' : '';
    return {
      didWin: win ? 'win' : 'loss',
      repDelta: inv.outcome.firewallRepDelta ?? 0,
      crDelta: inv.outcome.firewallCrDelta ?? 0,
      headline: win
        ? (reason === 'manual_trace' ? 'VITÓRIA · INVASOR RASTREADO' : 'VITÓRIA · CAI AUTOMÁTICO RASTREOU')
        : 'DERROTA · SUA REDE FOI INVADIDA',
      detail: win
        ? `Trace chegou a 100% ${reason === 'manual_trace' ? 'no duelo manual' : 'pelo CAI Automático'}.${rev}`
        : 'O Vetor de Ataque completou 100% de penetração.'
    };
  }
}

function sanitizeInvasionFor(inv, handle, nowMs = Date.now()) {
  const isAttacker = inv.attackerHandle === handle;
  const bluffActive = nowMs < (inv.bluffUntil || 0);
  let clue = VECTORS[inv.vector]?.clue || '';
  if (bluffActive && inv.bluffVector && VECTORS[inv.bluffVector]) {
    clue = VECTORS[inv.bluffVector].clue;
    if ((inv.defenderSnapshot?.sysLevel || 1) >= 4) {
      clue += ' [SINAL INSTÁVEL]';
    }
  }
  const activeEffect = (inv.lastEffect && (nowMs - inv.lastEffect.at) < 3500 && (isAttacker || inv.lastEffect.target !== 'blefe'))
    ? inv.lastEffect
    : null;
  const progressPct = Math.max(0, Math.min(100, Math.round(((inv.etaTotal - inv.etaRemaining) / Math.max(1, inv.etaTotal)) * 100)));
  return {
    id: inv.id,
    role: isAttacker ? 'attacker' : 'firewall',
    targetType: inv.targetType,
    attackerHandle: (!isAttacker && inv.vector === 'STEALTH' && !inv.manualActive) ? 'ORIGEM OCULTA (STEALTH)' : inv.attackerHandle,
    targetName: inv.targetName,
    vector: isAttacker ? inv.vector : null,
    clue: !isAttacker ? clue : null,
    flow: isAttacker ? inv.flow : null,
    activeModule: (inv.deepRecon || !isAttacker || inv.manualActive) ? inv.activeModule : 'OCULTO',
    manualActive: inv.manualActive,
    caiLevel: inv.defenderSnapshot?.caiLevel || 1,
    etaTotal: Math.ceil(inv.etaTotal),
    etaRemaining: computeRealEtaSeconds(inv),
    serverNowMs: nowMs,
    progressPct,
    speedMult: computeSpeedMultiplier(inv),
    autoChance: !inv.manualActive ? computeAutoChance(inv.attackerSnapshot, inv.defenderSnapshot, inv.vector, inv.activeModule) : null,
    trace: Math.round(inv.trace),
    focusTraceRemaining: Math.max(0, Math.ceil(((inv.focusTraceUntil || 0) - nowMs) / 1000)),
    bluffRemaining: isAttacker ? Math.max(0, Math.ceil(((inv.bluffUntil || 0) - nowMs) / 1000)) : 0,
    bluffVector: (isAttacker && bluffActive) ? inv.bluffVector : null,
    activeEffect,
    ram: isAttacker ? inv.atkRam : inv.defRam,
    maxRam: isAttacker ? inv.atkMaxRam : inv.defMaxRam,
    abortRemaining: Math.ceil(inv.abortRemaining),
    cd: {
      pivot: Math.max(0, Math.ceil((inv.cd.pivotUntil - nowMs) / 1000)),
      flow: Math.max(0, Math.ceil((inv.cd.flowUntil - nowMs) / 1000)),
      bluff: Math.max(0, Math.ceil(((inv.cd.bluffUntil || 0) - nowMs) / 1000)),
      posture: Math.max(0, Math.ceil((inv.cd.postureUntil - nowMs) / 1000)),
      tarpit: Math.max(0, Math.ceil((inv.cd.tarpitUntil - nowMs) / 1000)),
      focus: Math.max(0, Math.ceil((inv.cd.focusUntil - nowMs) / 1000))
    },
    logs: inv.logs.slice(-4),
    status: inv.status,
    outcome: inv.outcome,
    mySummary: buildMySummary(inv, isAttacker)
  };
}

function sendToHandle(handle, payload) {
  const msg = JSON.stringify(payload);
  for (const [ws, h] of clients.entries()) {
    if (h === handle && ws.readyState === 1) {
      ws.send(msg);
    }
  }
}

function broadcastStateAll() {
  for (const [ws, h] of clients.entries()) {
    if (ws.readyState === 1 && h) {
      ws.send(JSON.stringify({ type: 'state', data: buildStateSnapshot(h) }));
    }
  }
}

function settleInvasion(inv) {
  const st = getState();
  const atk = st.players[inv.attackerHandle];
  const nowMs = Date.now();
  const winner = inv.outcome?.winner;

  if (inv.targetType === 'pve') {
    const pve = PVE_TARGETS.find(x => x.id === inv.targetId);
    if (winner === 'attacker') {
      atk.rep += pve.repReward;
      atk.credits += pve.crReward;
      inv.outcome.attackerRepDelta = pve.repReward;
      inv.outcome.attackerCrDelta = pve.crReward;
      atk.history.push(`PvE ${pve.name}: +${pve.repReward} REP, +${pve.crReward} CR`);
    } else if (winner === 'firewall') {
      inv.outcome.attackerRepDelta = 0;
      inv.outcome.attackerCrDelta = 0;
      atk.history.push(`PvE ${pve.name}: Rastreado (0 perda)`);
    } else {
      inv.outcome.attackerRepDelta = 0;
      inv.outcome.attackerCrDelta = 0;
      atk.history.push(`PvE ${pve.name}: Abortado`);
    }
  } else {
    const def = st.players[inv.targetId];
    const isRevenge = (atk.revengeTargets?.[def.handle] || 0) > nowMs;
    const s = computePvpSettlement({ atk, def, winner, reason: inv.outcome?.reason, isRevenge });

    atk.rep = Math.max(0, atk.rep + s.atkRepDelta);
    atk.credits = Math.max(0, atk.credits + s.atkCrDelta);
    def.rep = Math.max(0, def.rep + s.defRepDelta);
    def.credits = Math.max(0, def.credits + s.defCrDelta);

    inv.outcome.attackerRepDelta = s.atkRepDelta;
    inv.outcome.attackerCrDelta = s.atkCrDelta;
    inv.outcome.firewallRepDelta = s.defRepDelta;
    inv.outcome.firewallCrDelta = s.defCrDelta;
    inv.outcome.revengeUnlocked = s.revengeUnlocked;

    if (winner === 'attacker') {
      def.shieldUntil = nowMs + 120000;
      atk.history.push(`Invadiu ${def.handle}: +${s.atkRepDelta} REP, +${s.atkCrDelta} CR`);
      def.history.push(`Invadido por ${inv.vector === 'STEALTH' ? 'ORIGEM OCULTA' : atk.handle}: ${s.defRepDelta} REP, ${s.defCrDelta} CR`);
    } else if (winner === 'firewall') {
      const isManual = inv.outcome?.reason === 'manual_trace';
      if (isManual) {
        if (!Array.isArray(def.knownPlayers)) def.knownPlayers = [];
        if (!def.knownPlayers.includes(atk.handle)) def.knownPlayers.push(atk.handle);
      }
      def.revengeTargets[atk.handle] = nowMs + 300000;
      atk.history.push(`Rastreado por ${def.handle}: ${s.atkRepDelta} REP, ${s.atkCrDelta} CR`);
      def.history.push(`Segurou ${inv.vector === 'STEALTH' && !isManual ? 'ORIGEM OCULTA' : atk.handle} (${isManual ? 'Manual' : 'Auto'}): +${s.defRepDelta} REP, +${s.defCrDelta} CR`);
    } else {
      atk.history.push(`Abortou invasão em ${def.handle} (0 perda)`);
      def.history.push(`${inv.vector === 'STEALTH' && !inv.manualActive ? 'ORIGEM OCULTA' : atk.handle} abortou invasão`);
    }

    if (!Array.isArray(def.firewallLogs)) def.firewallLogs = [];
    const stealthHidden = inv.vector === 'STEALTH' && !(winner === 'firewall' && inv.manualActive);
    def.firewallLogs.push({
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowMs,
      attackerHandle: atk.handle,
      vector: inv.vector,
      mode: inv.manualActive ? 'MANUAL' : 'CAI',
      autoPolicy: inv.autoPolicy || 'EQUILIBRADO',
      myModule: inv.activeModule,
      outcome: winner === 'firewall' ? 'BLOQUEADO' : winner === 'attacker' ? 'INVADIDO' : 'ABORTADO',
      rollChance: inv.outcome?.roll?.chance ?? null,
      repDelta: s.defRepDelta,
      crDelta: s.defCrDelta,
      stealthHidden,
      investigated: !stealthHidden
    });
    if (def.firewallLogs.length > 15) def.firewallLogs = def.firewallLogs.slice(-15);
  }

  saveState();
  sendToHandle(inv.attackerHandle, { type: 'invasion_end', data: sanitizeInvasionFor(inv, inv.attackerHandle, nowMs) });
  if (inv.targetType === 'pvp') {
    sendToHandle(inv.targetId, { type: 'invasion_end', data: sanitizeInvasionFor(inv, inv.targetId, nowMs) });
  }
  activeInvasions.delete(inv.id);
  broadcastStateAll();
}

// Loop autoritativo de 500ms com dt real
setInterval(() => {
  const nowMs = Date.now();
  for (const inv of activeInvasions.values()) {
    if (inv.status !== 'active') continue;
    const dtSeconds = Math.min(2.0, Math.max(0.05, (nowMs - (inv.lastTickAt || (nowMs - 500))) / 1000));
    stepInvasion(inv, dtSeconds, nowMs);
    if (inv.status === 'finished') {
      settleInvasion(inv);
    } else {
      sendToHandle(inv.attackerHandle, { type: 'invasion_tick', data: sanitizeInvasionFor(inv, inv.attackerHandle, nowMs) });
      if (inv.targetType === 'pvp' && nowMs >= inv.stealthAlertAt && !inv.delegatedToCai) {
        sendToHandle(inv.targetId, { type: 'invasion_tick', data: sanitizeInvasionFor(inv, inv.targetId, nowMs) });
      }
    }
  }
}, 500);

// REST Endpoints
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    storage: isSupabaseEnabled() ? 'supabase' : 'local',
    players: Object.keys(getState().players).length,
    uptimeSec: Math.round(process.uptime())
  });
});

app.post('/api/login', (req, res) => {
  const result = authenticatePlayer(req.body?.handle, {
    pin: req.body?.pin,
    token: req.body?.token
  });
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  res.json({
    ...buildStateSnapshot(result.player.handle),
    token: result.player.sessionToken,
    created: result.created
  });
});

app.get('/api/state', (req, res) => {
  const handle = String(req.query.handle || '').toUpperCase();
  const st = getState();
  if (!st.players[handle]) return res.status(404).json({ error: 'Jogador não encontrado.' });
  res.json(buildStateSnapshot(handle));
});

app.post('/api/upgrade', (req, res) => {
  const { handle, track } = req.body || {};
  const p = getState().players[String(handle || '').toUpperCase()];
  if (!p) return res.status(404).json({ error: 'Jogador não encontrado.' });
  if (!['atkLevel', 'defLevel', 'sysLevel', 'caiLevel'].includes(track)) return res.status(400).json({ error: 'Trilha inválida.' });

  const cost = upgradeCost(p[track]);
  if (p.credits < cost) return res.status(400).json({ error: 'Créditos insuficientes.' });

  p.credits -= cost;
  p[track] += 1;
  saveState();
  broadcastStateAll();
  res.json(buildStateSnapshot(p.handle));
});

app.post('/api/defense-default', (req, res) => {
  const { handle, module } = req.body || {};
  const p = getState().players[String(handle || '').toUpperCase()];
  if (!p) return res.status(404).json({ error: 'Jogador não encontrado.' });
  if (!getUnlockedModules(p.defLevel).includes(module)) return res.status(400).json({ error: 'Módulo não desbloqueado.' });

  p.defaultModule = module;
  saveState();
  res.json(buildStateSnapshot(p.handle));
});

app.post('/api/defense-policy', (req, res) => {
  const { handle, policy } = req.body || {};
  const p = getState().players[String(handle || '').toUpperCase()];
  if (!p) return res.status(404).json({ error: 'Jogador não encontrado.' });
  if (!AUTO_POLICIES.includes(policy)) return res.status(400).json({ error: 'Estratégia inválida.' });

  p.autoPolicy = policy;
  saveState();
  res.json(buildStateSnapshot(p.handle));
});

app.post('/api/attack', (req, res) => {
  const { handle, targetType, targetId, vector, deepRecon } = req.body || {};
  const st = getState();
  const atk = st.players[String(handle || '').toUpperCase()];
  if (!atk) return res.status(404).json({ error: 'Atacante não encontrado.' });
  if (!getUnlockedVectors(atk.atkLevel).includes(vector)) return res.status(400).json({ error: 'Vetor não desbloqueado.' });
  if (getPlayerInvasion(atk.handle)) return res.status(400).json({ error: 'Você já está em uma operação ativa.' });

  const nowMs = Date.now();
  let target = null;
  if (targetType === 'pve') {
    target = PVE_TARGETS.find(x => x.id === targetId);
    if (!target) return res.status(404).json({ error: 'Nó PvE não encontrado.' });
  } else {
    target = st.players[String(targetId || '').toUpperCase()];
    if (!target || target.handle === atk.handle) return res.status(404).json({ error: 'Alvo PvP inválido.' });
    if (target.shieldUntil > nowMs) return res.status(400).json({ error: 'Alvo com escudo temporário ativo.' });
    if (getPlayerInvasion(target.handle)) return res.status(400).json({ error: 'Alvo já está em combate.' });
  }

  if (deepRecon) {
    if (atk.credits < 20) return res.status(400).json({ error: 'Créditos insuficientes para Recon Profundo.' });
    atk.credits -= 20;
  }

  // Atacar outro jogador quebra o próprio escudo e revela REP mútuo (exceto Stealth pro alvo)
  if (targetType === 'pvp') {
    atk.shieldUntil = 0;
    recordInteraction(atk, target, vector);
  }

  const inv = createInvasion({
    id: `inv_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
    attacker: atk,
    target,
    targetType,
    vector,
    deepRecon,
    nowMs
  });
  activeInvasions.set(inv.id, inv);
  saveState();

  const view = sanitizeInvasionFor(inv, atk.handle, nowMs);
  sendToHandle(atk.handle, { type: 'invasion_tick', data: view });
  if (targetType === 'pvp' && nowMs >= inv.stealthAlertAt) {
    sendToHandle(target.handle, { type: 'invasion_tick', data: sanitizeInvasionFor(inv, target.handle, nowMs) });
  }

  res.json({ invasion: view, etaPreview: computeBaseEta(atk, target, vector, deepRecon) });
});

function handleLiveAction(handle, type, action, payload = {}) {
  const inv = getPlayerInvasion(handle);
  if (!inv) return { ok: false, status: 404, error: 'Nenhuma operação ativa.' };

  const nowMs = Date.now();
  let res = { ok: false, error: 'Ação inválida.' };
  if (type === 'attacker_action' && inv.attackerHandle === handle) {
    res = applyAttackerAction(inv, action, payload, nowMs);
  } else if (type === 'firewall_action' && inv.targetId === handle) {
    res = applyFirewallAction(inv, action, payload, nowMs);
  }

  if (!res.ok) return { ok: false, status: 400, error: res.error };

  if (inv.status === 'finished') {
    const finishedView = sanitizeInvasionFor(inv, handle, nowMs);
    settleInvasion(inv);
    return { ok: true, finished: true, invasion: finishedView };
  }

  if (type === 'firewall_action' && action === 'delegate_cai') {
    sendToHandle(inv.targetId, { type: 'state', data: buildStateSnapshot(inv.targetId) });
    return { ok: true, finished: false, invasion: null };
  }

  const callerView = sanitizeInvasionFor(inv, handle, nowMs);
  sendToHandle(inv.attackerHandle, { type: 'invasion_tick', data: sanitizeInvasionFor(inv, inv.attackerHandle, nowMs) });
  if (inv.targetType === 'pvp' && nowMs >= inv.stealthAlertAt && !inv.delegatedToCai) {
    sendToHandle(inv.targetId, { type: 'invasion_tick', data: sanitizeInvasionFor(inv, inv.targetId, nowMs) });
  }
  return { ok: true, finished: false, invasion: callerView };
}

app.post('/api/action', (req, res) => {
  const handle = String(req.body?.handle || '').toUpperCase();
  const { type, action, payload } = req.body || {};
  const result = handleLiveAction(handle, type, action, payload || {});
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  res.json(result);
});

app.post('/api/investigate', (req, res) => {
  const { handle, logId } = req.body || {};
  const p = getState().players[String(handle || '').toUpperCase()];
  if (!p) return res.status(404).json({ error: 'Jogador não encontrado.' });

  const result = investigateFirewallLog(p, logId, Date.now());
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });

  saveState();
  res.json(buildStateSnapshot(p.handle));
});

app.post('/api/reset-playtest', (_req, res) => {
  activeInvasions.clear();
  resetState();
  broadcastStateAll();
  res.json({ ok: true });
});

// WebSocket
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const handle = (url.searchParams.get('handle') || '').toUpperCase();
  if (handle) {
    clients.set(ws, handle);
    if (getState().players[handle]) {
      const snap = buildStateSnapshot(handle);
      ws.send(JSON.stringify({ type: 'state', data: snap }));
      if (snap.invasion) {
        ws.send(JSON.stringify({ type: 'invasion_tick', data: snap.invasion }));
      }
    }
  }

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      const h = clients.get(ws);
      if (!h) return;
      const result = handleLiveAction(h, msg.type, msg.action, msg.payload || {});
      if (!result.ok) {
        ws.send(JSON.stringify({ type: 'error', message: result.error }));
      }
    } catch {
      // ignora payload inválido
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
  });
});

// Keep-alive WebSocket para proxies (Render/Cloudflare)
setInterval(() => {
  for (const ws of clients.keys()) {
    if (ws.readyState === 1) ws.ping();
  }
}, 25000);

const PORT = process.env.PORT || 3000;
await loadState();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n[SysNet] Servidor ativo! (storage: ${isSupabaseEnabled() ? 'supabase' : 'local'})`);
  console.log(`  Local: http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  LAN:   http://${net.address}:${PORT}`);
      }
    }
  }
  console.log('');
});

async function shutdown() {
  await flushSaves();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
