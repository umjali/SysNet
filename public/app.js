import { initBgCode, setBgMode } from './bg.js';

const appEl = document.getElementById('app');

const state = {
  handle: localStorage.getItem('sysnet_handle') || '',
  token: localStorage.getItem('sysnet_token') || '',
  soundEnabled: localStorage.getItem('sysnet_sound') !== 'off',
  layoutPref: localStorage.getItem('sysnet_layout') || 'auto', // 'auto' | 'desktop' | 'mobile'
  showSkillHelp: false,
  tab: 'rede', // 'rede' | 'upgrades' | 'logs' | 'ranking'
  snapshot: null,
  reconTarget: null, // { type, data }
  reconVector: 'EXPLOIT',
  deepRecon: false,
  invasion: null,
  lastResult: null,
  tutorialStep: null, // 0..3 quando aberto
  errorMsg: '',
  ws: null
};

initBgCode();

function detectDeviceMode() {
  const isTouchMobile = window.matchMedia?.('(pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return (window.innerWidth < 900 || isTouchMobile) ? 'mobile' : 'desktop';
}

function getEffectiveLayout() {
  if (state.layoutPref === 'auto') return detectDeviceMode();
  if (state.layoutPref === 'desktop') return window.innerWidth >= 760 ? 'desktop' : 'mobile';
  return 'mobile';
}

let lastLayout = getEffectiveLayout();
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const next = getEffectiveLayout();
    if (next !== lastLayout) {
      lastLayout = next;
      render();
    }
  }, 120);
});

const VECTOR_DESC = {
  BRUTE: '0.8× ETA (mais rápido), alto Trace · Forte contra IDS, fraco contra BLOQUEIO.',
  EXPLOIT: '1.0× ETA (equilibrado), Trace médio · Forte contra BLOQUEIO, fraco contra HONEYPOT.',
  STEALTH: '1.25× ETA (mais lento), atrasa alerta PvP e oculta origem nos logs · Forte contra HONEYPOT, fraco contra IDS.'
};

const MODULE_DESC = {
  BLOQUEIO: 'Barreira pesada. Counter de BRUTE (+3s ETA no manual), vulnerável a EXPLOIT.',
  HONEYPOT: 'Armadilha de desvio. Counter de EXPLOIT (+3s ETA no manual), vulnerável a STEALTH.',
  IDS: 'Sensor profundo. Counter de STEALTH (+3s ETA no manual), vulnerável a BRUTE.'
};

const POLICY_DESC = {
  EQUILIBRADO: 'Conserva RAM passivamente até você assumir manual.',
  TARPIT: 'Gasta 2 RAM automático para injetar +10s no ETA e segurar o invasor offline.',
  TRACE: 'Gasta 2 RAM automático para dobrar o Trace (2×) e tentar punir o invasor offline.'
};

const ATTACKER_SKILLS = [
  { name: 'G1 · MASCARAR', cost: '-1 RAM · 5s', desc: 'Reduz velocidade (0.6×) e freia o Trace (0.4×).' },
  { name: 'G2 · PADRÃO', cost: '-1 RAM · 5s', desc: 'Ritmo equilibrado (1.0× Penetração · 1.0× Trace).' },
  { name: 'G3 · ESCALONAR', cost: '-1 RAM · 5s', desc: 'Acelera penetração (1.6×), mas dispara Trace (1.8×).' },
  { name: 'PIVOTAR', cost: '-2 RAM · 6s', desc: 'Troca o vetor no meio do ataque (+4s ETA imediato).' },
  { name: 'BLEFE', cost: '-1 RAM · 8s', desc: 'Envia pista falsa para o sensor do Firewall por 8s.' },
  { name: 'ABORTAR', cost: '0 RAM · 3s', desc: 'Limpa logs por 3s para sair sem perder REP.' }
];

const FIREWALL_SKILLS = [
  { name: 'RECONFIGURAR MÓDULO', cost: '0 RAM · Lock 5s', desc: 'Troca BLOQUEIO/HONEYPOT/IDS; acertar counter dá +3s ETA.' },
  { name: 'TARPIT', cost: '-2 RAM · 9s', desc: 'Injeta +10s imediatos no ETA do invasor.' },
  { name: 'FOCO TRACE', cost: '-2 RAM · 8s', desc: 'Dobra a velocidade do Trace (2×) por 6s.' }
];

function renderSkillListHtml(list) {
  return list.map(s => `
    <div style="display:flex; flex-direction:column; gap:2px; padding-bottom:6px; border-bottom:1px solid var(--border);">
      <div class="mono" style="display:flex; justify-content:space-between; font-size:12px;">
        <strong>${s.name}</strong>
        <span class="text-muted">${s.cost}</span>
      </div>
      <div class="text-muted" style="font-size:12px;">${s.desc}</div>
    </div>
  `).join('');
}

let audioCtx = null;

function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
}

document.addEventListener('pointerdown', unlockAudio, { once: true });

function playTone(kind) {
  if (!state.soundEnabled || !audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const seq = kind === 'alert'
      ? [[880, 0, 0.11], [660, 0.13, 0.11], [880, 0.26, 0.14]]
      : kind === 'win'
      ? [[523, 0, 0.09], [784, 0.11, 0.14]]
      : kind === 'tick'
      ? [[640, 0, 0.06]]
      : [[300, 0, 0.12], [220, 0.14, 0.16]];

    for (const [freq, offset, dur] of seq) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.12, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    }
  } catch {}
}

async function requestNotifPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    await Notification.requestPermission();
    render();
  }
}

function showBrowserNotification(title, body, tag) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag, renotify: true });
  } catch {}
}

