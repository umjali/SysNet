// Motor puro de regras do SysNet (compartilhado entre servidor e testes)

export const VECTORS = {
  BRUTE:   { strong: 'IDS',      weak: 'BLOQUEIO', factor: 0.80, traceBase: 3.2, clue: 'Pico agressivo na porta 22 → provável BRUTE' },
  EXPLOIT: { strong: 'BLOQUEIO', weak: 'HONEYPOT', factor: 1.00, traceBase: 2.3, clue: 'Payload anômalo SQL/0-day → provável EXPLOIT' },
  STEALTH: { strong: 'HONEYPOT', weak: 'IDS',      factor: 1.25, traceBase: 1.5, clue: 'Saltos de proxy ocultos → provável STEALTH' }
};

export const MODULES = ['BLOQUEIO', 'HONEYPOT', 'IDS'];
export const VALID_FLOWS = ['MASCARAR', 'PADRÃO', 'ESCALONAR'];
export const AUTO_POLICIES = ['EQUILIBRADO', 'TARPIT', 'TRACE'];

export const PVE_TARGETS = [
  { id: 'NO_LOCAL_01',   name: 'NO_LOCAL_01',   tier: 1, atkLevel: 1, defLevel: 1, sysLevel: 1, defaultModule: 'BLOQUEIO', repReward: 5,  crReward: 25 },
  { id: 'RELAY_CORP_04', name: 'RELAY_CORP_04', tier: 2, atkLevel: 3, defLevel: 4, sysLevel: 2, defaultModule: 'HONEYPOT', repReward: 8,  crReward: 40 },
  { id: 'DATACENTER_09', name: 'DATACENTER_09', tier: 3, atkLevel: 5, defLevel: 6, sysLevel: 4, defaultModule: 'IDS',      repReward: 12, crReward: 60 }
];

export function computeTier(player) {
  const sum = (player.atkLevel || 1) + (player.defLevel || 1) + (player.sysLevel || 1) + (player.caiLevel || 1);
  const tier = sum >= 17 ? 3 : sum >= 10 ? 2 : 1;
  const label = tier === 3 ? 'Sincronizado' : tier === 2 ? 'Tático' : 'Básico';
  return { tier, sum, label };
}

export function computeBalance(player) {
  const defAvg = Math.round(((player.defLevel || 1) + (player.caiLevel || 1)) / 2);
  const diff = (player.atkLevel || 1) - defAvg;
  if (diff >= 3) return 'FIREWALL FRACO';
  if (diff <= -3) return 'ATAQUE BAIXO';
  return 'EQUILIBRADO';
}

export function upgradeCost(currentLevel) {
  return 40 + currentLevel * 35;
}

export function getUnlockedVectors(atkLevel) {
  const list = ['BRUTE', 'EXPLOIT'];
  if (atkLevel >= 2) list.push('STEALTH');
  return list;
}

export function getUnlockedModules(defLevel) {
  const list = ['BLOQUEIO', 'HONEYPOT'];
  if (defLevel >= 2) list.push('IDS');
  return list;
}

export function computeBaseEta(attacker, defender, vector, deepRecon = false) {
  const raw = 28 + (defender.defLevel || 1) * 5 - (attacker.atkLevel || 1) * 3;
  const clamped = Math.max(14, Math.min(75, raw));
  const factor = VECTORS[vector]?.factor ?? 1.0;
  let eta = clamped * factor;
  if (deepRecon) eta *= 0.85;
  return Math.round(eta);
}

export function computeAutoChance(attacker, defender, vector, activeModule) {
  const m = VECTORS[vector];
  let atkEff = 50 + (attacker.atkLevel || 1) * 18;
  let defEff = 50 + (defender.defLevel || 1) * 18;

  if (m.strong === activeModule) atkEff *= 1.25;
  if (m.weak === activeModule) defEff *= 1.25;

  const chance = Math.max(0.15, Math.min(0.90, atkEff / (atkEff + defEff)));
  return Math.round(chance * 100);
}

