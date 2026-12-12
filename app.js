(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const MAX = 10;

  /* ================= state ================= */
  const slots = new Array(MAX).fill(null);   // image URL or null; starts EMPTY
  let sel = 0;                               // selected slot
  let mode = 'manage';                       // 'manage' or 'holo'
  const imageCount = () => slots.filter(Boolean).length;
  const wrap = a => (((a % 360) + 540) % 360) - 180;   // angle into -180..180

  let toastT;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1700);
  }
  const hud = html => { $('hud').innerHTML = html; };

  /* ================= section 1: image slots ================= */
  const grid = $('grid');

  function renderGrid(flash) {
    grid.innerHTML = '';
    slots.forEach((src, i) => {
      const d = document.createElement('div');
      d.className = 'slot' + (src ? ' has' : '') + (i === sel ? ' sel' : '');
      const n = document.createElement('span'); n.className = 'n'; n.textContent = i + 1; d.appendChild(n);
      if (src) {
        const im = document.createElement('img'); im.alt = 'Image ' + (i + 1); im.src = src; d.appendChild(im);
      } else {
        const e = document.createElement('span'); e.textContent = 'Empty'; d.appendChild(e);
      }
      d.addEventListener('click', () => { sel = i; renderGrid(); });
      if (flash && flash.i === i) d.classList.add(flash.cls);
      grid.appendChild(d);
    });
    $('hint').style.display = imageCount() ? 'none' : 'block';
  }

  function slotAt(px, py) {
    const els = grid.children;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) return i;
    }
    return -1;
  }

  function clearDrag() {
    for (const el of grid.children) if (el.classList.contains('drag')) { el.classList.remove('drag'); el.style.transform = ''; }
  }

  function deleteSelected() {
    if (!slots[sel]) return toast('This slot is already empty');
    const i = sel, old = slots[i];
    renderGrid({ i, cls: 'flash-del' });
    setTimeout(() => { if (slots[i] === old) { slots[i] = null; renderGrid(); } }, 420);
    toast('Deleted image ' + (i + 1));
  }

  function moveSelected(dir) {
    if (!slots[sel]) return toast('Select an image first');
    const j = sel + dir;
    if (j < 0 || j >= MAX) return toast('Cannot move further');
    [slots[sel], slots[j]] = [slots[j], slots[sel]];
    sel = j; renderGrid({ i: j, cls: 'flash-move' });
    toast('Moved to position ' + (j + 1));
  }

  $('btnDelete').onclick = deleteSelected;

  $('fileAdd').onchange = e => {
    const files = [...e.target.files];
    let added = 0, firstNew = -1;
    for (const f of files) {
      const free = slots.indexOf(null);
      if (free < 0) { toast('All 10 slots are full. Delete one first.'); break; }
      slots[free] = URL.createObjectURL(f);
      if (firstNew < 0) firstNew = free;
      added++;
    }
    if (added) { sel = firstNew; toast('Added ' + added + ' image' + (added > 1 ? 's' : '')); }
    e.target.value = ''; renderGrid();
  };

  $('fileReplace').onchange = e => {
    const f = e.target.files[0];
    if (f) { slots[sel] = URL.createObjectURL(f); toast('Replaced image ' + (sel + 1)); }
    e.target.value = ''; renderGrid();
  };

  /* ================= section 2: hologram ring ================= */
  const ring = $('ring');
  let cards = [], N = 0, STEP = 60, R = 320;
  let angle = 0, vel = 0, locked = false;
  const GAIN = 360;      // degrees of spin per full screen width of hand movement
  const IDLE = 8;        // slow drift (deg/s) when no hand is visible

  function buildRing() {
    const imgs = slots.filter(Boolean);
    ring.innerHTML = ''; cards = [];
    N = imgs.length;
    if (N < 1) return false;
    const M = Math.max(N, 6);                 // few images still orbit on a full-size ring
    STEP = 360 / M;
    R = Math.max(320, 135 / Math.tan(Math.PI / M) + 50);
    imgs.forEach((src, i) => {
      const c = document.createElement('div'); c.className = 'card';
      c.style.transform = 'rotateY(' + (i * STEP) + 'deg) translateZ(' + R + 'px)';
      const im = document.createElement('img'); im.alt = 'Hologram image ' + (i + 1); im.src = src; c.appendChild(im);
      ring.appendChild(c); cards.push(c);
    });
    angle = 0; vel = 0; locked = false;
    return true;
  }

  function frontIndex() {
    let best = 0, bd = 1e9;
    for (let i = 0; i < N; i++) { const d = Math.abs(wrap(i * STEP + angle)); if (d < bd) { bd = d; best = i; } }
    return best;
  }

  function setMode(m) {
    if (m === 'holo' && !buildRing()) { toast('Add at least 1 image to use the hologram'); return; }
    mode = m;
    $('manage').style.display = m === 'manage' ? 'flex' : 'none';
    $('holo').classList.toggle('show', m === 'holo');
    $('caption').style.display = m === 'holo' ? 'block' : 'none';
    $('tabManage').classList.toggle('on', m === 'manage');
    $('tabHolo').classList.toggle('on', m === 'holo');
    $('cursor').style.display = 'none';
    clearDrag(); resetTracking();
  }
  $('tabManage').onclick = () => setMode('manage');
  $('tabHolo').onclick = () => setMode('holo');

  /* ================= camera to screen mapping ================= */
  // The camera video is shown mirrored and cropped to fill the screen (object-fit: cover).
  // This maps a hand landmark (0..1) to the exact pixel where that point appears on screen.
  let vw = 1280, vh = 720;
  function mapPt(p) {
    const W = innerWidth, H = innerHeight;
    const s = Math.max(W / vw, H / vh);
    const dw = vw * s, dh = vh * s;
    return { x: W - ((W - dw) / 2 + p.x * dw), y: (H - dh) / 2 + p.y * dh };
  }

  const lmCv = $('lm'), lmCtx = lmCv.getContext('2d');
  function sizeCanvas() { lmCv.width = innerWidth; lmCv.height = innerHeight; }
  addEventListener('resize', sizeCanvas); sizeCanvas();

  const CONN = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  function drawHand(lm) {
    const g = lmCtx, pts = lm.map(mapPt);
    g.lineWidth = 3; g.strokeStyle = 'rgba(56,232,255,.9)'; g.shadowColor = '#38e8ff'; g.shadowBlur = 10;
    CONN.forEach(([a, b]) => { g.beginPath(); g.moveTo(pts[a].x, pts[a].y); g.lineTo(pts[b].x, pts[b].y); g.stroke(); });
    g.fillStyle = '#fff';
    pts.forEach(p => { g.beginPath(); g.arc(p.x, p.y, 4, 0, 7); g.fill(); });
  }

  /* ================= hand gestures ================= */
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const extended = (lm, tip, pip) => dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.08;

  function classify(lm) {
    const idx = extended(lm, 8, 6), mid = extended(lm, 12, 10), rng = extended(lm, 16, 14), pnk = extended(lm, 20, 18);
    if (idx && mid && rng && pnk) return 'palm';
    if (idx && mid && !rng && !pnk) return 'peace';
    if (!idx && !mid && !rng && !pnk) return 'fist';
    return 'other';
  }

  let pose = 'none', poseRun = 0, stablePose = 'none';
  let hist = [], cooldownUntil = 0;
  let cx = 0, cy = 0, cursorInit = false;
  let fx = null, prevX = null, prevT = 0, vx = 0, stillSince = 0, lastHandT = 0;

  function resetTracking() { hist = []; prevX = null; fx = null; vx = 0; stillSince = 0; cursorInit = false; }

  function onResults(res) {
    lmCtx.clearRect(0, 0, lmCv.width, lmCv.height);
    const now = performance.now();
    const lm = res.multiHandLandmarks && res.multiHandLandmarks[0];
    if (!lm) {
      resetTracking(); $('cursor').style.display = 'none'; clearDrag();
      if (now - lastHandT > 400) { pose = 'none'; poseRun = 0; stablePose = 'none'; }   // ignore 1-2 frame dropouts
      hud(mode === 'holo' && locked ? 'Stopped · show your hand to continue' : 'Show your hand to the camera');
      return;
    }
    lastHandT = now;
    drawHand(lm);

    // a pose counts only after it is seen on 3 frames in a row
    const p = classify(lm);
    if (p === pose) poseRun++; else { pose = p; poseRun = 1; }
    if (poseRun >= 3) stablePose = pose;

    if (mode === 'manage') handleManage(lm, now); else handleHolo(lm, now);
  }

  /* ---- Section 1: two fingers = cursor. swipe down = delete, swipe sideways = move ---- */
  function handleManage(lm, now) {
    const cursor = $('cursor');
    if (stablePose !== 'peace') {
      cursor.style.display = 'none'; hist = []; cursorInit = false; clearDrag();
      hud(stablePose === 'palm' ? 'Open palm · show <b>two fingers</b> to edit' : 'Show <b>two fingers</b> (peace sign) to edit');
      return;
    }
    const a = mapPt(lm[8]), b = mapPt(lm[12]);
    const rx = (a.x + b.x) / 2, ry = (a.y + b.y) / 2;           // between the two fingertips
    if (!cursorInit) { cx = rx; cy = ry; cursorInit = true; } else { cx += (rx - cx) * 0.5; cy += (ry - cy) * 0.5; }
    cursor.style.display = 'block'; cursor.style.left = cx + 'px'; cursor.style.top = cy + 'px';

    hist.push({ t: now, x: cx, y: cy });
    while (hist.length && now - hist[0].t > 450) hist.shift();

    // slow movement = pointing, so hovering selects a slot
    const W = innerWidth, H = innerHeight;
    const ref = hist.find(h => now - h.t <= 160);
    const speed = ref ? Math.hypot((cx - ref.x) / W, (cy - ref.y) / H) / Math.max(0.05, (now - ref.t) / 1000) : 0;
    if (speed < 0.55) {
      const i = slotAt(cx, cy);
      if (i >= 0 && i !== sel) { sel = i; clearDrag(); renderGrid(); }
    }
    hud('Two fingers · slot <b>' + (sel + 1) + '</b> selected');

    // the selected tile follows your fingers while you swipe
    const first = hist[0], dxp = cx - first.x, dyp = cy - first.y;
    const tile = grid.children[sel];
    if (tile && slots[sel] && hist.length > 2 && speed >= 0.55) {
      tile.classList.add('drag'); tile.style.transform = 'translate(' + (dxp * 0.7) + 'px,' + (dyp * 0.7) + 'px) scale(1.06)';
    } else clearDrag();

    if (now < cooldownUntil || hist.length < 4) return;
    const dx = dxp / W, dy = dyp / H;
    if (dy > 0.14 && dy > Math.abs(dx) * 1.4) {
      deleteSelected(); hist = []; cooldownUntil = now + 900;
    } else if (Math.abs(dx) > 0.12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      moveSelected(dx > 0 ? 1 : -1); hist = []; cooldownUntil = now + 800;
    }
  }

  /* ---- Section 2: move hand left/right to spin, hold open palm still to stop ---- */
  function handleHolo(lm, now) {
    const ids = [0, 5, 9, 13, 17];                              // palm centre is steadier than one finger
    let sx = 0; ids.forEach(i => { sx += mapPt(lm[i]).x; });
    const rawX = sx / ids.length / innerWidth;
    fx = fx === null ? rawX : fx + (rawX - fx) * 0.55;          // smoothing
    const x = fx;

    if (prevX !== null) {
      const dt = Math.max(0.012, (now - prevT) / 1000);
      let dx = x - prevX;
      if (Math.abs(dx) < 0.002) dx = 0;                         // ignore tiny jitter
      vx += (dx / dt - vx) * 0.35;
      if (!locked) { angle += dx * GAIN; vel = Math.max(-520, Math.min(520, vx * GAIN * 0.8)); }
    }
    prevX = x; prevT = now;

    const speed = Math.abs(vx);
    if (stablePose === 'palm' && speed < 0.35) {
      if (!stillSince) stillSince = now;
      if (!locked && now - stillSince > 350) { locked = true; vel = 0; }
    } else stillSince = 0;
    if (locked && ((stablePose !== 'palm' && stablePose !== 'none') || speed > 0.9)) { locked = false; vel = 0; }

    hud(locked ? 'Palm held · <b>stopped</b>' : stablePose === 'palm' ? 'Open palm · hold still to stop' : 'Move your hand left or right to spin');
  }

  /* ================= animation loop ================= */
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
    if (mode === 'holo' && N) {
      const handHere = now - lastHandT < 200;
      const f = frontIndex();
      if (locked) {
        angle += wrap(-(f * STEP + angle)) * Math.min(1, dt * 9);          // ease onto the chosen image
      } else if (!handHere) {
        if (Math.abs(vel) >= 2) { angle += vel * dt; vel *= Math.exp(-dt * 1.8); }
        else { vel = 0; angle += IDLE * dt; }
      }
      ring.style.transform = 'translateZ(' + (-R) + 'px) rotateX(-9deg) rotateY(' + angle + 'deg)';
      cards.forEach((c, i) => {
        const d = wrap(i * STEP + angle);
        const facing = (Math.cos(d * Math.PI / 180) + 1) / 2;
        c.style.opacity = (0.2 + 0.8 * facing * facing).toFixed(3);
        c.classList.toggle('front', locked && i === f);
      });
      const cap = $('caption');
      cap.textContent = locked ? 'Stopped on image ' + (f + 1) + ' of ' + N : N + (N === 1 ? ' image' : ' images') + ' · spinning';
      cap.classList.toggle('locked', locked);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // keyboard backup for testing: arrows spin, space stops
  addEventListener('keydown', e => {
    if (mode !== 'holo') return;
    if (e.key === 'ArrowRight') { locked = false; vel = 240; }
    if (e.key === 'ArrowLeft') { locked = false; vel = -240; }
    if (e.key === ' ') { e.preventDefault(); locked = !locked; vel = 0; }
  });

  /* ================= camera + hand tracking ================= */
  $('btnStart').onclick = async () => {
    const err = $('err'); err.textContent = '';
    $('btnStart').disabled = true; $('btnStart').textContent = 'Starting…';
    try {
      if (typeof Hands === 'undefined') throw new Error('Could not load the hand-tracking library. Check your internet connection and reload.');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Camera not available. Open the page at http://localhost:8000');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
      const cam = $('cam'); cam.srcObject = stream; await cam.play();
      vw = cam.videoWidth || 1280; vh = cam.videoHeight || 720;

      const hands = new Hands({ locateFile: f => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/' + f });
      hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.6 });
      hands.onResults(onResults);
      $('start').style.display = 'none';
      hud('Loading hand model…');
      await hands.initialize();
      hud('Show your hand to the camera');

      let busy = false;
      const loop = async () => {
        if (!busy && cam.readyState >= 2) { busy = true; try { await hands.send({ image: cam }); } catch (e) { console.error(e); } busy = false; }
        requestAnimationFrame(loop);
      };
      loop();
    } catch (e) {
      $('start').style.display = 'grid';
      $('btnStart').disabled = false; $('btnStart').textContent = 'Try again';
      err.textContent = e.name === 'NotAllowedError' ? 'Camera permission was blocked. Allow it in the address bar and try again.' : (e.message || String(e));
    }
  };

  renderGrid();
})();