async function api(path, body = null) {
  const opts = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

let wsReconnectTimer = null;

function connectWs() {
  if (!state.handle) return;
  clearTimeout(wsReconnectTimer);
  if (state.ws) {
    const old = state.ws;
    old.onclose = null;
    old.onmessage = null;
    old.onerror = null;
    old.close();
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?handle=${encodeURIComponent(state.handle)}`);
  state.ws = ws;

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'state') {
      state.snapshot = msg.data;
      state.invasion = msg.data.invasion || null;
      render();
    } else if (msg.type === 'invasion_tick') {
      const prev = state.invasion;
      state.invasion = msg.data;
      state.lastResult = null;
      if (!prev && msg.data.role === 'firewall') {
        playTone('alert');
        if (navigator.vibrate) navigator.vibrate([160, 70, 160, 70, 220]);
        showBrowserNotification(
          'SysNet · ALERTA DE INVASÃO',
          `${msg.data.attackerHandle} está invadindo sua rede! ETA ${msg.data.etaRemaining}s`,
          msg.data.id
        );
      } else if (prev && msg.data.role === 'attacker' && !prev.manualActive && msg.data.manualActive) {
        playTone('alert');
        if (navigator.vibrate) navigator.vibrate([120, 50, 120]);
      }
      render();
    } else if (msg.type === 'invasion_end') {
      const won = (msg.data.role === 'attacker' && msg.data.outcome?.winner === 'attacker') ||
                  (msg.data.role === 'firewall' && msg.data.outcome?.winner === 'firewall');
      playTone(won ? 'win' : 'fail');
      state.invasion = null;
      state.lastResult = msg.data;
      render();
    } else if (msg.type === 'error') {
      state.errorMsg = msg.message;
      render();
      setTimeout(() => { state.errorMsg = ''; render(); }, 2500);
    }
  };

  ws.onclose = () => {
    if (state.ws !== ws) return;
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = setTimeout(() => {
      if (state.handle) connectWs();
    }, 1500);
  };
}

async function resyncState() {
  if (!state.handle) return;
  try {
    const data = await api(`/api/state?handle=${encodeURIComponent(state.handle)}`);
    state.snapshot = data;
    state.invasion = data.invasion || null;
    render();
  } catch {}
  if (!state.ws || state.ws.readyState !== 1) {
    connectWs();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resyncState();
});
window.addEventListener('online', resyncState);

async function sendWs(payload) {
  if (state.ws && state.ws.readyState === 1) {
    state.ws.send(JSON.stringify(payload));
    return;
  }
  try {
    const res = await api('/api/action', {
      handle: state.handle,
      type: payload.type,
      action: payload.action,
      payload: payload.payload || {}
    });
    if (res.finished) {
      state.invasion = null;
      state.lastResult = res.invasion;
    } else if (res.invasion) {
      state.invasion = res.invasion;
    }
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
    setTimeout(() => { state.errorMsg = ''; render(); }, 2500);
  }
}

async function doLogin(handleInput, pinInput = '', tokenInput = '') {
  try {
    state.errorMsg = '';
    const data = await api('/api/login', {
      handle: handleInput,
      pin: pinInput,
      token: tokenInput
    });
    state.handle = data.me.handle;
    state.token = data.token;
    localStorage.setItem('sysnet_handle', state.handle);
    localStorage.setItem('sysnet_token', state.token);
    state.snapshot = data;
    state.invasion = data.invasion;
    if (!data.invasion && localStorage.getItem('sysnet_tut_' + state.handle) !== 'done') {
      state.tutorialStep = 0;
    }
    connectWs();
    render();
  } catch (err) {
    if (tokenInput) {
      localStorage.removeItem('sysnet_handle');
      localStorage.removeItem('sysnet_token');
      state.handle = '';
      state.token = '';
    }
    state.errorMsg = err.message;
    render();
  }
}

function logout() {
  localStorage.removeItem('sysnet_handle');
  localStorage.removeItem('sysnet_token');
  state.handle = '';
  state.token = '';
  state.snapshot = null;
  state.invasion = null;
  if (state.ws) state.ws.close();
  render();
}

function calcPreviewEta() {
  const me = state.snapshot.me;
  const t = state.reconTarget.data;
  const raw = Math.max(14, Math.min(75, 28 + t.defLevel * 5 - me.atkLevel * 3));
  const factor = state.reconVector === 'BRUTE' ? 0.8 : state.reconVector === 'STEALTH' ? 1.25 : 1.0;
  return Math.round(raw * factor * (state.deepRecon ? 0.85 : 1.0));
}

async function startInvasion() {
  try {
    const t = state.reconTarget;
    const res = await api('/api/attack', {
      handle: state.handle,
      targetType: t.type,
      targetId: t.type === 'pve' ? t.data.id : t.data.handle,
      vector: state.reconVector,
      deepRecon: state.deepRecon
    });
    state.reconTarget = null;
    state.invasion = res.invasion;
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
  }
}

async function buyUpgrade(track) {
  try {
    state.snapshot = await api('/api/upgrade', { handle: state.handle, track });
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
  }
}

async function setDefaultModule(mod) {
  try {
    state.snapshot = await api('/api/defense-default', { handle: state.handle, module: mod });
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
  }
}

async function setAutoPolicy(policy) {
  try {
    state.snapshot = await api('/api/defense-policy', { handle: state.handle, policy });
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
  }
}

async function investigateLog(logId) {
  try {
    state.snapshot = await api('/api/investigate', { handle: state.handle, logId });
    render();
  } catch (err) {
    state.errorMsg = err.message;
    render();
  }
}

function renderLogin() {
  appEl.dataset.viewKey = '';
  appEl.innerHTML = `
    <div style="margin:auto 0; display:flex; flex-direction:column; gap:12px;">
      <div class="mono text-muted" style="font-size:12px;">SYSNET // PLAYTEST</div>
      <h1 style="margin:0; font-size:24px;">Conectar à Rede</h1>
      <p class="text-muted" style="margin:0; font-size:13px;">Primeiro acesso? Escolha um apelido e defina um PIN de 4 dígitos.</p>
      <input id="login-input" type="text" maxlength="14" placeholder="APELIDO (EX: KIRA_07)" class="card mono" style="color:var(--text); font-size:15px; outline:none;" />
      <input id="pin-input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="PIN (4 DÍGITOS)" class="card mono" style="color:var(--text); font-size:15px; outline:none;" />
      ${state.errorMsg ? `<div class="text-red mono" style="font-size:12px;">${state.errorMsg}</div>` : ''}
      <button id="login-btn" class="btn btn-primary">ENTRAR</button>
    </div>
  `;
  const submit = () => doLogin(
    document.getElementById('login-input').value,
    document.getElementById('pin-input').value
  );
  document.getElementById('login-btn').onclick = submit;
  document.getElementById('pin-input').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
}

function patchInvasionDom(inv) {
  const isAtk = inv.role === 'attacker';
  const etaEl = document.getElementById('inv-eta');
  if (etaEl) etaEl.textContent = `00:${String(inv.etaRemaining).padStart(2, '0')}`;
  const spdEl = document.getElementById('inv-speed');
  if (spdEl) spdEl.textContent = `TEMPO ATÉ PENETRAÇÃO (ETA) · ${inv.speedMult}×`;
  const metaEl = document.getElementById('inv-meta-line');
  if (metaEl) metaEl.textContent = isAtk ? `VETOR: ${inv.vector} · FLUXO: ${inv.flow}` : `MÓDULO: ${inv.activeModule}`;
  const fxEl = document.getElementById('inv-fx');
  if (fxEl) {
    if (inv.activeEffect?.target === 'eta') {
      fxEl.textContent = inv.activeEffect.text;
      fxEl.style.display = 'inline-block';
    } else {
      fxEl.style.display = 'none';
    }
  }
  const clueEl = document.getElementById('inv-clue');
  if (clueEl && !isAtk) clueEl.textContent = inv.clue || '';

  const penLabel = document.getElementById('inv-pen-label');
  if (penLabel) {
    penLabel.innerHTML = `PENETRAÇÃO ${isAtk && inv.bluffRemaining > 0 ? `<span class="text-amber">· BLEFE ${inv.bluffVector} (${inv.bluffRemaining}s)</span>` : ''}`;
  }
  const penPct = document.getElementById('inv-pen-pct');
  if (penPct) penPct.textContent = `${inv.progressPct}%`;
  const penBar = document.getElementById('inv-pen-bar');
  if (penBar) penBar.style.width = `${inv.progressPct}%`;

  const traceLabel = document.getElementById('inv-trace-label');
  if (traceLabel) {
    traceLabel.textContent = inv.focusTraceRemaining > 0 ? `TRACE · 2× FOCO (${inv.focusTraceRemaining}s)` : 'TRACE';
    traceLabel.style.fontWeight = inv.focusTraceRemaining > 0 ? '800' : '400';
  }
  const tracePct = document.getElementById('inv-trace-pct');
  if (tracePct) tracePct.textContent = `${inv.trace}%`;
  const traceBar = document.getElementById('inv-trace-bar');
  if (traceBar) traceBar.style.width = `${inv.trace}%`;
  const traceTrack = document.getElementById('inv-trace-track');
  if (traceTrack) traceTrack.classList.toggle('bar-glow-red', inv.focusTraceRemaining > 0);

  const logsEl = document.getElementById('inv-logs');
  if (logsEl) {
    logsEl.innerHTML = inv.logs.map(l => `<div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">&gt; ${l}</div>`).join('');
  }
  const ramEl = document.getElementById('inv-ram');
  if (ramEl) ramEl.textContent = `${inv.ram}/${inv.maxRam}`;

  if (isAtk) {
    const lockEl = document.getElementById('inv-gear-lock');
    if (lockEl) lockEl.textContent = inv.cd.flow > 0 ? `LOCK ${inv.cd.flow}s` : 'TROCA: -1 RAM';
    document.querySelectorAll('.act-gear').forEach(btn => {
      const active = inv.flow === btn.dataset.flow;
      btn.disabled = active || inv.cd.flow > 0 || inv.ram < 1;
      btn.classList.toggle('mode-attack', active && !inv.manualActive);
      btn.classList.toggle('mode-firewall', active && inv.manualActive);
      btn.classList.toggle('text-cyan', active && !inv.manualActive);
      btn.classList.toggle('text-red', active && inv.manualActive);
    });
    const piv = document.getElementById('act-pivot');
    if (piv) {
      piv.disabled = inv.cd.pivot > 0 || inv.ram < 2;
      piv.querySelector('span').textContent = inv.cd.pivot > 0 ? `${inv.cd.pivot}s` : '-2 RAM';
    }
    const blf = document.getElementById('act-bluff');
    if (blf) {
      blf.disabled = inv.cd.bluff > 0 || inv.ram < 1;
      blf.querySelector('span').textContent = inv.cd.bluff > 0 ? `${inv.cd.bluff}s` : '-1 RAM';
    }
    const abt = document.getElementById('act-abort');
    if (abt) {
      abt.disabled = inv.abortRemaining > 0;
      abt.innerHTML = inv.abortRemaining > 0 ? `LIMPANDO ${inv.abortRemaining}s` : 'ABORTAR<br><span class="text-muted" style="font-weight:400;">3s canal</span>';
    }
  } else {
    document.querySelectorAll('.act-mod').forEach(btn => {
      const active = inv.activeModule === btn.dataset.mod;
      btn.disabled = inv.cd.posture > 0;
      btn.classList.toggle('mode-firewall', active);
      btn.classList.toggle('text-red', active);
      btn.querySelector('span').textContent = inv.cd.posture > 0 ? `${inv.cd.posture}s` : 'LOCK 5s';
    });
    const trp = document.getElementById('act-tarpit');
    if (trp) {
      trp.disabled = inv.cd.tarpit > 0 || inv.ram < 2;
      trp.textContent = `TARPIT +10s · ${inv.cd.tarpit > 0 ? inv.cd.tarpit + 's' : '-2 RAM'}`;
    }
    const foc = document.getElementById('act-focus');
    if (foc) {
      foc.disabled = inv.cd.focus > 0 || inv.ram < 2;
      foc.textContent = `FOCO TRACE · ${inv.cd.focus > 0 ? inv.cd.focus + 's' : '-2 RAM'}`;
    }
  }
}

function renderInvasion() {
  const inv = state.invasion;
  const isAtk = inv.role === 'attacker';
  const isDanger = !isAtk || inv.manualActive;
  const accentClass = isDanger ? 'text-red' : 'text-cyan';
  const borderClass = isDanger ? 'mode-firewall' : 'mode-attack';

  if (!isAtk && !inv.manualActive) {
    appEl.dataset.viewKey = '';
    appEl.innerHTML = `
      <div class="card mode-firewall" style="margin:auto 0; text-align:center; display:flex; flex-direction:column; gap:14px; padding:20px;">
        <div class="mono text-red" style="font-size:12px; font-weight:700;">● ALERTA DE INVASÃO</div>
        <div style="font-size:18px; font-weight:700;">${inv.attackerHandle} está invadindo sua rede</div>
        <div class="mono text-muted" style="font-size:12px;">ETA: 00:${String(inv.etaRemaining).padStart(2, '0')} · ${inv.clue}</div>
        <button id="btn-manual" class="btn btn-red">ASSUMIR FIREWALL MANUAL</button>
        <button id="btn-auto" class="btn">DEIXAR NO AUTOMÁTICO (ATK × DEF)</button>
      </div>
    `;
    document.getElementById('btn-manual').onclick = () => sendWs({ type: 'firewall_action', action: 'assume_manual' });
    document.getElementById('btn-auto').onclick = () => sendWs({ type: 'firewall_action', action: 'auto_now' });
    return;
  }

  const viewKey = `inv:${inv.id}:${inv.role}:${inv.manualActive}:${state.showSkillHelp}:${!!state.errorMsg}`;
  if (appEl.dataset.viewKey === viewKey) {
    patchInvasionDom(inv);
    return;
  }
  appEl.dataset.viewKey = viewKey;

  appEl.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px;" class="mono">
      <span class="${accentClass}" style="font-weight:700;">
        ${isAtk ? (inv.manualActive ? '⚠ FIREWALL AO VIVO' : 'VETOR DE ATAQUE') : 'FIREWALL MANUAL'}
      </span>
      <div style="display:flex; align-items:center; gap:8px;">
        <span class="text-muted">${isAtk ? inv.targetName : inv.attackerHandle}</span>
        <button id="btn-skill-help" class="btn mono" style="padding:3px 8px; font-size:12px;">?</button>
      </div>
    </div>

    ${state.showSkillHelp ? `
      <div class="card" style="display:flex; flex-direction:column; gap:8px;">
        <div class="mono" style="display:flex; justify-content:space-between; font-size:12px;">
          <strong>GUIA DE HABILIDADES</strong>
          <button id="btn-close-help" class="mono text-muted" style="background:none; border:none; cursor:pointer;">FECHAR</button>
        </div>
        ${renderSkillListHtml(isAtk ? ATTACKER_SKILLS : FIREWALL_SKILLS)}
      </div>
    ` : ''}

    <div class="desktop-grid">
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div class="card ${borderClass}" style="text-align:center; padding:16px 12px;">
          <div id="inv-speed" class="mono text-muted" style="font-size:12px;">TEMPO ATÉ PENETRAÇÃO (ETA) · ${inv.speedMult}×</div>
          <div id="inv-eta" class="mono ${accentClass}" style="font-size:40px; font-weight:800; line-height:1.1; margin:4px 0;">
            00:${String(inv.etaRemaining).padStart(2, '0')}
          </div>
          <div id="inv-meta-line" class="mono text-muted" style="font-size:12px;">
            ${isAtk ? `VETOR: ${inv.vector} · FLUXO: ${inv.flow}` : `MÓDULO: ${inv.activeModule}`}
          </div>
          <div id="inv-fx" class="mono fx-badge ${accentClass}" style="display:${inv.activeEffect?.target === 'eta' ? 'inline-block' : 'none'};">${inv.activeEffect?.target === 'eta' ? inv.activeEffect.text : ''}</div>
          ${!isAtk ? `<div id="inv-clue" class="mono" style="font-size:12px; margin-top:6px;">${inv.clue}</div>` : ''}
        </div>

        <div style="display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; flex-direction:column; gap:4px;">
            <div style="display:flex; justify-content:space-between; font-size:12px;" class="mono">
              <span id="inv-pen-label" class="text-cyan">PENETRAÇÃO ${isAtk && inv.bluffRemaining > 0 ? `<span class="text-amber">· BLEFE ${inv.bluffVector} (${inv.bluffRemaining}s)</span>` : ''}</span>
              <span id="inv-pen-pct">${inv.progressPct}%</span>
            </div>
            <div class="bar-track"><div id="inv-pen-bar" class="bar-fill-cyan" style="width:${inv.progressPct}%"></div></div>
            <div class="mono text-muted" style="font-size:12px;">
              ${isAtk
                ? (inv.manualActive
                    ? 'Meta: zerar o timer antes do Trace → Vitória garantida'
                    : `Meta: zerar o timer → Rolagem ATK×DEF (${inv.autoChance}% chance)`)
                : 'Meta: levar Trace a 100% antes da Penetração completar'}
            </div>
          </div>

          <div style="display:flex; flex-direction:column; gap:4px;">
            <div style="display:flex; justify-content:space-between; font-size:12px;" class="mono">
              <span id="inv-trace-label" class="text-red" style="${inv.focusTraceRemaining > 0 ? 'font-weight:800;' : ''}">${inv.focusTraceRemaining > 0 ? `TRACE · 2× FOCO (${inv.focusTraceRemaining}s)` : 'TRACE'}</span>
              <span id="inv-trace-pct">${inv.trace}%</span>
            </div>
            <div id="inv-trace-track" class="bar-track ${inv.focusTraceRemaining > 0 ? 'bar-glow-red' : ''}"><div id="inv-trace-bar" class="bar-fill-red" style="width:${inv.trace}%"></div></div>
          </div>
        </div>

        <div id="inv-logs" class="card mono" style="font-size:12px; color:var(--muted); min-height:74px; display:flex; flex-direction:column; justify-content:flex-end; gap:3px;">
          ${inv.logs.map(l => `<div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">&gt; ${l}</div>`).join('')}
        </div>

        ${state.errorMsg ? `<div class="text-red mono" style="font-size:12px;">${state.errorMsg}</div>` : ''}

        <div style="margin-top:auto; display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; justify-content:space-between; font-size:12px;" class="mono text-muted">
            <span>RAM</span>
            <span id="inv-ram" class="${accentClass}" style="font-weight:700;">${inv.ram}/${inv.maxRam}</span>
          </div>
          ${isAtk ? `
            <div style="display:flex; justify-content:space-between; font-size:12px;" class="mono text-muted">
              <span>MARCHA (GEAR)</span>
              <span id="inv-gear-lock">${inv.cd.flow > 0 ? 'LOCK ' + inv.cd.flow + 's' : 'TROCA: -1 RAM'}</span>
            </div>
            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
              ${[
                { id: 'MASCARAR', title: 'G1 · MASCARAR', sub: '0.6× · -Trace' },
                { id: 'PADRÃO', title: 'G2 · PADRÃO', sub: '1.0× · Normal' },
                { id: 'ESCALONAR', title: 'G3 · ESCALONAR', sub: '1.6× · +Trace' }
              ].map(g => {
                const active = inv.flow === g.id;
                const disabled = active || inv.cd.flow > 0 || inv.ram < 1;
                return `
                  <button data-flow="${g.id}" class="btn mono act-gear ${active ? `${borderClass} ${accentClass}` : ''}" ${disabled ? 'disabled' : ''}>
                    ${g.title}<br><span class="text-muted" style="font-weight:400;">${g.sub}</span>
                  </button>
                `;
              }).join('')}
            </div>
            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
              <button id="act-pivot" class="btn mono" ${inv.cd.pivot > 0 || inv.ram < 2 ? 'disabled' : ''}>
                PIVOTAR<br><span class="text-muted" style="font-weight:400;">${inv.cd.pivot > 0 ? inv.cd.pivot + 's' : '-2 RAM'}</span>
              </button>
              <button id="act-bluff" class="btn mono" ${inv.cd.bluff > 0 || inv.ram < 1 ? 'disabled' : ''}>
                BLEFE<br><span class="text-muted" style="font-weight:400;">${inv.cd.bluff > 0 ? inv.cd.bluff + 's' : '-1 RAM'}</span>
              </button>
              <button id="act-abort" class="btn mono text-red" ${inv.abortRemaining > 0 ? 'disabled' : ''}>
                ${inv.abortRemaining > 0 ? `LIMPANDO ${inv.abortRemaining}s` : 'ABORTAR<br><span class="text-muted" style="font-weight:400;">3s canal</span>'}
              </button>
            </div>
          ` : `
            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
              ${['BLOQUEIO', 'HONEYPOT', 'IDS'].map(m => `
                <button data-mod="${m}" class="btn mono act-mod ${inv.activeModule === m ? 'mode-firewall text-red' : ''}" ${inv.cd.posture > 0 ? 'disabled' : ''}>
                  ${m}<br><span class="text-muted" style="font-weight:400;">${inv.cd.posture > 0 ? inv.cd.posture + 's' : 'LOCK 5s'}</span>
                </button>
              `).join('')}
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
              <button id="act-tarpit" class="btn mono" ${inv.cd.tarpit > 0 || inv.ram < 2 ? 'disabled' : ''}>
                TARPIT +10s · ${inv.cd.tarpit > 0 ? inv.cd.tarpit + 's' : '-2 RAM'}
              </button>
              <button id="act-focus" class="btn btn-red mono" ${inv.cd.focus > 0 || inv.ram < 2 ? 'disabled' : ''}>
                FOCO TRACE · ${inv.cd.focus > 0 ? inv.cd.focus + 's' : '-2 RAM'}
              </button>
            </div>
          `}
        </div>
      </div>

      <aside class="desktop-aside">
        <div class="card" style="display:flex; flex-direction:column; gap:8px;">
          <div class="mono text-muted" style="font-size:12px;">MANUAL DE HABILIDADES (${isAtk ? 'VETOR' : 'FIREWALL'})</div>
          ${renderSkillListHtml(isAtk ? ATTACKER_SKILLS : FIREWALL_SKILLS)}
        </div>
        <div class="card mono text-muted" style="font-size:12px;">
          <strong>MATCHUP:</strong> BRUTE &gt; IDS · EXPLOIT &gt; BLOQUEIO · STEALTH &gt; HONEYPOT
        </div>
      </aside>
    </div>
  `;

  document.getElementById('btn-skill-help').onclick = () => { state.showSkillHelp = !state.showSkillHelp; render(); };
  const closeHelp = document.getElementById('btn-close-help');
  if (closeHelp) closeHelp.onclick = () => { state.showSkillHelp = false; render(); };

  if (isAtk) {
    document.querySelectorAll('.act-gear').forEach(btn => {
      btn.onclick = () => sendWs({ type: 'attacker_action', action: 'flow', payload: { flow: btn.dataset.flow } });
    });
    document.getElementById('act-pivot').onclick = () => sendWs({ type: 'attacker_action', action: 'pivot' });
    document.getElementById('act-bluff').onclick = () => sendWs({ type: 'attacker_action', action: 'bluff' });
    document.getElementById('act-abort').onclick = () => sendWs({ type: 'attacker_action', action: 'abort' });
  } else if (state.tab === 'logs') {
    const logs = me.firewallLogs || [];
    const st = me.autoStats || { total: 0, blocked: 0, rate: 0 };
    bodyHtml = `
      <div class="card mono" style="display:flex; justify-content:space-between; align-items:center; font-size:12px;">
        <div>
          <div class="text-muted">AUTO-FIREWALL</div>
          <strong>${st.blocked}/${st.total} bloqueios (${st.rate}%)</strong>
        </div>
        <div style="text-align:right;">
          <div class="text-muted">MÓDULO PADRÃO</div>
          <strong>${me.defaultModule}</strong>
        </div>
      </div>
      <div class="mono text-muted" style="font-size:12px;">ATAQUES RECEBIDOS</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${logs.length === 0 ? `<div class="card mono text-muted" style="font-size:12px;">Nenhum ataque registrado ainda.</div>` : ''}
        ${logs.map(l => {
          const outColor = l.outcome === 'BLOQUEADO' ? 'text-green' : l.outcome === 'INVADIDO' ? 'text-red' : 'text-amber';
          const who = l.stealthHidden ? '<span class="text-amber">ORIGEM OCULTA</span>' : `<strong>${l.attackerHandle}</strong>`;
          const repStr = l.repDelta > 0 ? `+${l.repDelta} REP` : `${l.repDelta} REP`;
          const crStr = l.crDelta > 0 ? ` · +${l.crDelta} CR` : l.crDelta < 0 ? ` · ${l.crDelta} CR` : '';
          return `
            <div class="card" style="display:flex; flex-direction:column; gap:6px;">
              <div style="display:flex; justify-content:space-between; align-items:center; font-size:13px;" class="mono">
                <span>${who} <span class="text-muted">· ${l.vector}</span></span>
                <span class="${outColor}" style="font-weight:700;">${l.outcome}</span>
              </div>
              <div class="mono text-muted" style="font-size:12px; display:flex; justify-content:space-between;">
                <span>${l.mode}${l.mode === 'AUTO' && l.autoPolicy ? ` [${l.autoPolicy}]` : ''} · ${l.myModule}${l.rollChance !== null ? ` (${l.rollChance}%)` : ''}</span>
                <span>${repStr}${crStr}</span>
              </div>
              ${l.stealthHidden ? `
                <button data-inv="${l.id}" class="btn btn-primary mono inv-btn" ${!me.freeInvestigation && me.credits < 25 ? 'disabled' : ''}>
                  ${me.freeInvestigation ? 'INVESTIGAR (GRÁTIS · NÚCLEO Lv 3)' : 'INVESTIGAR ORIGEM (-25 CR)'}
                </button>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    document.querySelectorAll('.act-mod').forEach(btn => {
      btn.onclick = () => sendWs({ type: 'firewall_action', action: 'posture', payload: { module: btn.dataset.mod } });
    });
    document.getElementById('act-tarpit').onclick = () => sendWs({ type: 'firewall_action', action: 'tarpit' });
    document.getElementById('act-focus').onclick = () => sendWs({ type: 'firewall_action', action: 'focus_trace' });
  }
}

function renderResult() {
  appEl.dataset.viewKey = '';
  const r = state.lastResult;
  const s = r.mySummary || { didWin: 'aborted', repDelta: 0, crDelta: 0, headline: 'OPERAÇÃO ENCERRADA', detail: '' };
  const isWin = s.didWin === 'win';
  const isLoss = s.didWin === 'loss';
  const colorCls = isWin ? 'text-green' : isLoss ? 'text-red' : 'text-amber';
  const borderCls = isWin ? 'border-green' : isLoss ? 'mode-firewall' : 'border-amber';
  const badgeText = isWin ? 'VITÓRIA' : isLoss ? 'DERROTA' : 'ABORTADO';
  const repStr = s.repDelta > 0 ? `+${s.repDelta} REP` : `${s.repDelta} REP`;
  const crStr = s.crDelta > 0 ? ` · +${s.crDelta} CR` : s.crDelta < 0 ? ` · ${s.crDelta} CR` : '';

  appEl.innerHTML = `
    <div class="card ${borderCls}" style="margin:auto 0; text-align:center; padding:24px 14px; display:flex; flex-direction:column; gap:12px;">
      <div class="mono ${colorCls}" style="font-size:13px; font-weight:800; letter-spacing:1px;">● ${badgeText}</div>
      <div class="mono ${colorCls}" style="font-size:26px; font-weight:800;">${repStr}${crStr}</div>
      <div style="font-size:16px; font-weight:700;">${s.headline}</div>
      <div class="mono text-muted" style="font-size:12px;">${s.detail}</div>
      <button id="btn-back-hub" class="btn btn-primary" style="margin-top:8px;">VOLTAR AO HUB</button>
    </div>
  `;
  document.getElementById('btn-back-hub').onclick = () => { state.lastResult = null; render(); };
}

function renderHub() {
  appEl.dataset.viewKey = '';
  const { me, pvpTargets, pveTargets, ranking } = state.snapshot;

  let bodyHtml = '';
  if (state.reconTarget) {
    const t = state.reconTarget;
    const name = t.type === 'pve' ? t.data.name : t.data.handle;
    const eta = calcPreviewEta();
    bodyHtml = `
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <button id="btn-recon-back" class="btn mono" style="padding:6px 10px;">← VOLTAR</button>
        <span class="mono text-muted" style="font-size:12px;">RECON & PREPARO</span>
      </div>
      <div class="card" style="display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; justify-content:space-between; font-weight:700;">
          <span>${name}</span>
          <span class="mono text-muted" style="font-size:12px;">${t.type.toUpperCase()} · TIER ${t.data.tier}</span>
        </div>
        <button id="btn-deep-recon" class="btn mono ${state.deepRecon ? 'btn-primary' : ''}">
          ${state.deepRecon ? '✓ RECON PROFUNDO (-20 CR · -15% ETA)' : 'ATIVAR RECON PROFUNDO (-20 CR)'}
        </button>
      </div>
      <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
        ${me.unlockedVectors.map(v => `
          <button data-vec="${v}" class="btn mono vec-btn ${state.reconVector === v ? 'btn-primary' : ''}">${v}</button>
        `).join('')}
      </div>
      <div class="card text-muted" style="font-size:12px;">${VECTOR_DESC[state.reconVector] || ''}</div>
      <div class="card mono" style="display:flex; justify-content:space-between; align-items:center; margin-top:auto;">
        <span class="text-muted" style="font-size:12px;">ETA INICIAL</span>
        <strong style="font-size:18px;">00:${String(eta).padStart(2, '0')}</strong>
      </div>
      <button id="btn-start-atk" class="btn btn-primary">INICIAR VETOR DE ATAQUE</button>
    `;
  } else if (state.tab === 'rede') {
    bodyHtml = `
      <div class="mono text-muted" style="font-size:12px;">ALVOS PVP (MAIOR RECOMPENSA)</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${pvpTargets.length === 0 ? `<div class="card mono text-muted" style="font-size:12px;">Nenhum outro jogador conectado ainda.</div>` : ''}
        ${pvpTargets.map(p => `
          <button data-type="pvp" data-id="${p.handle}" class="card target-btn" style="text-align:left; display:flex; justify-content:space-between; align-items:center; cursor:pointer; color:var(--text);" ${p.shieldRemainingSec > 0 ? 'disabled' : ''}>
            <div>
              <div style="font-weight:700; font-size:14px;">${p.handle} ${p.isRevenge ? '<span class="mono text-red" style="font-size:12px;">[CONTRA-ATAQUE]</span>' : ''} ${p.isRich ? '<span class="mono text-amber" style="font-size:12px;">[ALVO VALIOSO]</span>' : ''}</div>
              <div class="mono text-muted" style="font-size:12px;">TIER ${p.tier} · DEF Lv ${p.defLevel}</div>
            </div>
            <div class="mono" style="font-size:12px; text-align:right;">
              ${p.shieldRemainingSec > 0 ? `<span class="text-muted">ESCUDO ${p.shieldRemainingSec}s</span>` : `<strong>${p.rep !== null ? `${p.rep} REP` : '??? REP'}</strong>`}
            </div>
          </button>
        `).join('')}
      </div>
      <div class="mono text-muted" style="font-size:12px; margin-top:6px;">NÓS PVE (FARM SEGURO · MENOR RECOMPENSA)</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${pveTargets.map(n => `
          <button data-type="pve" data-id="${n.id}" class="card target-btn" style="text-align:left; display:flex; justify-content:space-between; align-items:center; cursor:pointer; color:var(--text);">
            <div>
              <div style="font-weight:700; font-size:14px;">${n.name}</div>
              <div class="mono text-muted" style="font-size:12px;">TIER ${n.tier} · PvE</div>
            </div>
            <div class="mono text-muted" style="font-size:12px;">+${n.crReward} CR</div>
          </button>
        `).join('')}
      </div>
    `;
  } else if (state.tab === 'upgrades') {
    const tracks = [
      { key: 'atkLevel', name: 'VETOR DE ATAQUE', desc: 'Reduz ETA base e libera vetores' },
      { key: 'defLevel', name: 'FIREWALL', desc: 'Aumenta ETA inimigo e libera módulos' },
      { key: 'sysLevel', name: 'NÚCLEO', desc: 'Aumenta RAM, detecta Stealth e libera Investigação Grátis no Lv 3' }
    ];
    bodyHtml = `
      <div class="card mono" style="display:flex; justify-content:space-between; font-size:12px;">
        <div><div class="text-muted">BALANÇA</div><strong>${me.balance}</strong></div>
        <div style="text-align:right;"><div class="text-muted">TIER AUTOMÁTICO</div><strong>TIER ${me.tier} (${me.tierSum})</strong></div>
      </div>
      ${tracks.map(tr => {
        const lv = me[tr.key];
        const cost = 40 + lv * 35;
        return `
          <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div>
              <div style="font-weight:700; font-size:13px;">${tr.name} <span class="mono text-muted">Lv ${lv}</span></div>
              <div class="text-muted" style="font-size:12px;">${tr.desc}</div>
            </div>
            <button data-track="${tr.key}" class="btn btn-primary mono upg-btn" ${me.credits < cost ? 'disabled' : ''}>${cost} CR</button>
          </div>
        `;
      }).join('')}
      <div class="card" style="display:flex; flex-direction:column; gap:8px;">
        <div class="mono text-muted" style="font-size:12px;">MÓDULO PADRÃO DO FIREWALL</div>
        <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
          ${me.unlockedModules.map(m => `
            <button data-defmod="${m}" class="btn mono defmod-btn ${me.defaultModule === m ? 'btn-primary' : ''}">${m}</button>
          `).join('')}
        </div>
        <div class="text-muted" style="font-size:12px;">${MODULE_DESC[me.defaultModule] || ''}</div>
      </div>
      <div class="card" style="display:flex; flex-direction:column; gap:8px;">
        <div class="mono text-muted" style="font-size:12px;">ESTRATÉGIA AUTO-FIREWALL</div>
        <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
          ${[
            { id: 'EQUILIBRADO', label: 'EQUILIBRADO' },
            { id: 'TARPIT', label: 'TARPIT (+ETA)' },
            { id: 'TRACE', label: 'TRACE (2×)' }
          ].map(p => `
            <button data-policy="${p.id}" class="btn mono policy-btn ${(me.autoPolicy || 'EQUILIBRADO') === p.id ? 'btn-primary' : ''}">${p.label}</button>
          `).join('')}
        </div>
        <div class="text-muted" style="font-size:12px;">${POLICY_DESC[me.autoPolicy || 'EQUILIBRADO'] || ''}</div>
      </div>
    `;
  } else if (state.tab === 'logs') {
    const logs = me.firewallLogs || [];
    const st = me.autoStats || { total: 0, blocked: 0, rate: 0 };
    bodyHtml = `
      <div class="card mono" style="display:flex; justify-content:space-between; align-items:center; font-size:12px;">
        <div>
          <div class="text-muted">AUTO-FIREWALL</div>
          <strong>${st.blocked}/${st.total} bloqueios (${st.rate}%)</strong>
        </div>
        <div style="text-align:right;">
          <div class="text-muted">MÓDULO PADRÃO</div>
          <strong>${me.defaultModule}</strong>
        </div>
      </div>
      <div class="mono text-muted" style="font-size:12px;">ATAQUES RECEBIDOS</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${logs.length === 0 ? `<div class="card mono text-muted" style="font-size:12px;">Nenhum ataque registrado ainda.</div>` : ''}
        ${logs.map(l => {
          const outColor = l.outcome === 'BLOQUEADO' ? 'text-green' : l.outcome === 'INVADIDO' ? 'text-red' : 'text-amber';
          const who = l.stealthHidden ? '<span class="text-amber">ORIGEM OCULTA</span>' : `<strong>${l.attackerHandle}</strong>`;
          const repStr = l.repDelta > 0 ? `+${l.repDelta} REP` : `${l.repDelta} REP`;
          const crStr = l.crDelta > 0 ? ` · +${l.crDelta} CR` : l.crDelta < 0 ? ` · ${l.crDelta} CR` : '';
          return `
            <div class="card" style="display:flex; flex-direction:column; gap:6px;">
              <div style="display:flex; justify-content:space-between; align-items:center; font-size:13px;" class="mono">
                <span>${who} <span class="text-muted">· ${l.vector}</span></span>
                <span class="${outColor}" style="font-weight:700;">${l.outcome}</span>
              </div>
              <div class="mono text-muted" style="font-size:12px; display:flex; justify-content:space-between;">
                <span>${l.mode}${l.mode === 'AUTO' && l.autoPolicy ? ` [${l.autoPolicy}]` : ''} · ${l.myModule}${l.rollChance !== null ? ` (${l.rollChance}%)` : ''}</span>
                <span>${repStr}${crStr}</span>
              </div>
              ${l.stealthHidden ? `
                <button data-inv="${l.id}" class="btn btn-primary mono inv-btn" ${!me.freeInvestigation && me.credits < 25 ? 'disabled' : ''}>
                  ${me.freeInvestigation ? 'INVESTIGAR (GRÁTIS · NÚCLEO Lv 3)' : 'INVESTIGAR ORIGEM (-25 CR)'}
                </button>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="mono text-muted" style="font-size:12px;">RANKING (REP · REVELADO APÓS INTERAÇÃO)</div>
      <div style="display:flex; flex-direction:column; gap:6px;">
        ${ranking.map((r, i) => `
          <div class="card mono" style="display:flex; justify-content:space-between; font-size:13px;">
            <span>#${i + 1} ${r.handle} <span class="text-muted">T${r.tier}</span> ${r.isRich ? '<span class="text-amber">[RICO]</span>' : ''}</span>
            <strong>${r.rep !== null ? `${r.rep} REP` : '??? REP'}</strong>
          </div>
        `).join('')}
      </div>
      <div class="mono text-muted" style="font-size:12px; margin-top:6px;">HISTÓRICO RECENTE</div>
      <div class="card mono text-muted" style="font-size:12px; display:flex; flex-direction:column; gap:4px;">
        ${me.history.length === 0 ? 'Sem registros.' : me.history.map(h => `<div>• ${h}</div>`).join('')}
      </div>
      <div class="mono text-muted" style="font-size:12px; margin-top:6px;">ALERTAS & CONTA</div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
        <button id="btn-sound" class="btn mono">${state.soundEnabled ? 'SOM: ON' : 'SOM: OFF'}</button>
        <button id="btn-notif" class="btn mono">${!('Notification' in window) ? 'ALERTAS: N/A' : Notification.permission === 'granted' ? 'ALERTAS: ON' : Notification.permission === 'denied' ? 'ALERTAS: BLOQ' : 'ATIVAR ALERTAS'}</button>
      </div>
      <button id="btn-tutorial" class="btn mono">REVER TUTORIAL</button>
      <button id="btn-logout" class="btn mono text-muted" style="margin-top:auto;">TROCAR APELIDO</button>
    `;
  }

  appEl.innerHTML = `
    <header style="display:flex; justify-content:space-between; align-items:center; padding-bottom:8px; border-bottom:1px solid var(--border); font-size:12px;" class="mono">
      <strong>${me.handle}</strong>
      <span class="text-muted">TIER ${me.tier}</span>
      <div style="display:flex; align-items:center; gap:8px;">
        <strong>${me.rep} REP · ${me.credits} CR</strong>
        <button id="btn-layout" class="btn mono desktop-only" style="padding:3px 8px; font-size:11px;">${state.layoutPref === 'auto' ? `AUTO (${detectDeviceMode().toUpperCase()})` : state.layoutPref.toUpperCase()}</button>
      </div>
    </header>
    ${state.errorMsg ? `<div class="text-red mono" style="font-size:12px;">${state.errorMsg}</div>` : ''}
    <div class="desktop-grid">
      <main style="flex:1; display:flex; flex-direction:column; gap:10px; overflow-y:auto;">${bodyHtml}</main>
      <aside class="desktop-aside">
        <div class="card mono" style="display:flex; flex-direction:column; gap:6px; font-size:12px;">
          <div class="text-muted">RESUMO DA REDE</div>
          <div style="display:flex; justify-content:space-between;"><span>Balança</span><strong>${me.balance}</strong></div>
          <div style="display:flex; justify-content:space-between;"><span>Firewall Padrão</span><strong>${me.defaultModule} · ${me.autoPolicy || 'EQUILIBRADO'}</strong></div>
          <div style="display:flex; justify-content:space-between;"><span>Auto-Firewall</span><strong>${me.autoStats.blocked}/${me.autoStats.total} (${me.autoStats.rate}%)</strong></div>
        </div>
        <div class="card" style="display:flex; flex-direction:column; gap:8px;">
          <div class="mono text-muted" style="font-size:12px;">GUIA DE HABILIDADES</div>
          ${renderSkillListHtml([...ATTACKER_SKILLS.slice(3), ...FIREWALL_SKILLS])}
        </div>
      </aside>
    </div>
    ${!state.reconTarget ? `
      <nav style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px; padding-top:8px; border-top:1px solid var(--border);">
        <button data-tab="rede" class="btn mono nav-btn ${state.tab === 'rede' ? 'btn-primary' : ''}">REDE</button>
        <button data-tab="upgrades" class="btn mono nav-btn ${state.tab === 'upgrades' ? 'btn-primary' : ''}">UPGRADES</button>
        <button data-tab="logs" class="btn mono nav-btn ${state.tab === 'logs' ? 'btn-primary' : ''}">LOGS${me.uninvestigatedCount > 0 ? ` (${me.uninvestigatedCount})` : ''}</button>
        <button data-tab="ranking" class="btn mono nav-btn ${state.tab === 'ranking' ? 'btn-primary' : ''}">RANKING</button>
      </nav>
    ` : ''}
  `;

  document.querySelectorAll('.nav-btn').forEach(b => { b.onclick = () => { state.tab = b.dataset.tab; render(); }; });
  document.querySelectorAll('.target-btn').forEach(b => {
    b.onclick = () => {
      const type = b.dataset.type;
      const data = type === 'pve'
        ? pveTargets.find(x => x.id === b.dataset.id)
        : pvpTargets.find(x => x.handle === b.dataset.id);
      if (!data) return;
      state.reconTarget = { type, data };
      state.reconVector = me.unlockedVectors[0];
      state.deepRecon = false;
      render();
    };
  });
  document.querySelectorAll('.upg-btn').forEach(b => { b.onclick = () => buyUpgrade(b.dataset.track); });
  document.querySelectorAll('.inv-btn').forEach(b => { b.onclick = () => investigateLog(b.dataset.inv); });
  document.querySelectorAll('.defmod-btn').forEach(b => { b.onclick = () => setDefaultModule(b.dataset.defmod); });
  document.querySelectorAll('.policy-btn').forEach(b => { b.onclick = () => setAutoPolicy(b.dataset.policy); });
  const backBtn = document.getElementById('btn-recon-back');
  if (backBtn) backBtn.onclick = () => { state.reconTarget = null; render(); };
  const deepBtn = document.getElementById('btn-deep-recon');
  if (deepBtn) deepBtn.onclick = () => { state.deepRecon = !state.deepRecon; render(); };
  document.querySelectorAll('.vec-btn').forEach(b => { b.onclick = () => { state.reconVector = b.dataset.vec; render(); }; });
  const startBtn = document.getElementById('btn-start-atk');
  if (startBtn) startBtn.onclick = startInvasion;
  const soundBtn = document.getElementById('btn-sound');
  if (soundBtn) soundBtn.onclick = () => {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem('sysnet_sound', state.soundEnabled ? 'on' : 'off');
    if (state.soundEnabled) playTone('tick');
    render();
  };
  const notifBtn = document.getElementById('btn-notif');
  if (notifBtn) notifBtn.onclick = requestNotifPermission;
  const tutBtn = document.getElementById('btn-tutorial');
  if (tutBtn) tutBtn.onclick = () => { state.tutorialStep = 0; render(); };
  const layoutBtn = document.getElementById('btn-layout');
  if (layoutBtn) layoutBtn.onclick = () => {
    const order = ['auto', 'mobile', 'desktop'];
    state.layoutPref = order[(order.indexOf(state.layoutPref) + 1) % order.length];
    localStorage.setItem('sysnet_layout', state.layoutPref);
    lastLayout = getEffectiveLayout();
    render();
  };
  const logoutBtn = document.getElementById('btn-logout');
  if (logoutBtn) logoutBtn.onclick = logout;
}

const TUTORIAL_STEPS = [
  {
    title: '1. O Loop do SysNet',
    body: 'Você alterna entre dois papéis: <strong class="text-cyan">Vetor de Ataque</strong> (Ciano) e <strong class="text-red">Firewall</strong> (Vermelho).<br><br>• <strong>PvP:</strong> rouba 35% dos CR do alvo e dá muito REP. Quem junta muito CR vira <strong>[ALVO VALIOSO]</strong>.<br>• <strong>PvE:</strong> nós seguros para farmar CR sem risco de contra-ataque.'
  },
  {
    title: '2. Relógio ETA & Marchas',
    body: 'Não existe spam de clique — tudo gira em torno do <strong>ETA (tempo até penetração)</strong>.<br><br>• <strong>Matchup:</strong> <span class="mono">BRUTE &gt; IDS · EXPLOIT &gt; BLOQUEIO · STEALTH &gt; HONEYPOT</span>.<br>• Use <strong>Marchas (G1/G2/G3)</strong>, <strong>PIVOTAR</strong>, <strong>BLEFE</strong> (pista falsa) ou <strong>ABORTAR (3s)</strong> para escapar sem perder REP.'
  },
  {
    title: '3. Firewall: Auto vs. Manual',
    body: 'Quando te atacarem, a tela fica vermelha. Você pode deixar no <strong>Automático</strong> (seguindo sua estratégia <em>Equilibrado</em>, <em>Tarpit</em> ou <em>Trace</em>) ou <strong>Assumir Manual</strong>.<br><br>Ataques <strong>STEALTH</strong> deixam origem oculta na aba <strong>LOGS</strong> — investigue por 25 CR (ou grátis no Núcleo Lv 3).'
  },
  {
    title: '4. Tier Automático & 1ª Missão',
    body: 'Seu <strong>Tier</strong> sobe sozinho pela soma dos upgrades (Ataque + Firewall + Núcleo).<br><br>Se subir só Ataque, seu Firewall fica de papel para outros do mesmo Tier. Quer fazer seu primeiro ataque de treino agora?'
  }
];

function closeTutorial(launchFirstMission = false) {
  if (state.handle) localStorage.setItem('sysnet_tut_' + state.handle, 'done');
  state.tutorialStep = null;
  if (launchFirstMission && state.snapshot?.pveTargets?.length) {
    state.tab = 'rede';
    state.reconTarget = { type: 'pve', data: state.snapshot.pveTargets[0] };
    state.reconVector = state.snapshot.me.unlockedVectors[0];
    state.deepRecon = false;
  }
  render();
}

function renderTutorialOverlay() {
  if (state.tutorialStep === null || state.invasion) return;
  const step = TUTORIAL_STEPS[state.tutorialStep];
  const isLast = state.tutorialStep === TUTORIAL_STEPS.length - 1;
  const overlay = document.createElement('div');
  overlay.className = 'tutorial-overlay';
  overlay.innerHTML = `
    <div class="card" style="width:100%; max-width:390px; display:flex; flex-direction:column; gap:14px; padding:18px;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <div class="tutorial-dots">
          ${TUTORIAL_STEPS.map((_, i) => `<span class="tutorial-dot ${i === state.tutorialStep ? 'active' : ''}"></span>`).join('')}
        </div>
        <button id="tut-skip" class="mono text-muted" style="background:none; border:none; font-size:12px; cursor:pointer;">PULAR</button>
      </div>
      <div style="font-size:16px; font-weight:800;">${step.title}</div>
      <div style="font-size:13px; line-height:1.5; color:var(--muted);">${step.body}</div>
      <div style="display:flex; gap:8px; margin-top:4px;">
        ${state.tutorialStep > 0 ? `<button id="tut-prev" class="btn mono" style="flex:1;">VOLTAR</button>` : ''}
        ${isLast
          ? `<button id="tut-hub" class="btn mono" style="flex:1;">IR PRO HUB</button><button id="tut-mission" class="btn btn-primary mono" style="flex:1.4;">1ª MISSÃO (PvE)</button>`
          : `<button id="tut-next" class="btn btn-primary mono" style="flex:1;">PRÓXIMO</button>`}
      </div>
    </div>
  `;
  appEl.appendChild(overlay);
  overlay.querySelector('#tut-skip').onclick = () => closeTutorial(false);
  const prev = overlay.querySelector('#tut-prev');
  if (prev) prev.onclick = () => { state.tutorialStep--; render(); };
  const next = overlay.querySelector('#tut-next');
  if (next) next.onclick = () => { state.tutorialStep++; render(); };
  const hub = overlay.querySelector('#tut-hub');
  if (hub) hub.onclick = () => closeTutorial(false);
  const mission = overlay.querySelector('#tut-mission');
  if (mission) mission.onclick = () => closeTutorial(true);
}

function render() {
  const effective = getEffectiveLayout();
  lastLayout = effective;
  document.body.classList.toggle('is-desktop-layout', effective === 'desktop');
  if (state.invasion) {
    setBgMode(state.invasion.role === 'firewall' || state.invasion.manualActive ? 'firewall' : 'attack');
  } else {
    setBgMode('neutral');
  }

  if (!state.handle || !state.snapshot) return renderLogin();
  if (state.invasion) return renderInvasion();
  if (state.lastResult) return renderResult();
  renderHub();
  renderTutorialOverlay();
}

if (state.handle && state.token) {
  doLogin(state.handle, '', state.token);
} else {
  render();
}