export function computeSpeedMultiplier(inv) {
  const m = VECTORS[inv.vector];
  const counterMod = m.weak === inv.activeModule ? 0.65 : (m.strong === inv.activeModule ? 1.35 : 1.0);
  const flowSpeed = inv.flow === 'ESCALONAR' ? 1.6 : (inv.flow === 'MASCARAR' ? 0.6 : 1.0);
  return +(flowSpeed * counterMod).toFixed(1);
}

export function computeRealEtaSeconds(inv) {
  const speed = Math.max(0.2, computeSpeedMultiplier(inv));
  return Math.max(0, Math.ceil(inv.etaRemaining / speed));
}

export function resolveAutoRoll(attacker, defender, vector, activeModule, rng = Math.random) {
  const m = VECTORS[vector];
  let atkEff = 50 + (attacker.atkLevel || 1) * 18;
  let defEff = 50 + (defender.defLevel || 1) * 18;

  if (m.strong === activeModule) atkEff *= 1.25;
  if (m.weak === activeModule) defEff *= 1.25;

  const chance = Math.max(0.15, Math.min(0.90, atkEff / (atkEff + defEff)));
  const roll = rng();
  return {
    success: roll < chance,
    chance: Math.round(chance * 100),
    atkEff: Math.round(atkEff),
    defEff: Math.round(defEff),
    roll
  };
}

export function computePvpSettlement({ atk, def, winner, reason, isRevenge = false }) {
  if (winner === 'attacker') {
    const mult = isRevenge ? 1.25 : 1.0;
    const stolenCr = Math.min(def.credits, Math.round(def.credits * 0.35));
    const atkCrDelta = Math.round((30 + def.defLevel * 6 + stolenCr) * mult);
    const atkRepDelta = Math.round((32 + def.defLevel * 6 + Math.floor(def.rep * 0.08)) * mult);
    const defRepDelta = -Math.min(def.rep, Math.round(atkRepDelta * 0.75));
    const defCrDelta = -stolenCr;
    return { atkRepDelta, atkCrDelta, defRepDelta, defCrDelta, revengeUnlocked: false };
  }

  if (winner === 'firewall') {
    const isManual = reason === 'manual_trace';
    const seizedCr = Math.min(atk.credits, Math.round(atk.credits * (isManual ? 0.25 : 0.10)));
    const defCrDelta = (isManual ? 30 : 12) + seizedCr;
    const defRepDelta = isManual ? 34 : 15;
    const atkRepDelta = -Math.min(atk.rep, isManual ? 24 : 14);
    const atkCrDelta = -seizedCr;
    return { atkRepDelta, atkCrDelta, defRepDelta, defCrDelta, revengeUnlocked: true };
  }

  return { atkRepDelta: 0, atkCrDelta: 0, defRepDelta: 0, defCrDelta: 0, revengeUnlocked: false };
}

export function createInvasion({ id, attacker, target, targetType, vector, deepRecon, nowMs = Date.now() }) {
  const baseEta = computeBaseEta(attacker, target, vector, deepRecon);
  const atkMaxRam = 4 + (attacker.sysLevel || 1);
  const defMaxRam = 4 + (target.sysLevel || 1);
  const stealthDelayMs = vector === 'STEALTH'
    ? Math.max(2000, 6000 - (target.sysLevel || 1) * 500)
    : 0;

  return {
    id,
    targetType, // 'pvp' | 'pve'
    attackerHandle: attacker.handle,
    targetId: target.handle || target.id,
    targetName: target.handle || target.name,
    attackerSnapshot: { atkLevel: attacker.atkLevel, defLevel: attacker.defLevel, sysLevel: attacker.sysLevel },
    defenderSnapshot: { atkLevel: target.atkLevel, defLevel: target.defLevel, sysLevel: target.sysLevel, caiLevel: target.caiLevel || 1 },
    vector,
    deepRecon: !!deepRecon,
    flow: 'PADRÃO', // 'PADRÃO' | 'ESCALONAR' | 'MASCARAR'
    activeModule: target.defaultModule || 'BLOQUEIO',
    autoPolicy: target.autoPolicy || 'EQUILIBRADO',
    autoActionsUsed: 0,
    caiMaxActions: (target.caiLevel || 1) >= 4 ? 3 : (target.caiLevel || 1) >= 2 ? 2 : 1,
    delegatedToCai: false,
    manualActive: false,
    etaTotal: baseEta,
    etaRemaining: baseEta,
    trace: 0,
    atkRam: atkMaxRam,
    atkMaxRam,
    defRam: defMaxRam,
    defMaxRam,
    abortRemaining: 0,
    focusTraceUntil: 0,
    bluffUntil: 0,
    bluffVector: null,
    lastEffect: null,
    stealthAlertAt: nowMs + stealthDelayMs,
    cd: {
      pivotUntil: 0,
      flowUntil: 0,
      bluffUntil: 0,
      postureUntil: 0,
      tarpitUntil: 0,
      focusUntil: 0
    },
    logs: [
      `CONECTADO: ${target.handle || target.name} (${targetType.toUpperCase()})`,
      `VETOR: ${vector} · ETA ${baseEta}s`
    ],
    status: 'active', // 'active' | 'finished'
    outcome: null,
    lastTickAt: nowMs,
    createdAt: nowMs
  };
}

