/* Ghost River — original PewPlay game. Row the lantern boat up nine haunted
   reaches, dodging four kinds of ghosts. All art and sound from code. */
(function () {
  'use strict';
  var W = 720, H = 900;
  var RIVER = { left: 96, right: 624 };           // water between the banks
  var BOAT_Y = { min: 600, max: 838 };
  var REACHES = [
    { name: 'Misty Bend',       quota: 14, speed: 118, gap: 1.55, hue: 205 },
    { name: 'Reedwater',        quota: 18, speed: 132, gap: 1.38, hue: 190 },
    { name: 'Hollow Ford',      quota: 22, speed: 146, gap: 1.24, hue: 225 },
    { name: 'Lantern Shoals',   quota: 26, speed: 160, gap: 1.12, hue: 250 },
    { name: 'Silt Gardens',     quota: 30, speed: 174, gap: 1.02, hue: 275 },
    { name: 'Bellwater Deep',   quota: 34, speed: 188, gap: 0.94, hue: 300 },
    { name: 'The Pale Stairs',  quota: 38, speed: 202, gap: 0.87, hue: 325 },
    { name: 'Mothlight Narrows',quota: 42, speed: 216, gap: 0.81, hue: 345 },
    { name: 'Dawnmouth',        quota: 48, speed: 232, gap: 0.75, hue: 212 }
  ];
  var MODES = {
    gentle:  { hearts: 5, speed: 0.82, gap: 1.25, mult: 1,   retry: true },
    classic: { hearts: 3, speed: 1,    gap: 1,    mult: 1,   retry: false },
    swift:   { hearts: 3, speed: 1.18, gap: 0.88, mult: 1.5, retry: false }
  };
  var TYPES = ['drifter', 'weaver', 'seeker', 'flicker'];

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('game'), ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('ghost-river:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('ghost-river:' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  var mode = store.get('mode', 'classic'); if (!MODES[mode]) mode = 'classic';
  var muted = !!store.get('muted', false);
  var best = store.get('best', {}) || {};
  var furthest = store.get('furthest', 1) || 1;

  var state = 'menu';            // menu | playing | paused | panel
  var score = 0, hearts = 3, reach = 1, loop = 0, embers = 0, dodged = 0, nearMisses = 0;
  var boat = { x: W / 2, y: 790, vx: 0, vy: 0, face: 1, invuln: 0, dashT: 0, dashCd: 0 };
  var ghosts = [], pickups = [], floats = [], ripples = [];
  var toSpawn = 0, spawnT = 0, emberT = 4, time = 0, shake = 0, bannerT = 0;
  var keys = {}, pointer = null, panelAction = null;
  var seed = 1234567;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function M() { return MODES[mode]; }
  function R() { return REACHES[reach - 1]; }
  function dark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (muted || !audio()) return;
    var t = AC.currentTime + (delay || 0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function sfx(name) {
    if (name === 'ember') { tone(1175, 0.16, 'sine', 0.09); tone(1568, 0.2, 'sine', 0.07, null, 0.07); }
    else if (name === 'heart') { [659, 880, 1175].forEach(function (f, i) { tone(f, 0.22, 'triangle', 0.09, null, i * 0.09); }); }
    else if (name === 'hit') { tone(220, 0.35, 'sawtooth', 0.1, 70); tone(110, 0.4, 'triangle', 0.12, 55); }
    else if (name === 'dash') tone(500, 0.22, 'sine', 0.06, 980);
    else if (name === 'near') tone(1568, 0.09, 'sine', 0.05);
    else if (name === 'flicker') tone(880, 0.18, 'sine', 0.05, 1760);
    else if (name === 'bell') { tone(784, 0.7, 'sine', 0.1); tone(1175, 0.6, 'sine', 0.05, null, 0.02); }
    else if (name === 'win') { [523, 659, 784, 1047, 1319].forEach(function (f, i) { tone(f, 0.32, 'triangle', 0.1, null, i * 0.13); }); }
    else if (name === 'lose') { [392, 330, 262, 196].forEach(function (f, i) { tone(f, 0.34, 'triangle', 0.09, null, i * 0.16); }); }
  }

  /* ---------- flow ---------- */
  function announce(msg) { $('live').textContent = msg; }
  function banner(msg) {
    var b = $('banner'); b.textContent = msg; b.classList.add('show'); bannerT = 1.6;
  }
  function updateHud() {
    $('stat-score').textContent = Math.round(score);
    var h = ''; for (var i = 0; i < Math.max(0, hearts); i++) h += '♥';
    $('stat-hearts').textContent = h || '—';
    $('stat-reach').textContent = reach + '/9';
    $('stat-left').textContent = toSpawn + ghosts.length;
  }
  function startRun(fromReach) {
    score = 0; hearts = M().hearts; embers = 0; dodged = 0; nearMisses = 0; loop = 0;
    reach = clamp(fromReach || 1, 1, 9);
    $('start').classList.add('hidden'); $('play').classList.remove('hidden');
    hidePanel(); state = 'playing';
    beginReach(true);
    announce('Reach ' + reach + ', ' + R().name + '. Dodge the ghosts!');
  }
  function beginReach(fresh) {
    ghosts = []; pickups = []; floats = [];
    toSpawn = R().quota; spawnT = 0.7; emberT = 3.5;
    boat.x = W / 2; boat.y = 790; boat.vx = 0; boat.vy = 0; boat.invuln = 1; boat.dashCd = 0;
    if (reach > furthest) { furthest = reach; store.set('furthest', furthest); }
    banner('Reach ' + reach + ' — ' + R().name);
    if (!fresh) sfx('bell');
    updateHud();
  }
  function saveBest() {
    if (!best[mode] || score > best[mode]) { best[mode] = Math.round(score); store.set('best', best); }
  }
  function reachCleared() {
    var bonus = Math.round((100 + hearts * 25) * M().mult);
    score += bonus;
    if (reach >= 9) {
      saveBest(); sfx('win'); state = 'panel';
      showPanel('Dawnmouth reached', 'You made it home! 🎉',
        'The lantern boat slides into Dawnmouth as the sky turns gold. Score <strong>' + Math.round(score) +
        '</strong> · ' + dodged + ' ghosts dodged · ' + nearMisses + ' near misses · ' + hearts + ' hearts left.' +
        '<br>Keep rowing into a faster loop, or head back to the menu.',
        'Row the loop (faster)', function () {
          loop++; reach = 1; hearts = Math.min(M().hearts + 2, hearts + 2);
          state = 'playing'; hidePanel(); beginReach(false);
          announce('Loop ' + (loop + 1) + '. The river runs faster.');
        });
      announce('You reached Dawnmouth. Score ' + Math.round(score) + '.');
      return;
    }
    reach++;
    if (reach % 3 === 1) hearts = Math.min(M().hearts + 2, hearts + 1);
    announce('Reach cleared, bonus ' + bonus + '. Reach ' + reach + ', ' + R().name + '.');
    beginReach(false);
  }
  function gameOver() {
    saveBest(); sfx('lose'); state = 'panel';
    if (M().retry) {
      showPanel('The lantern gutters…', 'Swamped on reach ' + reach,
        'The ghosts of <strong>' + R().name + '</strong> got the better of the boat. Score <strong>' +
        Math.round(score) + '</strong> · ' + dodged + ' dodged · ' + nearMisses + ' near misses.' +
        '<br>Gentle mode: refill the hearts and retry this reach.',
        'Retry reach ' + reach, function () {
          hearts = M().hearts; state = 'playing'; hidePanel(); beginReach(false);
        });
    } else {
      showPanel('The lantern goes out', 'Lost on reach ' + reach,
        'The river keeps its secret this time: <strong>' + R().name + '</strong> was too haunted. Score <strong>' +
        Math.round(score) + '</strong> · ' + dodged + ' ghosts dodged · ' + nearMisses + ' near misses.' +
        (furthest > 1 ? '<br>Your furthest reach (' + furthest + ') is saved — Continue from the menu.' : ''),
        'Row again', function () { startRun(1); });
    }
    announce('Game over on reach ' + reach + '. Score ' + Math.round(score) + '.');
  }
  function showPanel(eyebrow, name, html, primary, action) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = name;
    $('ov-text').innerHTML = html;
    $('ov-primary').textContent = primary;
    panelAction = action;
    $('overlay').classList.remove('hidden');
    $('ov-primary').focus();
  }
  function hidePanel() { $('overlay').classList.add('hidden'); }
  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    showPanel('Paused', 'Resting the oars',
      'Reach ' + reach + ' — ' + R().name + ' · Score ' + Math.round(score) + ' · ' + hearts + ' hearts.',
      'Keep rowing', function () { state = 'playing'; hidePanel(); });
  }
  function toMenu() {
    state = 'menu'; hidePanel();
    $('play').classList.add('hidden'); $('start').classList.remove('hidden');
    renderRecord();
  }
  function renderRecord() {
    var parts = [];
    ['gentle', 'classic', 'swift'].forEach(function (m) {
      if (best[m]) parts.push(m[0].toUpperCase() + m.slice(1) + ' best ' + best[m]);
    });
    if (furthest > 1) parts.push('furthest reach ' + furthest + '/9');
    $('record').textContent = parts.length ? parts.join(' · ') : 'No voyages yet — the river is waiting.';
    var c = $('btn-continue');
    if (furthest > 1) { c.classList.remove('hidden'); c.textContent = 'Continue at reach ' + furthest; }
    else c.classList.add('hidden');
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === mode ? 'true' : 'false');
    });
  }

  /* ---------- spawning ---------- */
  function pickType() {
    var pool = [['drifter', 10]];
    if (reach >= 2) pool.push(['weaver', 6]);
    if (reach >= 3) pool.push(['seeker', 4 + reach * 0.4]);
    if (reach >= 4) pool.push(['flicker', 3 + reach * 0.4]);
    var tot = 0; pool.forEach(function (p) { tot += p[1]; });
    var r = rnd() * tot;
    for (var i = 0; i < pool.length; i++) { r -= pool[i][1]; if (r <= 0) return pool[i][0]; }
    return 'drifter';
  }
  function spawnGhost(type, x, y) {
    var sp = R().speed * M().speed * (1 + loop * 0.15) * (0.9 + rnd() * 0.25);
    ghosts.push({
      type: type || pickType(),
      x: x !== undefined ? x : RIVER.left + 44 + rnd() * (RIVER.right - RIVER.left - 88),
      y: y !== undefined ? y : -52,
      vy: sp, vx: 0, t: rnd() * 6.28, r: 30,
      state: 'fall', teleT: 0, counted: false, nearDone: false, seed: rnd() * 100
    });
  }
  function spawnEmber(x, y) {
    pickups.push({
      x: x !== undefined ? x : RIVER.left + 50 + rnd() * (RIVER.right - RIVER.left - 100),
      y: y !== undefined ? y : -30, vy: 105, t: 0
    });
  }

  /* ---------- simulation (fixed step) ---------- */
  function addFloat(x, y, text, color) { floats.push({ x: x, y: y, text: text, color: color || '#ffd166', t: 0 }); }
  function step(dt) {
    time += dt;
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').classList.remove('show'); }
    /* boat */
    var ax = 0, ay = 0;
    if (keys.left) ax -= 1; if (keys.right) ax += 1;
    if (keys.up) ay -= 1; if (keys.down) ay += 1;
    if (pointer) {
      var dx = pointer.x - boat.x, dy = pointer.y - boat.y;
      if (Math.abs(dx) > 8) ax = clamp(dx / 90, -1, 1);
      if (Math.abs(dy) > 8) ay = clamp(dy / 90, -1, 1);
    }
    var speed = boat.dashT > 0 ? 640 : 345;
    boat.vx += (ax * speed - boat.vx) * Math.min(1, dt * 10);
    boat.vy += (ay * speed * 0.72 - boat.vy) * Math.min(1, dt * 10);
    boat.x = clamp(boat.x + boat.vx * dt, RIVER.left + 40, RIVER.right - 40);
    boat.y = clamp(boat.y + boat.vy * dt, BOAT_Y.min, BOAT_Y.max);
    if (Math.abs(boat.vx) > 24) boat.face = boat.vx > 0 ? 1 : -1;
    if (boat.invuln > 0) boat.invuln -= dt;
    if (boat.dashT > 0) boat.dashT -= dt;
    if (boat.dashCd > 0) boat.dashCd -= dt;
    if (!reduced && rnd() < dt * 9) ripples.push({ x: boat.x + (rnd() - 0.5) * 60, y: boat.y + 30, r: 4, t: 0 });

    /* spawning */
    if (toSpawn > 0) {
      spawnT -= dt;
      if (spawnT <= 0) {
        spawnGhost(); toSpawn--;
        spawnT = R().gap * M().gap * (0.75 + rnd() * 0.55);
        updateHud();
      }
    }
    emberT -= dt;
    if (emberT <= 0) { spawnEmber(); emberT = 6 + rnd() * 6; }

    /* ghosts */
    for (var i = ghosts.length - 1; i >= 0; i--) {
      var g = ghosts[i]; g.t += dt;
      if (g.type === 'weaver') g.x += Math.sin(g.t * 2.6 + g.seed) * 150 * dt;
      else if (g.type === 'seeker' && g.y < boat.y - 40) {
        g.vx += clamp(boat.x - g.x, -1, 1) * 190 * dt;
        g.vx = clamp(g.vx, -128, 128); g.x += g.vx * dt;
      } else if (g.type === 'flicker') {
        if (g.state === 'fall' && g.y > 240 && g.y < boat.y - 330 && !g.counted) {
          g.state = 'telegraph'; g.teleT = 0.65;
          g.tx = clamp(boat.x + (rnd() - 0.5) * 90, RIVER.left + 44, RIVER.right - 44);
          g.ty = boat.y - 300;
          sfx('flicker');
        } else if (g.state === 'telegraph') {
          g.teleT -= dt;
          if (g.teleT <= 0) { g.x = g.tx; g.y = g.ty; g.state = 'dive'; g.counted = true; g.vy *= 1.22; }
        }
      }
      if (g.state !== 'telegraph') g.y += g.vy * dt;
      g.x = clamp(g.x, RIVER.left + 34, RIVER.right - 34);

      var ddx = g.x - boat.x, ddy = g.y - boat.y;
      var dist = Math.sqrt(ddx * ddx + ddy * ddy);
      if (g.state !== 'telegraph' && dist < g.r + 25 && boat.invuln <= 0) {
        ghosts.splice(i, 1);
        hearts--; boat.invuln = 1.7; shake = reduced ? 0 : 9;
        addFloat(boat.x, boat.y - 56, '−1 ♥', '#ff8fa3');
        sfx('hit'); updateHud();
        announce('A ghost hit the boat. ' + hearts + ' hearts left.');
        if (hearts <= 0) { gameOver(); return; }
        continue;
      }
      if (!g.nearDone && g.y > boat.y + 6 && Math.abs(ddx) < 86 && boat.invuln <= 0) {
        g.nearDone = true; nearMisses++;
        var nb = Math.round(15 * M().mult); score += nb;
        addFloat(g.x, boat.y - 44, 'Close! +' + nb, '#a8ecff');
        sfx('near'); updateHud();
      }
      if (g.y > H + 60) {
        ghosts.splice(i, 1); dodged++;
        score += Math.round(10 * M().mult);
        updateHud();
      }
    }
    /* embers */
    for (var j = pickups.length - 1; j >= 0; j--) {
      var p = pickups[j]; p.t += dt; p.y += p.vy * dt;
      var ex = p.x - boat.x, ey = p.y - boat.y;
      if (ex * ex + ey * ey < 52 * 52) {
        pickups.splice(j, 1); embers++;
        var pts = Math.round(25 * M().mult); score += pts;
        addFloat(p.x, p.y - 20, '◆ +' + pts, '#ffd166');
        if (embers % 8 === 0 && hearts < M().hearts + 2) {
          hearts++; addFloat(boat.x, boat.y - 70, '+1 ♥', '#ff8fa3'); sfx('heart');
          announce('Eight embers mend a heart. ' + hearts + ' hearts.');
        } else sfx('ember');
        updateHud(); continue;
      }
      if (p.y > H + 40) pickups.splice(j, 1);
    }
    floats = floats.filter(function (f) { f.t += dt; f.y -= 42 * dt; return f.t < 1.15; });
    ripples = ripples.filter(function (r) { r.t += dt; r.r += 26 * dt; return r.t < 0.9; });
    if (shake > 0) shake = Math.max(0, shake - dt * 26);
    if (toSpawn === 0 && ghosts.length === 0 && state === 'playing') reachCleared();
  }
  function dash() {
    if (state !== 'playing' || boat.dashCd > 0) return;
    boat.dashT = 0.2; boat.dashCd = 2.2;
    if (!keys.left && !keys.right && !pointer) boat.vx += boat.face * 380;
    sfx('dash');
  }

  /* ---------- drawing ---------- */
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function ghostBody(g, fill) {
    var x = g.x, y = g.y, bob = reduced ? 0 : Math.sin(g.t * 3 + g.seed) * 3;
    ctx.save(); ctx.translate(x, y + bob);
    ctx.fillStyle = fill; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.6;
    ctx.beginPath();
    if (g.type === 'seeker') {                    // triangle hood
      ctx.moveTo(0, -40); ctx.lineTo(30, 6); ctx.lineTo(30, 32);
      ctx.lineTo(15, 20); ctx.lineTo(0, 32); ctx.lineTo(-15, 20); ctx.lineTo(-30, 32); ctx.lineTo(-30, 6);
    } else if (g.type === 'flicker') {            // diamond
      ctx.moveTo(0, -42); ctx.lineTo(30, 0); ctx.lineTo(16, 34); ctx.lineTo(0, 22);
      ctx.lineTo(-16, 34); ctx.lineTo(-30, 0);
    } else if (g.type === 'weaver') {             // tall striped
      ctx.moveTo(-24, 34); ctx.lineTo(-24, -8); ctx.quadraticCurveTo(-24, -42, 0, -42);
      ctx.quadraticCurveTo(24, -42, 24, -8); ctx.lineTo(24, 34);
      ctx.lineTo(12, 22); ctx.lineTo(0, 34); ctx.lineTo(-12, 22);
    } else {                                      // round drifter
      ctx.moveTo(-31, 30); ctx.lineTo(-31, -4); ctx.quadraticCurveTo(-31, -38, 0, -38);
      ctx.quadraticCurveTo(31, -38, 31, -4); ctx.lineTo(31, 30);
      ctx.lineTo(16, 18); ctx.lineTo(0, 30); ctx.lineTo(-16, 18);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.clip();
    if (g.type === 'weaver') {                    // stripes
      ctx.strokeStyle = 'rgba(20,38,74,.55)'; ctx.lineWidth = 7;
      [-16, 2, 20].forEach(function (yy) { ctx.beginPath(); ctx.moveTo(-32, yy); ctx.lineTo(32, yy - 8); ctx.stroke(); });
    } else if (g.type === 'drifter') {            // dots
      ctx.fillStyle = 'rgba(20,38,74,.35)';
      [[-16, 8], [14, 14], [2, -24]].forEach(function (p) { ctx.beginPath(); ctx.arc(p[0], p[1], 4.6, 0, 7); ctx.fill(); });
    } else if (g.type === 'seeker') {             // chevron
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-13, 14); ctx.lineTo(0, 2); ctx.lineTo(13, 14); ctx.stroke();
    } else if (g.type === 'flicker') {            // inner ring
      ctx.strokeStyle = 'rgba(20,38,74,.6)'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.arc(0, 4, 13, 0, 7); ctx.stroke();
    }
    ctx.restore();
    ctx.save(); ctx.translate(x, y + bob);
    ctx.fillStyle = '#14264a';
    ctx.beginPath(); ctx.arc(-10, -8, 4.4, 0, 7); ctx.arc(10, -8, 4.4, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 4, 4.4, 6.4, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
  function draw() {
    var hue = R().hue, dk = dark();
    ctx.save();
    if (shake > 0) ctx.translate((rnd() - 0.5) * shake, (rnd() - 0.5) * shake);
    /* banks */
    var bank = ctx.createLinearGradient(0, 0, 0, H);
    bank.addColorStop(0, dk ? '#10241c' : '#2c5f46'); bank.addColorStop(1, dk ? '#0a1a14' : '#1e4633');
    ctx.fillStyle = bank; ctx.fillRect(-12, -12, W + 24, H + 24);
    /* river */
    var water = ctx.createLinearGradient(0, 0, 0, H);
    water.addColorStop(0, 'hsl(' + hue + ',58%,' + (dk ? 20 : (reach === 9 ? 46 : 34)) + '%)');
    water.addColorStop(1, 'hsl(' + hue + ',62%,' + (dk ? 13 : (reach === 9 ? 34 : 25)) + '%)');
    ctx.fillStyle = water;
    ctx.beginPath();
    ctx.moveTo(RIVER.left, -12);
    for (var y = 0; y <= H; y += 60) ctx.lineTo(RIVER.left + Math.sin(y * 0.012 + 1) * 12, y);
    for (var y2 = H; y2 >= 0; y2 -= 60) ctx.lineTo(RIVER.right + Math.sin(y2 * 0.012) * 12, y2);
    ctx.closePath(); ctx.fill();
    /* current lines */
    ctx.strokeStyle = 'rgba(190,235,255,.34)'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    var off = reduced ? 0 : (time * 90) % 150;
    for (var cx = RIVER.left + 60; cx < RIVER.right - 30; cx += 92) {
      for (var cy = -150 + off; cy < H; cy += 150) {
        ctx.beginPath();
        ctx.moveTo(cx + Math.sin(cy * 0.02 + cx) * 8, cy);
        ctx.quadraticCurveTo(cx + 12, cy + 22, cx + Math.sin((cy + 44) * 0.02 + cx) * 8, cy + 44);
        ctx.stroke();
      }
    }
    /* reeds + trees on banks (deterministic) */
    var s2 = 987654;
    function r2() { s2 = (s2 * 1103515245 + 12345) & 0x7fffffff; return s2 / 0x7fffffff; }
    for (var i = 0; i < 26; i++) {
      var side = i % 2 ? 1 : -1;
      var tx = side < 0 ? 18 + r2() * 58 : W - 18 - r2() * 58;
      var ty = r2() * H, tr = 17 + r2() * 20;
      ctx.fillStyle = dk ? '#173d2c' : '#2e7d57';
      ctx.beginPath(); ctx.arc(tx, ty, tr, 0, 7); ctx.fill();
      ctx.fillStyle = dk ? '#1f5139' : '#3a9a6c';
      ctx.beginPath(); ctx.arc(tx - tr * 0.3, ty - tr * 0.35, tr * 0.62, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = dk ? '#2e7d57' : '#46b57e'; ctx.lineWidth = 4;
    for (var k = 0; k < 30; k++) {
      var rx = (k % 2 ? RIVER.right + 4 + r2() * 16 : RIVER.left - 20 + r2() * 16);
      var ry = r2() * H;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.quadraticCurveTo(rx + (k % 2 ? 7 : -7), ry - 22, rx + (k % 2 ? 12 : -12), ry - 40); ctx.stroke();
    }
    /* ripples */
    ctx.strokeStyle = 'rgba(210,245,255,.5)'; ctx.lineWidth = 2.4;
    ripples.forEach(function (r) {
      ctx.globalAlpha = 1 - r.t / 0.9;
      ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r * 1.7, r.r * 0.62, 0, 0, 7); ctx.stroke();
    });
    ctx.globalAlpha = 1;
    /* embers */
    pickups.forEach(function (p) {
      var pulse = reduced ? 1 : 1 + Math.sin(p.t * 5) * 0.13;
      ctx.save(); ctx.translate(p.x, p.y); ctx.scale(pulse, pulse);
      ctx.fillStyle = 'rgba(255,209,102,.28)';
      ctx.beginPath(); ctx.arc(0, 0, 27, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffd166'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, -19); ctx.lineTo(6, -6); ctx.lineTo(19, 0); ctx.lineTo(6, 6);
      ctx.lineTo(0, 19); ctx.lineTo(-6, 6); ctx.lineTo(-19, 0); ctx.lineTo(-6, -6);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    });
    /* flicker telegraphs */
    ghosts.forEach(function (g) {
      if (g.type === 'flicker' && g.state === 'telegraph') {
        ctx.save();
        ctx.strokeStyle = '#ffd9ec'; ctx.lineWidth = 3.4; ctx.setLineDash([9, 7]);
        ctx.beginPath(); ctx.arc(g.tx, g.ty, 40, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffd9ec'; ctx.font = '900 34px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.fillText('!', g.tx, g.ty + 12);
        ctx.restore();
      }
    });
    /* ghosts */
    var fills = { drifter: '#f2f5ff', weaver: '#bfe9ff', seeker: '#c9b8ff', flicker: '#ffd9ec' };
    ghosts.forEach(function (g) {
      if (g.state === 'telegraph') ctx.globalAlpha = 0.35;
      ghostBody(g, fills[g.type]);
      ctx.globalAlpha = 1;
    });
    /* boat */
    var blink = boat.invuln > 0 && Math.floor(time * 10) % 2 === 0 && state === 'playing';
    ctx.save(); ctx.translate(boat.x, boat.y + (reduced ? 0 : Math.sin(time * 2.4) * 2.4));
    ctx.rotate(clamp(boat.vx * 0.00045, -0.16, 0.16));
    if (blink) ctx.globalAlpha = 0.45;
    var glow = ctx.createRadialGradient(26, -34, 4, 26, -34, 86);
    glow.addColorStop(0, 'rgba(255,209,102,.55)'); glow.addColorStop(1, 'rgba(255,209,102,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(26, -34, 86, 0, 7); ctx.fill();
    ctx.fillStyle = '#8a5a33'; ctx.strokeStyle = '#5b3a1e'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-52, 6); ctx.lineTo(52, 6); ctx.lineTo(36, 34); ctx.lineTo(-36, 34);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#c98d54'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-52, 6); ctx.lineTo(52, 6); ctx.stroke();
    /* keeper */
    ctx.fillStyle = '#2e9f8a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(-8, -14, 19, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-2, -19, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#14264a'; ctx.beginPath(); ctx.arc(0, -19, 3, 0, 7); ctx.fill();
    ctx.fillStyle = '#ff7a66';
    ctx.beginPath(); ctx.moveTo(-24, -6); ctx.lineTo(-46 - boat.face * 4, 4); ctx.lineTo(-24, 8); ctx.closePath(); ctx.fill();
    /* oar */
    ctx.strokeStyle = '#c98d54'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    var sweep = reduced ? 0 : Math.sin(time * 3.2) * 9;
    ctx.beginPath(); ctx.moveTo(-16, -2); ctx.lineTo(-44, 22 + sweep); ctx.stroke();
    /* lantern on a pole */
    ctx.strokeStyle = '#5b3a1e'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(34, 6); ctx.lineTo(34, -40); ctx.lineTo(26, -40); ctx.stroke();
    ctx.fillStyle = '#ffd166'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.6;
    rr(15, -46, 22, 26, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ff9f43';
    ctx.beginPath(); ctx.moveTo(26, -40); ctx.quadraticCurveTo(33, -30, 26, -25);
    ctx.quadraticCurveTo(19, -30, 26, -40); ctx.fill();
    ctx.restore();
    /* dash meter */
    if (state === 'playing' || state === 'paused') {
      ctx.save();
      ctx.fillStyle = 'rgba(10,18,36,.55)'; rr(18, H - 44, 150, 26, 13); ctx.fill();
      ctx.fillStyle = boat.dashCd <= 0 ? '#ffd166' : '#7d8aa5';
      var frac = boat.dashCd <= 0 ? 1 : 1 - boat.dashCd / 2.2;
      if (frac > 0.02) { rr(22, H - 40, 142 * frac, 18, 9); ctx.fill(); }
      ctx.fillStyle = '#fff'; ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(boat.dashCd <= 0 ? 'DASH READY' : 'dash…', 93, H - 26);
      ctx.restore();
    }
    /* floating texts */
    ctx.save(); ctx.textAlign = 'center'; ctx.font = '900 25px system-ui, sans-serif';
    floats.forEach(function (f) {
      ctx.globalAlpha = clamp(1.15 - f.t, 0, 1);
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(10,18,36,.75)';
      ctx.strokeText(f.text, f.x, f.y); ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
    });
    ctx.restore();
    ctx.restore();
  }

  /* ---------- main loop ---------- */
  var last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!last) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000); last = ts;
    if (state === 'playing') {
      acc += dt;
      var h = 1 / 120, guard = 0;
      while (acc >= h && guard++ < 24) { step(h); acc -= h; if (state !== 'playing') { acc = 0; break; } }
    } else if (state === 'menu') { time += dt; }
    draw();
  }
  requestAnimationFrame(frame);

  /* ---------- input ---------- */
  function stagePos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }
  var stage = $('stage');
  stage.addEventListener('pointerdown', function (e) {
    e.preventDefault(); audio();
    if (state === 'playing') pointer = stagePos(e);
  });
  stage.addEventListener('pointermove', function (e) { if (pointer) pointer = stagePos(e); });
  window.addEventListener('pointerup', function () { pointer = null; });
  window.addEventListener('pointercancel', function () { pointer = null; });
  stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].indexOf(k) >= 0 && state === 'playing') e.preventDefault();
    if (k === 'arrowleft' || k === 'a') keys.left = true;
    else if (k === 'arrowright' || k === 'd') keys.right = true;
    else if (k === 'arrowup' || k === 'w') keys.up = true;
    else if (k === 'arrowdown' || k === 's') keys.down = true;
    else if (k === ' ' || k === 'shift') { audio(); dash(); }
    else if (k === 'escape' || k === 'p') {
      if (state === 'playing') pauseGame();
      else if (state === 'paused') { state = 'playing'; hidePanel(); }
    } else if (k === 'm') toggleSound();
    else if (k === 'enter' && state === 'panel' && panelAction) { var a = panelAction; panelAction = null; a(); }
  });
  document.addEventListener('keyup', function (e) {
    var k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') keys.left = false;
    else if (k === 'arrowright' || k === 'd') keys.right = false;
    else if (k === 'arrowup' || k === 'w') keys.up = false;
    else if (k === 'arrowdown' || k === 's') keys.down = false;
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) pauseGame(); });
  function toggleSound() {
    muted = !muted; store.set('muted', muted);
    var b = $('btn-sound');
    b.setAttribute('aria-pressed', muted ? 'false' : 'true');
    b.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  if (muted) { $('btn-sound').setAttribute('aria-pressed', 'false'); $('btn-sound').setAttribute('aria-label', 'Sound off'); }
  $('btn-sound').addEventListener('click', function () { audio(); toggleSound(); });
  $('btn-pause').addEventListener('click', function () {
    if (state === 'playing') pauseGame();
    else if (state === 'paused') { state = 'playing'; hidePanel(); }
  });
  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () {
      mode = b.getAttribute('data-mode'); store.set('mode', mode); renderRecord();
    });
  });
  $('btn-play').addEventListener('click', function () { audio(); startRun(1); });
  $('btn-continue').addEventListener('click', function () { audio(); startRun(furthest); });
  $('ov-primary').addEventListener('click', function () {
    audio(); if (panelAction) { var a = panelAction; panelAction = null; a(); }
  });
  $('ov-secondary').addEventListener('click', function () { panelAction = null; toMenu(); });

  /* ---------- arrange / test hooks ---------- */
  function arrange(kind) {
    $('start').classList.add('hidden'); $('play').classList.remove('hidden'); hidePanel();
    state = 'playing'; score = 640; hearts = 3; embers = 5; loop = 0;
    if (kind === 'flicker') {
      reach = 5; beginReach(true); score = 1480; hearts = 3;
      toSpawn = 12;
      spawnGhost('flicker', 300, 430);
      var g = ghosts[0]; g.state = 'telegraph'; g.teleT = 99; g.tx = boat.x + 30; g.ty = boat.y - 300; g.counted = true;
      spawnGhost('seeker', 470, 240); spawnGhost('weaver', 250, 130); spawnGhost('drifter', 540, 90);
      spawnEmber(430, 560);
    } else if (kind === 'dawn') {
      reach = 9; beginReach(true); score = 3260; hearts = 2; toSpawn = 6;
      spawnGhost('seeker', 300, 300); spawnGhost('flicker', 480, 180);
      spawnGhost('weaver', 210, 110); spawnGhost('drifter', 560, 420);
      spawnEmber(360, 600); spawnEmber(520, 640);
    } else {
      reach = 3; beginReach(true); score = 640; hearts = 3; toSpawn = 14;
      spawnGhost('drifter', 250, 260); spawnGhost('weaver', 470, 170);
      spawnGhost('seeker', 360, 90); spawnGhost('drifter', 560, 380);
      spawnEmber(300, 560);
      boat.x = 400;
    }
    bannerT = 0; $('banner').classList.remove('show');
    boat.invuln = 0; updateHud(); draw();
  }
  window.GhostRiver = {
    arrange: arrange,
    start: function (m, from) { if (m && MODES[m]) { mode = m; store.set('mode', mode); } startRun(from || 1); },
    snapshot: function () {
      return {
        state: state, mode: mode, score: Math.round(score), hearts: hearts, reach: reach,
        ghosts: ghosts.length, toSpawn: toSpawn, embers: embers, dodged: dodged,
        nearMisses: nearMisses, boatX: Math.round(boat.x), boatY: Math.round(boat.y),
        dashCd: Math.round(boat.dashCd * 100) / 100, furthest: furthest,
        types: ghosts.map(function (g) { return g.type + ':' + g.state; })
      };
    },
    spawn: function (type, x, y) { spawnGhost(type, x, y); updateHud(); },
    ember: function (x, y) { spawnEmber(x, y); },
    setHearts: function (n) { hearts = n; updateHud(); },
    setReach: function (n) { reach = clamp(n, 1, 9); beginReach(true); },
    clearField: function () { ghosts = []; toSpawn = 0; },
    dash: dash,
    keys: keys
  };
  renderRecord();
  draw();
})();
