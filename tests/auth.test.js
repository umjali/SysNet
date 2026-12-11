import test from 'node:test';
import assert from 'node:assert/strict';
import { authenticatePlayer, resetState } from '../server/store.js';

test('Rejeita PIN inválido no registro', () => {
  resetState();
  const r1 = authenticatePlayer('KIRA_07', { pin: '12' });
  assert.equal(r1.ok, false);
  assert.equal(r1.status, 400);

  const r2 = authenticatePlayer('KIRA_07', { pin: 'abcd' });
  assert.equal(r2.ok, false);
  assert.equal(r2.status, 400);
});

test('Registra novo jogador com PIN hasheado e valida login por PIN e token', () => {
  resetState();
  const reg = authenticatePlayer('KIRA_07', { pin: '4321' });
  assert.equal(reg.ok, true);
  assert.equal(reg.created, true);
  assert.ok(reg.player.pinHash);
  assert.notEqual(reg.player.pinHash, '4321');
  assert.ok(reg.player.sessionToken);

  const wrongPin = authenticatePlayer('KIRA_07', { pin: '0000' });
  assert.equal(wrongPin.ok, false);
  assert.equal(wrongPin.status, 401);

  const okPin = authenticatePlayer('KIRA_07', { pin: '4321' });
  assert.equal(okPin.ok, true);
  assert.equal(okPin.created, false);

  const okToken = authenticatePlayer('KIRA_07', { token: reg.player.sessionToken });
  assert.equal(okToken.ok, true);

  resetState();
});
