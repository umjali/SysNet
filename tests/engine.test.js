import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTier,
  computeBalance,
  computeBaseEta,
  computeAutoChance,
  computeSpeedMultiplier,
  computeRealEtaSeconds,
  computePvpSettlement,
  createInvasion,
  applyAttackerAction,
  applyFirewallAction,
  stepInvasion
} from '../server/engine.js';

test('Tier automático é a soma dos upgrades e Balança detecta desbalanceamento', () => {
  assert.equal(computeTier({ atkLevel: 1, defLevel: 1, sysLevel: 1, caiLevel: 1 }).tier, 1);
  assert.equal(computeTier({ atkLevel: 4, defLevel: 2, sysLevel: 2, caiLevel: 2 }).tier, 2);
  assert.equal(computeTier({ atkLevel: 6, defLevel: 5, sysLevel: 3, caiLevel: 3 }).tier, 3);

  assert.equal(computeBalance({ atkLevel: 6, defLevel: 2, caiLevel: 2 }), 'FIREWALL FRACO');
  assert.equal(computeBalance({ atkLevel: 2, defLevel: 6, caiLevel: 6 }), 'ATAQUE BAIXO');
  assert.equal(computeBalance({ atkLevel: 4, defLevel: 4, caiLevel: 4 }), 'EQUILIBRADO');
});

test('ETA varia com preparo (defLevel, atkLevel e deepRecon)', () => {
  const atkWeak = { atkLevel: 1, defLevel: 1, sysLevel: 1 };
  const atkStrong = { atkLevel: 5, defLevel: 1, sysLevel: 1 };
  const defStrong = { atkLevel: 1, defLevel: 5, sysLevel: 1 };

  const eta1 = computeBaseEta(atkWeak, defStrong, 'EXPLOIT', false);
  const eta2 = computeBaseEta(atkStrong, defStrong, 'EXPLOIT', false);
  const etaRecon = computeBaseEta(atkWeak, defStrong, 'EXPLOIT', true);

  assert.ok(eta1 > eta2);
  assert.ok(etaRecon < eta1);
});

test('Cooldown anti-spam bloqueia cliques repetidos e ABORTAR conclui em 3s', () => {
  const inv = createInvasion({
    id: 't1',
    attacker: { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 },
    target: { handle: 'B', atkLevel: 2, defLevel: 2, sysLevel: 2, defaultModule: 'BLOQUEIO' },
    targetType: 'pvp',
    vector: 'EXPLOIT',
    deepRecon: false,
    nowMs: 1000
  });

  const firstPivot = applyAttackerAction(inv, 'pivot', 1000);
  assert.equal(firstPivot.ok, true);
  const spamPivot = applyAttackerAction(inv, 'pivot', 2000);
  assert.equal(spamPivot.ok, false);

  const abortRes = applyAttackerAction(inv, 'abort', 3000);
  assert.equal(abortRes.ok, true);
  stepInvasion(inv, 3, 6000);
  assert.equal(inv.status, 'finished');
  assert.equal(inv.outcome.winner, 'aborted');
});

test('Firewall Manual: TARPIT adiciona +10s no ETA e Trace 100% vence', () => {
  const inv = createInvasion({
    id: 't2',
    attacker: { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 },
    target: { handle: 'B', atkLevel: 2, defLevel: 2, sysLevel: 2, defaultModule: 'BLOQUEIO' },
    targetType: 'pvp',
    vector: 'BRUTE',
    deepRecon: false,
    nowMs: 1000
  });

  assert.equal(applyFirewallAction(inv, 'assume_manual', {}, 1500).ok, true);
  const beforeEta = inv.etaRemaining;
  assert.equal(applyFirewallAction(inv, 'tarpit', {}, 1600).ok, true);
  assert.equal(inv.etaRemaining, beforeEta + 10);

  inv.trace = 99;
  stepInvasion(inv, 1, 2600);
  assert.equal(inv.status, 'finished');
  assert.equal(inv.outcome.winner, 'firewall');
  assert.equal(inv.outcome.reason, 'manual_trace');
});

test('computeAutoChance e computeSpeedMultiplier refletem matchup e fluxo', () => {
  const atk = { atkLevel: 2, defLevel: 2, sysLevel: 2 };
  const def = { atkLevel: 2, defLevel: 2, sysLevel: 2 };
  const cStrong = computeAutoChance(atk, def, 'EXPLOIT', 'BLOQUEIO');
  const cWeak = computeAutoChance(atk, def, 'EXPLOIT', 'HONEYPOT');
  assert.ok(cStrong > cWeak);

  const inv = createInvasion({
    id: 't3',
    attacker: atk,
    target: { ...def, handle: 'B', defaultModule: 'BLOQUEIO' },
    targetType: 'pvp',
    vector: 'EXPLOIT',
    deepRecon: false
  });
  assert.equal(computeSpeedMultiplier(inv), 1.4);
});

test('computePvpSettlement rouba CR e REP na vitória e confisco no Firewall', () => {
  const atk = { rep: 120, credits: 200, defLevel: 2 };
  const defRich = { rep: 150, credits: 200, defLevel: 2 };

  const winAtk = computePvpSettlement({ atk, def: defRich, winner: 'attacker', reason: 'manual_breach' });
  assert.equal(winAtk.defCrDelta, -70); // 35% de 200
  assert.ok(winAtk.atkCrDelta > 70);
  assert.ok(winAtk.defRepDelta < 0);

  const winFw = computePvpSettlement({ atk, def: defRich, winner: 'firewall', reason: 'manual_trace' });
  assert.equal(winFw.atkCrDelta, -50); // 25% de 200
  assert.ok(winFw.defCrDelta > 50);
  assert.equal(winFw.revengeUnlocked, true);
});

