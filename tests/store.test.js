import test from 'node:test';
import assert from 'node:assert/strict';
import { loadState, saveState, flushSaves, authenticatePlayer, isSupabaseEnabled } from '../server/store.js';

test('Modo Supabase suporta sb_secret_ (sem Bearer) e service_role legado (com Bearer)', async () => {
  const origFetch = globalThis.fetch;
  const origUrl = process.env.SUPABASE_URL;
  const origSecret = process.env.SUPABASE_SECRET_KEY;
  const origLegacy = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (opts.method === 'POST') {
      return { ok: true, status: 201, text: async () => '' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ([
        { handle: 'FRUVS', data: { handle: 'FRUVS', rep: 140, credits: 95, atkLevel: 2, defLevel: 2, sysLevel: 1 } }
      ])
    };
  };

  try {
    // 1. Chave moderna sb_secret_
    process.env.SUPABASE_URL = 'https://exemplo.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_test123';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.equal(isSupabaseEnabled(), true);

    const st = await loadState();
    assert.equal(st.players.FRUVS.rep, 140);
    assert.equal(st.players.FRUVS.autoPolicy, 'EQUILIBRADO');

    const getCall = calls[0];
    assert.equal(getCall.opts.headers.apikey, 'sb_secret_test123');
    assert.equal(getCall.opts.headers.Authorization, undefined);

    const reg = authenticatePlayer('KIRA', { pin: '1234' });
    assert.equal(reg.ok, true);
    saveState();
    await flushSaves();

    const postCall = calls.find(c => c.opts.method === 'POST');
    assert.ok(postCall);
    assert.equal(postCall.opts.headers.apikey, 'sb_secret_test123');
    assert.equal(postCall.opts.headers.Authorization, undefined);

    // 2. Chave legada JWT
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'aaa.bbb.ccc';
    await loadState();
    const legacyCall = calls[calls.length - 1];
    assert.equal(legacyCall.opts.headers.apikey, 'aaa.bbb.ccc');
    assert.equal(legacyCall.opts.headers.Authorization, 'Bearer aaa.bbb.ccc');
  } finally {
    globalThis.fetch = origFetch;
    if (origUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = origUrl;
    if (origSecret === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = origSecret;
    if (origLegacy === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = origLegacy;
  }
});