function getBluffTrapVector(realVector) {
  if (realVector === 'EXPLOIT') return 'BRUTE';
  if (realVector === 'BRUTE') return 'STEALTH';
  return 'EXPLOIT';
}

export function applyAttackerAction(inv, type, payload = {}, nowMs = Date.now()) {
  if (typeof payload === 'number') {
    nowMs = payload;
    payload = {};
  }
  if (inv.status !== 'active') return { ok: false, error: 'Invasão já encerrada.' };

  if (type === 'pivot') {
    if (nowMs < inv.cd.pivotUntil) return { ok: false, error: 'PIVOTAR em cooldown.' };
    if (inv.atkRam < 2) return { ok: false, error: 'RAM insuficiente.' };
    inv.atkRam -= 2;
    inv.cd.pivotUntil = nowMs + 6000;
    inv.etaRemaining += 4;
    if (inv.etaRemaining > inv.etaTotal) inv.etaTotal = inv.etaRemaining;
    const order = ['BRUTE', 'EXPLOIT', 'STEALTH'];
    inv.vector = order[(order.indexOf(inv.vector) + 1) % order.length];
    inv.lastEffect = { text: '+4s PIVOT', target: 'eta', at: nowMs };
    inv.logs.push(`PIVOT -> ${inv.vector} (+4s ETA)`);
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'flow') {
    const targetFlow = payload?.flow;
    if (!VALID_FLOWS.includes(targetFlow)) return { ok: false, error: 'Marcha inválida.' };
    if (inv.flow === targetFlow) return { ok: false, error: 'Esta marcha já está ativa.' };
    if (nowMs < inv.cd.flowUntil) return { ok: false, error: 'Câmbio em cooldown.' };
    if (inv.atkRam < 1) return { ok: false, error: 'RAM insuficiente.' };
    inv.atkRam -= 1;
    inv.cd.flowUntil = nowMs + 5000;
    inv.flow = targetFlow;
    const label = targetFlow === 'MASCARAR' ? 'G1 MASCARAR' : targetFlow === 'PADRÃO' ? 'G2 PADRÃO' : 'G3 ESCALONAR';
    inv.logs.push(`MARCHA -> ${label}`);
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'bluff') {
    if (nowMs < inv.cd.bluffUntil) return { ok: false, error: 'BLEFE em cooldown.' };
    if (inv.atkRam < 1) return { ok: false, error: 'RAM insuficiente.' };
    inv.atkRam -= 1;
    inv.cd.bluffUntil = nowMs + 8000;
    inv.bluffUntil = nowMs + 8000;
    inv.bluffVector = getBluffTrapVector(inv.vector);
    inv.lastEffect = { text: `BLEFE: ${inv.bluffVector}`, target: 'blefe', at: nowMs };
    inv.logs.push(`BLEFE -> pista falsa de ${inv.bluffVector} (8s)`);
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'abort') {
    if (inv.abortRemaining > 0) return { ok: false, error: 'Já está abortando.' };
    inv.abortRemaining = 3;
    inv.logs.push('ABORTANDO: limpando logs (3s)...');
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  return { ok: false, error: 'Ação desconhecida.' };
}

export function applyFirewallAction(inv, type, payload = {}, nowMs = Date.now()) {
  if (inv.status !== 'active') return { ok: false, error: 'Invasão já encerrada.' };

  if (type === 'assume_manual') {
    if (inv.targetType !== 'pvp') return { ok: false, error: 'Apenas PvP permite controle manual.' };
    inv.manualActive = true;
    inv.logs.push('⚠ FIREWALL ASSUMIU MANUALMENTE');
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'delegate_cai' || type === 'auto_now') {
    inv.delegatedToCai = true;
    inv.logs.push('DEFESA DELEGADA AO CAI AUTOMÁTICO');
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (!inv.manualActive) return { ok: false, error: 'Assuma o Firewall manual primeiro.' };

  if (type === 'posture') {
    const mod = payload.module;
    if (!MODULES.includes(mod)) return { ok: false, error: 'Módulo inválido.' };
    if (nowMs < inv.cd.postureUntil) return { ok: false, error: 'Módulo em lock (5s).' };
    inv.activeModule = mod;
    inv.cd.postureUntil = nowMs + 5000;
    if (VECTORS[inv.vector].weak === mod) {
      inv.etaRemaining += 3;
      if (inv.etaRemaining > inv.etaTotal) inv.etaTotal = inv.etaRemaining;
      inv.lastEffect = { text: '+3s COUNTER', target: 'eta', at: nowMs };
      inv.logs.push(`COUNTER ${mod}! +3s ETA`);
    } else {
      inv.logs.push(`MÓDULO -> ${mod}`);
    }
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'tarpit') {
    if (nowMs < inv.cd.tarpitUntil) return { ok: false, error: 'TARPIT em cooldown.' };
    if (inv.defRam < 2) return { ok: false, error: 'RAM insuficiente.' };
    inv.defRam -= 2;
    inv.cd.tarpitUntil = nowMs + 9000;
    inv.etaRemaining += 10;
    if (inv.etaRemaining > inv.etaTotal) inv.etaTotal = inv.etaRemaining;
    inv.lastEffect = { text: '+10s TARPIT', target: 'eta', at: nowMs };
    inv.logs.push('TARPIT: +10s no ETA');
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  if (type === 'focus_trace') {
    if (nowMs < inv.cd.focusUntil) return { ok: false, error: 'FOCO TRACE em cooldown.' };
    if (inv.defRam < 2) return { ok: false, error: 'RAM insuficiente.' };
    inv.defRam -= 2;
    inv.cd.focusUntil = nowMs + 8000;
    inv.focusTraceUntil = nowMs + 6000;
    inv.lastEffect = { text: '2× FOCO TRACE', target: 'trace', at: nowMs };
    inv.logs.push('FOCO TRACE: 2x por 6s');
    if (inv.logs.length > 6) inv.logs.shift();
    return { ok: true };
  }

  return { ok: false, error: 'Ação desconhecida.' };
}

export function stepInvasion(inv, dtSeconds, nowMs = Date.now(), rng = Math.random) {
  if (inv.status !== 'active') return inv;
  inv.lastTickAt = nowMs;

  if (inv.abortRemaining > 0) {
    inv.abortRemaining = Math.max(0, +(inv.abortRemaining - dtSeconds).toFixed(2));
    if (inv.abortRemaining <= 0) {
      inv.status = 'finished';
      inv.outcome = { winner: 'aborted', reason: 'aborted_clean' };
      inv.logs.push('ABORT_CLEAN: Logs apagados.');
      return inv;
    }
  } else {
    const m = VECTORS[inv.vector];
    const counterMod = m.weak === inv.activeModule ? 0.65 : (m.strong === inv.activeModule ? 1.35 : 1.0);
    const flowSpeed = inv.flow === 'ESCALONAR' ? 1.6 : (inv.flow === 'MASCARAR' ? 0.6 : 1.0);
    const flowTrace = inv.flow === 'ESCALONAR' ? 1.8 : (inv.flow === 'MASCARAR' ? 0.4 : 1.0);
    const focusMult = nowMs < inv.focusTraceUntil ? 2.0 : 1.0;
    const caiLevel = inv.defenderSnapshot?.caiLevel || 1;
    const caiTraceMult = 0.65 + caiLevel * 0.14;
    const counterTraceMult = m.weak === inv.activeModule ? 1.30 : (m.strong === inv.activeModule ? 0.75 : 1.0);
    const modeTraceMult = inv.manualActive ? 1.45 * counterTraceMult : caiTraceMult * counterTraceMult;

    inv.etaRemaining = Math.max(0, +(inv.etaRemaining - dtSeconds * flowSpeed * counterMod).toFixed(2));
    inv.trace = Math.min(100, +(inv.trace + dtSeconds * m.traceBase * flowTrace * focusMult * modeTraceMult).toFixed(2));

    // Estratégia automática do CAI (quando não assumiu manual)
    const maxActions = inv.caiMaxActions || 1;
    if (!inv.manualActive && inv.targetType === 'pvp') {
      const elapsedPct = (inv.etaTotal - inv.etaRemaining) / Math.max(1, inv.etaTotal);
      if (inv.autoPolicy === 'TARPIT' && elapsedPct >= 0.30 && inv.autoActionsUsed < maxActions && inv.defRam >= 2 && nowMs >= inv.cd.tarpitUntil) {
        inv.defRam -= 2;
        inv.etaRemaining += 10;
        if (inv.etaRemaining > inv.etaTotal) inv.etaTotal = inv.etaRemaining;
        inv.cd.tarpitUntil = nowMs + 9000;
        inv.autoActionsUsed++;
        inv.lastEffect = { text: '+10s CAI-TARPIT', target: 'eta', at: nowMs };
        inv.logs.push('CAI AUTOMÁTICO: TARPIT (+10s ETA)');
        if (inv.logs.length > 6) inv.logs.shift();
      } else if (inv.autoPolicy === 'TRACE' && elapsedPct >= 0.25 && inv.autoActionsUsed < maxActions && inv.defRam >= 2 && nowMs >= inv.cd.focusUntil) {
        inv.defRam -= 2;
        inv.focusTraceUntil = nowMs + 6000;
        inv.cd.focusUntil = nowMs + 8000;
        inv.autoActionsUsed++;
        inv.lastEffect = { text: '2× CAI-TRACE', target: 'trace', at: nowMs };
        inv.logs.push('CAI AUTOMÁTICO: FOCO TRACE (2×)');
        if (inv.logs.length > 6) inv.logs.shift();
      }
    }
  }

  if (inv.trace >= 100) {
    inv.status = 'finished';
    inv.outcome = {
      winner: 'firewall',
      reason: inv.manualActive ? 'manual_trace' : 'cai_trace'
    };
    inv.logs.push(inv.manualActive ? 'TRACE 100%: Rastreado pelo Firewall!' : 'TRACE 100%: Rastreado pelo CAI Automático!');
    return inv;
  }

  if (inv.etaRemaining <= 0) {
    inv.status = 'finished';
    inv.outcome = {
      winner: 'attacker',
      reason: inv.manualActive ? 'manual_breach' : 'cai_breach'
    };
    inv.logs.push('ACCESS_GRANTED: Penetração 100%!');
  }

  return inv;
}

export function investigateFirewallLog(player, logId, nowMs = Date.now()) {
  const logs = player.firewallLogs || [];
  const log = logs.find(l => l.id === logId);
  if (!log) return { ok: false, status: 404, error: 'Log não encontrado.' };
  if (!log.stealthHidden) return { ok: false, status: 400, error: 'Este log já foi identificado.' };

  const cost = (player.sysLevel || 1) >= 3 ? 0 : 25;
  if ((player.credits || 0) < cost) {
    return { ok: false, status: 400, error: 'Créditos insuficientes para investigar (25 CR).' };
  }

  player.credits -= cost;
  log.stealthHidden = false;
  log.investigated = true;

  if (!Array.isArray(player.knownPlayers)) player.knownPlayers = [];
  if (!player.knownPlayers.includes(log.attackerHandle)) {
    player.knownPlayers.push(log.attackerHandle);
  }
  if (!player.revengeTargets) player.revengeTargets = {};
  player.revengeTargets[log.attackerHandle] = nowMs + 300000;

  return { ok: true, cost, revealedHandle: log.attackerHandle };
}
