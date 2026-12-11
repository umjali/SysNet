import test from 'node:test';
import assert from 'node:assert/strict';
import { investigateFirewallLog } from '../server/engine.js';

test('Investigação de log Stealth cobra 25 CR abaixo de Núcleo Lv 3 e é grátis no Lv 3+', () => {
  const playerLow = {
    handle: 'DEF1',
    credits: 20,
    sysLevel: 2,
    knownPlayers: [],
    revengeTargets: {},
    firewallLogs: [{ id: 'l1', attackerHandle: 'GHOST', stealthHidden: true, investigated: false }]
  };

  // Sem CR suficiente
  const fail = investigateFirewallLog(playerLow, 'l1', 1000);
  assert.equal(fail.ok, false);
  assert.equal(fail.status, 400);

  // Com 30 CR -> cobra 25 CR e revela
  playerLow.credits = 30;
  const okPaid = investigateFirewallLog(playerLow, 'l1', 1000);
  assert.equal(okPaid.ok, true);
  assert.equal(okPaid.cost, 25);
  assert.equal(playerLow.credits, 5);
  assert.equal(playerLow.firewallLogs[0].stealthHidden, false);
  assert.ok(playerLow.knownPlayers.includes('GHOST'));
  assert.ok(playerLow.revengeTargets.GHOST > 1000);

  // Núcleo Lv 3 -> grátis mesmo com 0 CR
  const playerHigh = {
    handle: 'DEF2',
    credits: 0,
    sysLevel: 3,
    knownPlayers: [],
    revengeTargets: {},
    firewallLogs: [{ id: 'l2', attackerHandle: 'SHADOW', stealthHidden: true, investigated: false }]
  };
  const okFree = investigateFirewallLog(playerHigh, 'l2', 2000);
  assert.equal(okFree.ok, true);
  assert.equal(okFree.cost, 0);
  assert.equal(playerHigh.firewallLogs[0].stealthHidden, false);
});