test('Seletor direto de Marcha (G1/G2/G3) cobra RAM, aplica cooldown e rejeita marcha já ativa', () => {
  const inv = createInvasion({
    id: 't4',
    attacker: { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 },
    target: { handle: 'B', atkLevel: 2, defLevel: 2, sysLevel: 2, defaultModule: 'HONEYPOT' },
    targetType: 'pvp',
    vector: 'BRUTE',
    deepRecon: false,
    nowMs: 1000
  });

  // Já começa em PADRÃO (G2)
  assert.equal(applyAttackerAction(inv, 'flow', { flow: 'PADRÃO' }, 1000).ok, false);

  // Pula direto para G3 ESCALONAR
  const shift = applyAttackerAction(inv, 'flow', { flow: 'ESCALONAR' }, 1000);
  assert.equal(shift.ok, true);
  assert.equal(inv.flow, 'ESCALONAR');
  assert.equal(inv.atkRam, 5); // 6 - 1
  assert.equal(computeSpeedMultiplier(inv), 1.6);

  // Bloqueado pelo cooldown de 5s
  assert.equal(applyAttackerAction(inv, 'flow', { flow: 'MASCARAR' }, 3000).ok, false);
  // Libera após 5s
  assert.equal(applyAttackerAction(inv, 'flow', { flow: 'MASCARAR' }, 6500).ok, true);
  assert.equal(inv.flow, 'MASCARAR');
});

test('Estratégia Auto-Firewall (TARPIT e TRACE) e skill BLEFE funcionam corretamente', () => {
  const atk = { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 };
  const defTarpit = { handle: 'B', atkLevel: 2, defLevel: 2, sysLevel: 2, defaultModule: 'BLOQUEIO', autoPolicy: 'TARPIT' };
  const invT = createInvasion({ id: 't5', attacker: atk, target: defTarpit, targetType: 'pvp', vector: 'EXPLOIT', deepRecon: false, nowMs: 1000 });
  invT.etaRemaining = invT.etaTotal * 0.65; // > 30% decorrido
  stepInvasion(invT, 0.5, 2000);
  assert.equal(invT.autoActionsUsed, 1);
  assert.equal(invT.lastEffect.text, '+10s CAI-TARPIT');

  const defTrace = { ...defTarpit, autoPolicy: 'TRACE' };
  const invTr = createInvasion({ id: 't6', attacker: atk, target: defTrace, targetType: 'pvp', vector: 'EXPLOIT', deepRecon: false, nowMs: 1000 });
  invTr.etaRemaining = invTr.etaTotal * 0.70; // > 25% decorrido
  stepInvasion(invTr, 0.5, 2000);
  assert.equal(invTr.autoActionsUsed, 1);
  assert.equal(invTr.lastEffect.text, '2× CAI-TRACE');

  const bluff = applyAttackerAction(invTr, 'bluff', {}, 3000);
  assert.equal(bluff.ok, true);
  assert.equal(invTr.bluffVector, 'BRUTE'); // EXPLOIT blefa BRUTE
});

test('computeRealEtaSeconds reflete velocidade real em segundos de relógio', () => {
  const atk = { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 };
  const def = { handle: 'B', atkLevel: 2, defLevel: 2, sysLevel: 2, defaultModule: 'HONEYPOT' };
  const inv = createInvasion({ id: 't7', attacker: atk, target: def, targetType: 'pvp', vector: 'BRUTE', deepRecon: false, nowMs: 1000 });
  const baseSec = computeRealEtaSeconds(inv);
  applyAttackerAction(inv, 'flow', { flow: 'ESCALONAR' }, 1000);
  const fastSec = computeRealEtaSeconds(inv);
  assert.ok(fastSec < baseSec);
});

test('CAI Automático: 100% Penetração vence sempre e caiLevel alto acelera Trace', () => {
  const atk = { handle: 'A', atkLevel: 2, defLevel: 2, sysLevel: 2 };
  const defLow = { handle: 'B', atkLevel: 1, defLevel: 1, sysLevel: 1, caiLevel: 1, defaultModule: 'BLOQUEIO' };
  const defHigh = { handle: 'C', atkLevel: 1, defLevel: 1, sysLevel: 1, caiLevel: 5, defaultModule: 'BLOQUEIO' };

  const invLow = createInvasion({ id: 'c1', attacker: atk, target: defLow, targetType: 'pvp', vector: 'EXPLOIT', deepRecon: false, nowMs: 1000 });
  const invHigh = createInvasion({ id: 'c2', attacker: atk, target: defHigh, targetType: 'pvp', vector: 'EXPLOIT', deepRecon: false, nowMs: 1000 });

  stepInvasion(invLow, 1, 2000);
  stepInvasion(invHigh, 1, 2000);
  assert.ok(invHigh.trace > invLow.trace);
  assert.equal(invHigh.caiMaxActions, 3);

  // Delegar ao CAI não encerra em RNG
  assert.equal(applyFirewallAction(invLow, 'delegate_cai', {}, 2500).ok, true);
  assert.equal(invLow.delegatedToCai, true);
  assert.equal(invLow.status, 'active');

  // Zerar ETA contra CAI garante vitória do atacante
  invLow.etaRemaining = 0.2;
  stepInvasion(invLow, 1, 3500);
  assert.equal(invLow.status, 'finished');
  assert.equal(invLow.outcome.winner, 'attacker');
  assert.equal(invLow.outcome.reason, 'cai_breach');
});
