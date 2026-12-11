const LINES = {
  neutral: [
    'SYS.DAEMON // WATCHDOG_POLL [OK]',
    'ROUTE 10.42.0.9 -> HOP_3 (14ms)',
    'HASH_CHECK sha256:9f82c1... VERIFIED',
    'MEM_PAGE 0x004B ALLOC :: IDLE',
    'NET_SYNC :: TIER_BALANCE_CHK',
    'SOCKET_KEEPALIVE :: 25000ms PING',
    'PORT_22 LISTEN :: PASSIVE_FILTER',
    'LOG_ROTATE /var/sysnet/events.log'
  ],
  attack: [
    'EXEC_VECTOR // INJECTING_PAYLOAD',
    'PORT_443 BYPASS_TRY -> HANDSHAKE',
    'PROXY_BOUNCE -> TARGET_NODE',
    'GEAR_SHIFT :: RATE_MOD_ACTIVE',
    'EXPLOIT_CHAIN // BUFFER_PROBE',
    'DECRYPT_VAULT :: STREAM_OPEN',
    'BLUFF_SIGNAL :: SPOOF_TELEMETRY',
    'ETA_CONVERGE :: PENETRATION_UP'
  ],
  firewall: [
    '[!] INTRUSION_SIG DETECTED',
    'TRACE_LOCK :: TRIANGULATING_IP',
    'TARPIT_INJECT :: +10000ms DELAY',
    'PACKET_INSPECT :: PORT_22_SPIKE',
    'FIREWALL_OVERRIDE :: MANUAL_MODE',
    'COUNTER_MODULE :: RECONFIGURING',
    'REVERSE_TRACE :: 2.0x_MULTIPLIER',
    'HONEYPOT_TRAP :: ISOLATING_VECTOR'
  ]
};

let canvas = null;
let ctx = null;
let mode = 'neutral';
let rows = [];
let lastFrame = 0;
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function pickLine() {
  const pool = LINES[mode] || LINES.neutral;
  return pool[Math.floor(Math.random() * pool.length)];
}

function resize() {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const count = Math.max(10, Math.floor(h / 26));
  rows = Array.from({ length: count }, (_, i) => ({
    x: Math.floor(Math.random() * Math.max(40, w - 240)),
    y: i * 26 + 20,
    text: pickLine(),
    speed: 0.4 + Math.random() * 0.6
  }));
}

function drawFrame(ts) {
  if (!ctx || !canvas) return;
  if (!reducedMotion && ts - lastFrame < 80) {
    requestAnimationFrame(drawFrame);
    return;
  }
  lastFrame = ts;

  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);
  ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  if (mode === 'attack') {
    ctx.fillStyle = 'rgba(0, 229, 255, 0.13)';
  } else if (mode === 'firewall') {
    ctx.fillStyle = 'rgba(255, 59, 48, 0.14)';
  } else {
    ctx.fillStyle = 'rgba(242, 245, 248, 0.08)';
  }

  const speedMult = mode === 'neutral' ? 0.6 : 1.5;
  for (const r of rows) {
    ctx.fillText(r.text, r.x, r.y);
    if (!reducedMotion) {
      r.y -= r.speed * speedMult * 2.2;
      if (r.y < -16) {
        r.y = h + 16;
        r.x = Math.floor(Math.random() * Math.max(40, w - 240));
        r.text = pickLine();
      }
    }
  }

  if (!reducedMotion) {
    requestAnimationFrame(drawFrame);
  }
}

export function initBgCode() {
  canvas = document.getElementById('bg-code');
  if (!canvas) return;
  ctx = canvas.getContext('2d');
  resize();
  window.addEventListener('resize', resize);
  requestAnimationFrame(drawFrame);
}

export function setBgMode(nextMode) {
  if (mode === nextMode) return;
  mode = nextMode;
  for (const r of rows) {
    r.text = pickLine();
  }
  if (reducedMotion) drawFrame(0);
}
