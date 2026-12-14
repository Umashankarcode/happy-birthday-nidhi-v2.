(() => {
  const DATA = window.PORTRAIT_DATA;
  if (!DATA) {
    throw new Error('PORTRAIT_DATA missing. Ensure portrait-data.js loads before wallpaper.js.');
  }

  const canvas = document.getElementById('wallpaper');
  const ctx = canvas.getContext('2d', { alpha: false });

  const LETTERS = (DATA.letters || 'Nidhi').split('');
  const COLS = DATA.cols;
  const ROWS = DATA.rows;
  const GRID = DATA.grid;
  const EYES = DATA.eyes;
  const EARRINGS = DATA.earrings || [];

  const GLYPH_BOOST = {
    N: 1.0,
    i: 1.15,
    d: 1.03,
    h: 1.05,
    n: 1.06,
  };

  function hash2D(c, r) {
    const x = Math.sin(c * 127.1 + r * 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  // Compute non-empty silhouette bounds so centering aligns the visible subject.
  let activeMinCol = COLS - 1;
  let activeMaxCol = 0;
  let activeMinRow = ROWS - 1;
  let activeMaxRow = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (GRID[r * COLS + c] > 10) {
        if (c < activeMinCol) activeMinCol = c;
        if (c > activeMaxCol) activeMaxCol = c;
        if (r < activeMinRow) activeMinRow = r;
        if (r > activeMaxRow) activeMaxRow = r;
      }
    }
  }
  const activeCols = Math.max(1, activeMaxCol - activeMinCol + 1);
  const activeRows = Math.max(1, activeMaxRow - activeMinRow + 1);
  const faceCenterCol = (EYES.left.cx + EYES.right.cx) * 0.5;

  // Precompute top-down falling timing for every portrait cell.
  const totalCells = COLS * ROWS;
  const cellSeed = new Float32Array(totalCells);
  const cellStartPx = new Float32Array(totalCells);
  const cellDelay = new Float32Array(totalCells);
  const cellDuration = new Float32Array(totalCells);
  const colDelay = new Float32Array(COLS);

  for (let c = 0; c < COLS; c++) {
    colDelay[c] = hash2D(c, 13) * 0.45;
  }

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const h1 = hash2D(c, r);
      const h2 = hash2D(c + 37, r + 91);
      cellSeed[idx] = h1;
      cellStartPx[idx] = -(18 + h2 * 190 + (ROWS - r) * 0.75);
      const rowWave = ((ROWS - r) / ROWS) * 0.42;
      cellDelay[idx] = colDelay[c] * 0.6 + rowWave + h1 * 0.32;
      cellDuration[idx] = 1.05 + h2 * 0.48 + (r / ROWS) * 0.45;
    }
  }

  // Ambient floating Nidhi sparkles in dark space.
  const motes = Array.from({ length: 30 }, (_, i) => ({
    x: hash2D(i, 3),
    y: hash2D(i, 19),
    speedY: 0.008 + hash2D(i, 7) * 0.014,
    drift: (hash2D(i, 11) - 0.5) * 0.01,
    alpha: 0.08 + hash2D(i, 23) * 0.2,
    char: LETTERS[i % LETTERS.length],
    size: 9 + Math.floor(hash2D(i, 29) * 5),
    phase: hash2D(i, 41) * Math.PI * 2,
  }));

  // Rising Nidhi-letter ember sparks above candle flames.
  const candleSparks = Array.from({ length: 18 }, (_, i) => ({
    candleIdx: i % 5,
    age: hash2D(i, 53),
    life: 0.9 + hash2D(i, 61) * 0.9,
    vx: (hash2D(i, 73) - 0.5) * 14,
    vy: 18 + hash2D(i, 83) * 20,
    ch: LETTERS[i % LETTERS.length],
  }));

  // Eye masks precomputed per grid cell.
  const eyeCellMap = new Map();
  for (const key of ['left', 'right']) {
    const eye = EYES[key];
    const padC = Math.ceil(eye.rx * 1.28) + 1;
    const padR = Math.ceil(eye.ry * 1.35) + 1;
    const c0 = Math.max(0, Math.floor(eye.cx - padC));
    const c1 = Math.min(COLS - 1, Math.ceil(eye.cx + padC));
    const r0 = Math.max(0, Math.floor(eye.cy - padR));
    const r1 = Math.min(ROWS - 1, Math.ceil(eye.cy + padR));

    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const dx = (c - eye.cx) / eye.rx;
        const dy = (r - eye.cy) / eye.ry;
        const ell = dx * dx + dy * dy;
        if (ell <= 1.28) {
          eyeCellMap.set(r * COLS + c, { eye, key, ell });
        }
      }
    }
  }

  // Offscreen HiDPI glyph sprite atlas for N, i, d, h, n (3 font weights).
  const ATLAS_CHARS = ['N', 'i', 'd', 'h', 'n'];
  const ATLAS_CHAR_INDEX = { N: 0, i: 1, d: 2, h: 3, n: 4 };
  let atlasCanvas = document.createElement('canvas');
  let atlasSlotCss = 16;
  let atlasSlotPx = 16;
  let atlasZoomTier = 1;

  function getZoomTier(zoom) {
    if (zoom <= 1.15) return 1;
    if (zoom <= 2.25) return 2;
    if (zoom <= 3.5) return 3;
    return 4;
  }

  function rebuildGlyphAtlas(baseFontPx, pixelRatio, zoomTier) {
    atlasZoomTier = zoomTier;
    const effectiveRatio = pixelRatio * zoomTier;
    atlasSlotPx = Math.max(8, Math.ceil(baseFontPx * 1.9 * effectiveRatio));
    atlasSlotCss = atlasSlotPx / effectiveRatio;
    atlasCanvas.width = ATLAS_CHARS.length * atlasSlotPx;
    atlasCanvas.height = 3 * atlasSlotPx;
    const actx = atlasCanvas.getContext('2d');
    actx.setTransform(effectiveRatio, 0, 0, effectiveRatio, 0, 0);
    actx.clearRect(0, 0, ATLAS_CHARS.length * atlasSlotCss, 3 * atlasSlotCss);
    actx.fillStyle = '#ffffff';
    actx.textAlign = 'center';
    actx.textBaseline = 'middle';

    const fonts = [
      `400 ${(baseFontPx * 0.94).toFixed(2)}px "Consolas", "Courier New", monospace`,
      `600 ${baseFontPx.toFixed(2)}px "Consolas", "Courier New", monospace`,
      `800 ${(baseFontPx * 1.05).toFixed(2)}px "Consolas", "Courier New", monospace`,
    ];

    for (let tier = 0; tier < 3; tier++) {
      actx.font = fonts[tier];
      for (let ci = 0; ci < ATLAS_CHARS.length; ci++) {
        actx.fillText(ATLAS_CHARS[ci], (ci + 0.5) * atlasSlotCss, (tier + 0.5) * atlasSlotCss);
      }
    }
  }

  // 5x5 bitmap font to build "HAPPY BIRTHDAY NIDHI" strictly from Nidhi letters.
  const BITMAP_FONT = {
    H: ['10001', '10001', '11111', '10001', '10001'],
    A: ['01110', '10001', '11111', '10001', '10001'],
    P: ['11110', '10001', '11110', '10000', '10000'],
    Y: ['10001', '01010', '00100', '00100', '00100'],
    B: ['11110', '10001', '11110', '10001', '11110'],
    I: ['111', '010', '010', '010', '111'],
    R: ['11110', '10001', '11110', '10100', '10010'],
    T: ['11111', '00100', '00100', '00100', '00100'],
    D: ['11110', '10001', '10001', '10001', '11110'],
    N: ['10001', '11001', '10101', '10011', '10001'],
  };

  function buildWordPixels(word, rowStart, scaleX, scaleY, brightness) {
    const letters = word.split('');
    const totalW = letters.reduce((acc, ch, i) => acc + BITMAP_FONT[ch][0].length + (i > 0 ? 1 : 0), 0);
    const cells = [];
    let cursorX = 0;
    for (let li = 0; li < letters.length; li++) {
      const glyph = BITMAP_FONT[letters[li]];
      const gw = glyph[0].length;
      for (let gy = 0; gy < glyph.length; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          if (glyph[gy][gx] !== '1') continue;
          const col = cursorX + gx;
          const h1 = hash2D(col + 101, rowStart + gy + 55);
          const h2 = hash2D(col + 412, rowStart + gy + 91);
          cells.push({
            cx: (col - totalW * 0.5 + 0.5) * scaleX,
            cy: (rowStart + gy * scaleY),
            ch: LETTERS[(col + gy * 2) % LETTERS.length],
            lum: brightness,
            startY: -(24 + h2 * 160),
            delay: hash2D(col + 30, 17) * 0.28 + h1 * 0.24,
            duration: 0.95 + h2 * 0.45,
            seed: h1,
            scale: Math.max(scaleX, scaleY),
          });
        }
      }
      cursorX += gw + 1;
    }
    return cells;
  }

  // Title banner: HAPPY (rows 0..5), BIRTHDAY (rows 6.5..11.5), NIDHI (rows 13..19.2 bold larger).
  const STAGE_COLS = 48;
  const titleCells = [
    ...buildWordPixels('HAPPY', 0, 1.0, 1.0, 0.86),
    ...buildWordPixels('BIRTHDAY', 6.4, 1.0, 1.0, 0.90),
    ...buildWordPixels('NIDHI', 13.0, 1.25, 1.25, 1.0),
  ];

  // Pure Nidhi-letter 48x14 Birthday Cake luminance grid (monochrome white/silver on black).
  const CAKE_COLS = 48;
  const CAKE_ROWS = 14;
  const CANDLE_CENTER_COLS = [7.5, 15.5, 23.5, 31.5, 39.5];
  const cakeCells = [];

  for (let r = 0; r < CAKE_ROWS; r++) {
    for (let c = 0; c < CAKE_COLS; c++) {
      let lum = 0;
      let isCandle = false;

      if (r <= 2) {
        // 5 symmetric candle sticks (2 cells wide each at [7..8, 15..16, 23..24, 31..32, 39..40]).
        for (const cc of CANDLE_CENTER_COLS) {
          if (c === Math.floor(cc) || c === Math.ceil(cc)) {
            lum = r === 0 ? 0.98 : 0.88;
            isCandle = true;
            break;
          }
        }
      } else if (r >= 3 && r <= 7 && c >= 6 && c <= 41) {
        // Top cake tier (cols 6..41).
        if (r === 3) {
          lum = 0.96; // Icing top edge
        } else if (r === 4) {
          // Scalloped icing drips
          lum = ((c % 4 === 0 || c % 4 === 1) ? 0.90 : 0.44);
        } else if (r === 5) {
          lum = (c === 6 || c === 41) ? 0.72 : ((c % 3 === 0) ? 0.62 : 0.40);
        } else if (r === 6) {
          lum = (c === 6 || c === 41) ? 0.72 : 0.48;
        } else {
          lum = 0.76; // Tier divider shadow/highlight
        }
      } else if (r >= 8 && r <= 11 && c >= 2 && c <= 45) {
        // Bottom cake tier (cols 2..45).
        if (r === 8) {
          lum = 0.96;
        } else if (r === 9) {
          lum = ((c % 4 === 2 || c % 4 === 3) ? 0.90 : 0.42);
        } else if (r === 10) {
          lum = (c === 2 || c === 45) ? 0.72 : ((c % 2 === 0) ? 0.68 : 0.38);
        } else {
          lum = (c === 2 || c === 45) ? 0.72 : 0.46;
        }
      } else if (r === 12) {
        // Cake platter top rim (cols 0..47)
        lum = 0.90;
      } else if (r === 13 && c >= 2 && c <= 45) {
        // Cake platter base
        lum = 0.56;
      }

      if (lum > 0) {
        const h1 = hash2D(c + 300, r + 700);
        const h2 = hash2D(c + 511, r + 217);
        const rowWave = ((CAKE_ROWS - r) / CAKE_ROWS) * 0.36;
        cakeCells.push({
          c,
          r,
          lum,
          isCandle,
          ch: LETTERS[(c + r * 2) % LETTERS.length],
          startY: -(24 + h2 * 170 + (CAKE_ROWS - r) * 5),
          delay: hash2D(c, 41) * 0.30 + rowWave + h1 * 0.24,
          duration: 1.0 + h2 * 0.45 + (r / CAKE_ROWS) * 0.35,
          seed: h1,
        });
      }
    }
  }

  // Camera zoom & pan state (initialized before computeLayout).
  const MIN_ZOOM = 0.55;
  const MAX_ZOOM = 6.0;
  let camZoom = 1.0;
  let camPanX = 0;
  let camPanY = 0;
  let targetZoom = 1.0;
  let targetPanX = 0;
  let targetPanY = 0;
  let animatingCamera = false;

  let vw = 0;
  let vh = 0;
  let dpr = 1;
  let layout = null;

  // Stage row breakdown in stageCell units:
  // Title occupies 0..19.2, flames need ~5.6 rows above cake, cake occupies 14 rows => ~39 rows total.
  const STAGE_TOTAL_ROWS = 39.0;
  const CAKE_START_ROW = 25.0;

  function computeLayout() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    const vvp = window.visualViewport;
    vw = Math.round(vvp ? vvp.width : (document.documentElement.clientWidth || window.innerWidth));
    vh = Math.round(vvp ? vvp.height : (document.documentElement.clientHeight || window.innerHeight));
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isWide = vw >= vh * 1.15;
    let cellSize, pBoxW, pBoxH, pOriginX, pOriginY;
    let stageCenterX, stageTop, stageCell;

    if (isWide) {
      // Desktop: 100% Nidhi-letter title + cake on left, portrait on right.
      const maxH = vh * 0.92;
      const maxW = vw * 0.45;
      cellSize = Math.min(maxW / activeCols, maxH / activeRows);
      pBoxW = cellSize * COLS;
      pBoxH = cellSize * ROWS;
      const activeW = activeCols * cellSize;
      const activeH = activeRows * cellSize;
      const rightMargin = Math.max(vw * 0.05, 32);
      pOriginX = vw - rightMargin - activeW - activeMinCol * cellSize;
      pOriginY = (vh - activeH) * 0.5 - activeMinRow * cellSize;

      const stageLeft = Math.max(24, vw * 0.04);
      const portraitVisualLeft = pOriginX + activeMinCol * cellSize;
      const stageRight = Math.max(stageLeft + 240, portraitVisualLeft - vw * 0.03);
      stageCenterX = (stageLeft + stageRight) * 0.5;
      const stageWidth = stageRight - stageLeft;
      const stageMaxH = vh * 0.80;
      stageCell = Math.max(4.5, Math.min((stageWidth * 0.90) / STAGE_COLS, stageMaxH / STAGE_TOTAL_ROWS));
      const actualStageH = STAGE_TOTAL_ROWS * stageCell;
      stageTop = (vh - actualStageH) * 0.5;
    } else {
      // Mobile / portrait: center the entire vertical stack (Title + Cake + Portrait) horizontally & vertically.
      const stageWidth = Math.max(220, vw - 20);
      stageCenterX = vw * 0.5;
      const stageMaxH = Math.min(vh * 0.37, 295);
      stageCell = Math.max(3.6, Math.min((stageWidth * 0.94) / STAGE_COLS, stageMaxH / STAGE_TOTAL_ROWS));
      const actualStageH = STAGE_TOTAL_ROWS * stageCell;

      const gapBetween = Math.max(12, Math.min(22, vh * 0.022));
      const maxPortH = Math.max(170, vh - actualStageH - gapBetween - 24);
      const maxPortW = vw * 0.88;
      cellSize = Math.min(maxPortW / activeCols, maxPortH / activeRows);
      pBoxW = cellSize * COLS;
      pBoxH = cellSize * ROWS;

      const activeW = activeCols * cellSize;
      const activeH = activeRows * cellSize;
      const totalStackH = actualStageH + gapBetween + activeH;
      const topMargin = Math.max(12, (vh - totalStackH) * 0.5);

      stageTop = topMargin;
      pOriginX = (vw - activeW) * 0.5 - activeMinCol * cellSize;
      pOriginY = topMargin + actualStageH + gapBetween - activeMinRow * cellSize;
    }

    const eyeMidX = pOriginX + faceCenterCol * cellSize;
    const eyeMidY = pOriginY + (EYES.left.cy + EYES.right.cy) * 0.5 * cellSize;
    const fontSize = Math.max(2.3, cellSize * 1.14);
    rebuildGlyphAtlas(fontSize, dpr, getZoomTier(camZoom));

    layout = {
      isWide,
      cellSize,
      pBoxW,
      pBoxH,
      pOriginX,
      pOriginY,
      eyeMidX,
      eyeMidY,
      stageCenterX,
      stageTop,
      stageCell,
      fontSize,
    };
  }

  window.addEventListener('resize', computeLayout);
  window.addEventListener('orientationchange', computeLayout);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', computeLayout);
  }
  computeLayout();

  const activePointers = new Map();
  let prevPinchDist = 0;
  let prevPinchMidX = 0;
  let prevPinchMidY = 0;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;

  function clampCamera(z, px, py) {
    const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
    if (clampedZ <= 1.02) {
      return { z: clampedZ, px: 0, py: 0 };
    }
    const maxPanX = vw * 0.5 * (clampedZ - 0.85);
    const maxPanY = vh * 0.5 * (clampedZ - 0.85);
    return {
      z: clampedZ,
      px: Math.max(-maxPanX, Math.min(maxPanX, px)),
      py: Math.max(-maxPanY, Math.min(maxPanY, py)),
    };
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - vw * 0.5 - camPanX) / camZoom + vw * 0.5,
      y: (sy - vh * 0.5 - camPanY) / camZoom + vh * 0.5,
    };
  }

  function zoomAroundPoint(nextZoom, anchorX, anchorY, nextAnchorX, nextAnchorY) {
    const worldPt = screenToWorld(anchorX, anchorY);
    const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    const rawPanX = nextAnchorX - vw * 0.5 - (worldPt.x - vw * 0.5) * clampedZ;
    const rawPanY = nextAnchorY - vh * 0.5 - (worldPt.y - vh * 0.5) * clampedZ;
    const res = clampCamera(clampedZ, rawPanX, rawPanY);
    camZoom = res.z;
    camPanX = res.px;
    camPanY = res.py;
    animatingCamera = false;

    const neededTier = getZoomTier(camZoom);
    if (layout && neededTier !== atlasZoomTier) {
      rebuildGlyphAtlas(layout.fontSize, dpr, neededTier);
    }
  }

  const pointer = {
    x: vw * 0.5,
    y: vh * 0.5,
    vx: 0,
    vy: 0,
    active: false,
    lastMoveAt: -10,
  };

  let gazeX = 0;
  let gazeY = 0;
  let earWind = 0;
  let earWindVel = 0;
  let flameWind = 0;
  let flameWindVel = 0;

  let blinkPhase = 0;
  let nextBlinkTime = 2.4;
  let doubleBlinkQueued = false;

  function triggerBlink() {
    if (blinkPhase <= 0) {
      blinkPhase = 0.001;
    }
  }

  function handlePointerUpdate(clientX, clientY) {
    const world = screenToWorld(clientX, clientY);
    const dx = world.x - pointer.x;
    const dy = world.y - pointer.y;
    pointer.vx = dx;
    pointer.vy = dy;
    pointer.x = world.x;
    pointer.y = world.y;
    pointer.active = true;
    pointer.lastMoveAt = performance.now() * 0.001;

    if (layout) {
      for (const er of EARRINGS) {
        const ex = layout.pOriginX + er.pivotCol * layout.cellSize;
        const ey = layout.pOriginY + (er.pivotRow + 6) * layout.cellSize;
        if (Math.hypot(pointer.x - ex, pointer.y - ey) < layout.cellSize * 28) {
          earWindVel += Math.max(-0.22, Math.min(0.22, dx * 0.0022));
        }
      }
      const cakeY = layout.stageTop + (CAKE_START_ROW + 4) * layout.stageCell;
      if (Math.hypot(pointer.x - layout.stageCenterX, pointer.y - cakeY) < 170) {
        flameWindVel += Math.max(-0.9, Math.min(0.9, dx * 0.012));
      }
    }
  }

  function getPinchMetrics() {
    const pts = Array.from(activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy),
      midX: (pts[0].x + pts[1].x) * 0.5,
      midY: (pts[0].y + pts[1].y) * 0.5,
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
    }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      const m = getPinchMetrics();
      prevPinchDist = Math.max(10, m.dist);
      prevPinchMidX = m.midX;
      prevPinchMidY = m.midY;
      return;
    }

    if (activePointers.size === 1) {
      const nowMs = performance.now();
      if (nowMs - lastTapTime < 280 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 34) {
        targetZoom = 1.0;
        targetPanX = 0;
        targetPanY = 0;
        animatingCamera = true;
        lastTapTime = 0;
      } else {
        lastTapTime = nowMs;
        lastTapX = e.clientX;
        lastTapY = e.clientY;
      }
      handlePointerUpdate(e.clientX, e.clientY);
      triggerBlink();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      const prev = activePointers.get(e.pointerId);
      const moveDx = e.clientX - prev.x;
      const moveDy = e.clientY - prev.y;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size >= 2) {
        const m = getPinchMetrics();
        if (prevPinchDist > 8) {
          zoomAroundPoint(camZoom * (m.dist / prevPinchDist), prevPinchMidX, prevPinchMidY, m.midX, m.midY);
        }
        prevPinchDist = Math.max(10, m.dist);
        prevPinchMidX = m.midX;
        prevPinchMidY = m.midY;
        return;
      }

      if (activePointers.size === 1 && camZoom > 1.06) {
        const res = clampCamera(camZoom, camPanX + moveDx, camPanY + moveDy);
        camPanX = res.px;
        camPanY = res.py;
      }
    }
    handlePointerUpdate(e.clientX, e.clientY);
  });

  function releasePointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 2) {
      const m = getPinchMetrics();
      prevPinchDist = Math.max(10, m.dist);
      prevPinchMidX = m.midX;
      prevPinchMidY = m.midY;
    } else if (activePointers.size === 0 && e.pointerType !== 'mouse') {
      pointer.active = false;
    }
  }

  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') {
      pointer.active = false;
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0018);
      zoomAroundPoint(camZoom * factor, e.clientX, e.clientY, e.clientX, e.clientY);
    },
    { passive: false }
  );

  function evaluateEyeCell(eye, c, r, ell, gX, gY, openFactor) {
    const arch = 1.0 - Math.min(1.0, ((c - eye.cx) / eye.rx) ** 2) * 0.65;
    const openHalfH = eye.ry * openFactor * arch;
    const lidLineY = eye.cy - openHalfH + (1.0 - openFactor) * eye.ry * 0.25;
    const lowerLidY = eye.cy + eye.ry * (0.35 + 0.65 * openFactor) * arch;

    if (r < lidLineY || r > lowerLidY || openFactor < 0.08) {
      const distToCrease = Math.abs(r - (openFactor < 0.08 ? eye.cy + eye.ry * 0.2 : lidLineY));
      if (distToCrease < 0.68) {
        return 0.06;
      }
      return eye.eyelidTone * 0.88;
    }

    const effectiveShiftX = Math.max(eye.maxShiftX, eye.rx * 0.62);
    const effectiveShiftY = Math.max(eye.maxShiftY, eye.ry * 0.42);
    const irisCx = eye.cx + gX * effectiveShiftX;
    const irisCy = eye.cy + gY * effectiveShiftY;
    const dIris = Math.hypot(c - irisCx, (r - irisCy) * 1.02);

    const topShadow = Math.max(0.72, Math.min(1.0, (r - lidLineY) / (eye.ry * 0.55) + 0.55));
    let val = 0.94 * topShadow;

    if (dIris < eye.irisR * 1.06) {
      if (dIris < eye.irisR * 0.46) {
        val = 0.03;
      } else if (dIris < eye.irisR * 0.90) {
        val = 0.14 + 0.06 * Math.sin(Math.atan2(r - irisCy, c - irisCx) * 10.0);
      } else {
        val = 0.07;
      }

      const glintDist = Math.hypot(c - (irisCx - eye.irisR * 0.28), r - (irisCy - eye.irisR * 0.30));
      if (glintDist < eye.irisR * 0.30) {
        val = 1.0;
      }
    }

    if (ell > 0.86) {
      const blend = Math.min(1.0, (ell - 0.86) / 0.42);
      const base = GRID[Math.round(r) * COLS + Math.round(c)] / 255.0;
      val = val * (1.0 - blend) + base * blend;
    }
    return val;
  }

  function drawNidhiCandleFlame(x, y, sc, t, idx, windOffset, ignite) {
    // 100% Nidhi-letter waving flame in authentic original candle-light colors.
    const wave1 = Math.sin(t * 5.2 + idx * 1.37);
    const wave2 = Math.sin(t * 9.4 + idx * 2.51) * 0.45;
    const wave3 = Math.cos(t * 14.1 + idx * 0.89) * 0.22;
    const sway = (wave1 + wave2 + wave3) * (0.48 * sc) + windOffset * (1.6 * sc);
    const stretch = 1.0 + 0.12 * Math.sin(t * 11.7 + idx * 1.9);

    // Warm radial candle glow halo behind the Nidhi flame glyphs.
    const glowR = 5.4 * sc * ignite * (0.95 + 0.08 * wave1);
    const glow = ctx.createRadialGradient(x + sway * 0.4, y - 2.3 * sc, 0.5, x, y - 2.2 * sc, glowR);
    glow.addColorStop(0.0, 'rgba(255, 205, 95, 0.34)');
    glow.addColorStop(0.38, 'rgba(255, 138, 34, 0.16)');
    glow.addColorStop(0.75, 'rgba(255, 72, 10, 0.04)');
    glow.addColorStop(1.0, 'rgba(255, 50, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x + sway * 0.35, y - 2.2 * sc, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Vertical flame tiers rendered strictly from N, i, d, h, i characters.
    const rows = [
      { dy: 0.25, offsets: [0], color: 'rgba(180, 215, 255, 0.92)', size: 0.95 },
      { dy: 1.05, offsets: [-0.36, 0.36], color: 'rgba(255, 250, 222, 0.98)', size: 1.08 },
      { dy: 1.85, offsets: [-0.42, 0.42], color: 'rgba(255, 224, 120, 0.96)', size: 1.08 },
      { dy: 2.65, offsets: [-0.28, 0.28], color: 'rgba(255, 174, 48, 0.95)', size: 1.02 },
      { dy: 3.45, offsets: [0], color: 'rgba(255, 112, 22, 0.92)', size: 0.96 },
      { dy: 4.20, offsets: [0], color: 'rgba(255, 62, 5, 0.82)', size: 0.82 },
    ];

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cycleTick = Math.floor(t * 7 + idx * 3);

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const frac = rIdx / (rows.length - 1);
      const rowSway = sway * (frac * frac * 1.45 + 0.12);
      const gy = y - row.dy * sc * stretch * ignite;
      const fSize = Math.max(4, sc * 1.06 * row.size * ignite);
      ctx.font = `800 ${fSize.toFixed(2)}px "Consolas", "Courier New", monospace`;
      ctx.fillStyle = row.color;

      for (let oi = 0; oi < row.offsets.length; oi++) {
        const ch = LETTERS[(cycleTick + rIdx + oi) % LETTERS.length];
        const gx = x + row.offsets[oi] * sc * ignite + rowSway;
        ctx.fillText(ch, gx, gy);
      }
    }
  }

  function drawBirthdayStage(t, dt) {
    const cx = layout.stageCenterX;
    const sc = layout.stageCell;
    const top = layout.stageTop;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 1. 100% Nidhi-letter ASCII Banner ("HAPPY" / "BIRTHDAY" / "NIDHI") falling from top.
    for (let i = 0; i < titleCells.length; i++) {
      const tc = titleCells[i];
      const p = Math.max(0.0, Math.min(1.0, (t - tc.delay) / tc.duration));
      if (p <= 0.005) continue;
      const ease = 1.0 - (1.0 - p) ** 3;
      const targetX = cx + tc.cx * sc;
      const targetY = top + tc.cy * sc;
      const drawY = tc.startY + (targetY - tc.startY) * ease;
      if (drawY < -sc * 2) continue;

      const shimmer = 0.93 + 0.07 * Math.sin(t * 2.2 + tc.seed * 6.28);
      const alpha = tc.lum * shimmer * Math.min(1.0, p * 1.5);
      const drawChar = p < 0.93 ? LETTERS[(Math.floor(t * 11 + tc.seed * 5) + i) % LETTERS.length] : tc.ch;
      const fSize = Math.max(4, sc * 1.12 * tc.scale);

      ctx.font = `800 ${fSize.toFixed(2)}px "Consolas", "Courier New", monospace`;
      if (p < 0.92 && drawY > 0) {
        ctx.fillStyle = `rgba(220, 220, 220, ${(alpha * (1.0 - p) * 0.36).toFixed(3)})`;
        ctx.fillText(LETTERS[(i + 1) % LETTERS.length], targetX, drawY - sc * 1.25);
      }
      const g = Math.round(215 + tc.lum * 40);
      ctx.fillStyle = `rgba(${g}, ${g}, ${g}, ${alpha.toFixed(3)})`;
      ctx.fillText(drawChar, targetX, drawY);
    }

    // 2. 100% Nidhi-letter Monochrome ASCII Birthday Cake falling from top.
    const cakeLeft = cx - (CAKE_COLS * 0.5) * sc;
    const cakeTop = top + CAKE_START_ROW * sc;

    for (let i = 0; i < cakeCells.length; i++) {
      const cc = cakeCells[i];
      const p = Math.max(0.0, Math.min(1.0, (t - cc.delay) / cc.duration));
      if (p <= 0.005) continue;
      const ease = 1.0 - (1.0 - p) ** 3;
      const targetX = cakeLeft + (cc.c + 0.5) * sc;
      const targetY = cakeTop + (cc.r + 0.5) * sc;
      const drawY = cc.startY + (targetY - cc.startY) * ease;
      if (drawY < -sc * 2) continue;

      const shimmer = 0.93 + 0.07 * Math.sin(t * 2.4 + cc.r * 0.6 + cc.c * 0.25);
      const alpha = cc.lum * shimmer * Math.min(1.0, p * 1.5);
      const drawChar = p < 0.93 ? LETTERS[(cc.c + Math.floor(t * 10 + cc.seed * 5)) % LETTERS.length] : cc.ch;

      ctx.font = `${cc.lum > 0.72 ? 800 : 600} ${Math.max(4, sc * 1.12).toFixed(2)}px "Consolas", "Courier New", monospace`;
      if (p < 0.92 && drawY > 0) {
        ctx.fillStyle = `rgba(220, 220, 220, ${(alpha * (1.0 - p) * 0.36).toFixed(3)})`;
        ctx.fillText(LETTERS[(cc.c + 1) % LETTERS.length], targetX, drawY - sc * 1.25);
      }
      const g = Math.round(212 + cc.lum * 43);
      ctx.fillStyle = `rgba(${g}, ${g}, ${g}, ${alpha.toFixed(3)})`;
      ctx.fillText(drawChar, targetX, drawY);
    }

    // 3. 5 Waving Nidhi-letter Candle Flames in original candle-light color.
    const flameIgnite = Math.max(0.0, Math.min(1.0, (t - 1.55) / 0.55));
    const candleAnchors = CANDLE_CENTER_COLS.map((col, idx) => {
      const fx = cakeLeft + (col + 0.5) * sc;
      const fy = cakeTop - 0.3 * sc;
      if (flameIgnite > 0.02) {
        drawNidhiCandleFlame(fx, fy, sc, t, idx, flameWind, flameIgnite);
      }
      return { fx, fy };
    });

    // Subtle rising Nidhi-letter ember sparks in warm gold.
    if (flameIgnite > 0.4) {
      ctx.font = `700 ${Math.max(4, sc * 0.78).toFixed(2)}px "Consolas", "Courier New", monospace`;
      for (const sp of candleSparks) {
        sp.age += dt;
        if (sp.age >= sp.life) {
          sp.age = 0;
          sp.candleIdx = (sp.candleIdx + 1) % candleAnchors.length;
        }
        const p = sp.age / sp.life;
        const anchor = candleAnchors[sp.candleIdx];
        const sx = anchor.fx + (sp.vx + flameWind * 18) * sp.age + Math.sin(t * 6 + sp.candleIdx) * 2.5;
        const sy = anchor.fy - 4.0 * sc - sp.vy * sp.age;
        const sa = (1.0 - p) * (p < 0.2 ? p / 0.2 : 1.0) * 0.78 * flameIgnite;
        ctx.fillStyle = `rgba(255, 195, 85, ${sa.toFixed(3)})`;
        ctx.fillText(sp.ch, sx, sy);
      }
    }

    ctx.restore();
  }

  let lastTime = performance.now() * 0.001;
  const startTime = lastTime;

  function render() {
    const now = performance.now() * 0.001;
    const dt = Math.min(0.05, Math.max(0.001, now - lastTime));
    lastTime = now;
    const t = now - startTime;

    const pointerIdle = !pointer.active || (now - pointer.lastMoveAt) > 3.5;
    const rawGx = !pointerIdle
      ? Math.tanh((pointer.x - layout.eyeMidX) / (vw * 0.28))
      : Math.sin(t * 0.55) * 0.28 + Math.sin(t * 1.15) * 0.08;
    const rawGy = !pointerIdle
      ? Math.tanh((pointer.y - layout.eyeMidY) / (vh * 0.30))
      : Math.cos(t * 0.42) * 0.16;
    const gazeEase = 1.0 - Math.exp(-dt * 11.0);
    gazeX += (rawGx - gazeX) * gazeEase;
    gazeY += (rawGy - gazeY) * gazeEase;

    if (blinkPhase <= 0 && t >= nextBlinkTime) {
      blinkPhase = 0.001;
    }
    let blinkAmount = 0;
    if (blinkPhase > 0) {
      blinkPhase += dt / 0.22;
      if (blinkPhase >= 1.0) {
        blinkPhase = 0;
        if (!doubleBlinkQueued && Math.random() < 0.2) {
          doubleBlinkQueued = true;
          nextBlinkTime = t + 0.12;
        } else {
          doubleBlinkQueued = false;
          nextBlinkTime = t + 2.6 + Math.random() * 3.4;
        }
      } else {
        blinkAmount = blinkPhase < 0.42
          ? Math.sin((blinkPhase / 0.42) * (Math.PI * 0.5))
          : blinkPhase < 0.52
          ? 1.0
          : Math.cos(((blinkPhase - 0.52) / 0.48) * (Math.PI * 0.5));
      }
    }
    const openFactor = Math.max(0.0, 1.0 - blinkAmount);

    earWindVel += (-earWind * 18.0 - earWindVel * 3.4) * dt;
    earWind += earWindVel * dt;
    flameWindVel += (-flameWind * 14.0 - flameWindVel * 4.5) * dt;
    flameWind += flameWindVel * dt;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, vw, vh);

    if (animatingCamera) {
      const camEase = 1.0 - Math.exp(-dt * 12.0);
      camZoom += (targetZoom - camZoom) * camEase;
      camPanX += (targetPanX - camPanX) * camEase;
      camPanY += (targetPanY - camPanY) * camEase;
      if (Math.abs(targetZoom - camZoom) < 0.004 && Math.abs(camPanX) < 0.5 && Math.abs(camPanY) < 0.5) {
        camZoom = targetZoom;
        camPanX = targetPanX;
        camPanY = targetPanY;
        animatingCamera = false;
      }
      const neededTier = getZoomTier(camZoom);
      if (neededTier !== atlasZoomTier) {
        rebuildGlyphAtlas(layout.fontSize, dpr, neededTier);
      }
    }

    ctx.save();
    ctx.translate(vw * 0.5 + camPanX, vh * 0.5 + camPanY);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-vw * 0.5, -vh * 0.5);

    // Subtle floating monochrome Nidhi dust motes.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const m of motes) {
      m.y -= m.speedY * dt;
      m.x += m.drift * dt;
      if (m.y < -0.02) m.y = 1.02;
      if (m.x < -0.02) m.x = 1.02;
      if (m.x > 1.02) m.x = -0.02;
      const mx = m.x * vw;
      const my = m.y * vh;
      const pulse = 0.55 + 0.45 * Math.sin(t * 1.7 + m.phase);
      ctx.font = `400 ${m.size}px "Consolas", "Courier New", monospace`;
      ctx.fillStyle = `rgba(235, 235, 235, ${(m.alpha * pulse).toFixed(3)})`;
      ctx.fillText(m.char, mx, my);
    }

    // Draw 100% Nidhi-letter ASCII title, cake, and waving flames.
    drawBirthdayStage(t, dt);

    // Render Nidhi-letter portrait grid via HiDPI offscreen atlas.
    const cs = layout.cellSize;
    const ox = layout.pOriginX;
    const oy = layout.pOriginY;
    const cursorGridX = (pointer.x - ox) / cs;
    const cursorGridY = (pointer.y - oy) / cs;
    const cursorFresh = pointer.active && (now - pointer.lastMoveAt) < 4.0;
    const breath = 1.0 + 0.03 * Math.sin(t * 1.45);
    const halfSlot = atlasSlotCss * 0.5;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = r * COLS + c;
        let val = GRID[idx] / 255.0;

        const eyeInfo = eyeCellMap.get(idx);
        if (eyeInfo) {
          val = evaluateEyeCell(eyeInfo.eye, c, r, eyeInfo.ell, gazeX, gazeY, openFactor);
        }

        if (val <= 0.028) continue;

        const fallProgress = Math.max(0.0, Math.min(1.0, (t - cellDelay[idx]) / cellDuration[idx]));
        if (fallProgress <= 0.005) continue;

        const easeDrop = 1.0 - (1.0 - fallProgress) ** 3;
        const targetY = oy + (r + 0.5) * cs;
        const startY = cellStartPx[idx];
        const drawY = startY + (targetY - startY) * easeDrop;
        if (drawY < -cs * 2) continue;

        const shimmerWave = Math.sin(c * 0.21 + r * 0.17 + t * 2.1 + cellSeed[idx] * 6.28);
        const isEyeCell = Boolean(eyeInfo);
        val = val * breath * (1.0 + (isEyeCell ? 0.015 : 0.065) * shimmerWave);

        const fallingBoost = fallProgress < 0.96 ? (1.0 - easeDrop) * 0.44 : 0.0;
        const displayVal = Math.min(1.0, val + fallingBoost * (1.0 - val));

        // Keep portrait stable while earrings handle swaying motion cleanly.
        let dispX = 0;
        let dispY = 0;

        let finalVal = displayVal;
        if (cursorFresh && fallProgress > 0.85) {
          const cdx = c - cursorGridX;
          const cdy = r - cursorGridY;
          const dist2 = cdx * cdx + cdy * cdy;
          if (dist2 < 110.0) {
            const dist = Math.sqrt(dist2) + 0.001;
            const influence = 1.0 - dist / 10.5;
            const ripple = influence * influence;
            finalVal = Math.min(1.0, finalVal + ripple * 0.28);
            const push = ripple * 0.65 * cs;
            dispX += (cdx / dist) * push;
            dispY += (cdy / dist) * push;
          }
        }

        const cycleShift = fallProgress < 0.96 ? Math.floor(t * 10 + cellSeed[idx] * 5) : 0;
        let ch = LETTERS[(c + r * 2 + cycleShift) % LETTERS.length];
        if (finalVal < 0.20 && ch === 'N') ch = 'n';

        const compensated = Math.min(1.0, finalVal * (GLYPH_BOOST[ch] || 1.0) * Math.min(1.0, fallProgress * 1.6));
        const weightTier = compensated > 0.72 ? 2 : compensated > 0.34 ? 1 : 0;
        const charIdx = ATLAS_CHAR_INDEX[ch] || 0;
        const drawX = ox + (c + 0.5) * cs + dispX;

        if (fallProgress < 0.94 && drawY > 0) {
          const trailFade = (1.0 - fallProgress) * compensated;
          if (trailFade > 0.05) {
            const trailChar = LETTERS[(c + r * 2 + cycleShift + 1) % LETTERS.length];
            const tIdx = ATLAS_CHAR_INDEX[trailChar] || 0;
            ctx.globalAlpha = trailFade * 0.35;
            ctx.drawImage(
              atlasCanvas,
              tIdx * atlasSlotPx,
              weightTier * atlasSlotPx,
              atlasSlotPx,
              atlasSlotPx,
              drawX - halfSlot,
              drawY - cs * 1.45 - halfSlot,
              atlasSlotCss,
              atlasSlotCss
            );
          }
        }

        ctx.globalAlpha = compensated * (0.84 + 0.16 * compensated);
        ctx.drawImage(
          atlasCanvas,
          charIdx * atlasSlotPx,
          weightTier * atlasSlotPx,
          atlasSlotPx,
          atlasSlotPx,
          drawX - halfSlot,
          drawY + dispY - halfSlot,
          atlasSlotCss,
          atlasSlotCss
        );
      }
    }

    // Render swaying earrings anchored at their earlobe pivots (falling from top in sync with head).
    for (let eIdx = 0; eIdx < EARRINGS.length; eIdx++) {
      const er = EARRINGS[eIdx];
      const baseSway = Math.sin(t * 2.1 + eIdx * 0.55) * 0.14 + Math.sin(t * 3.8 + eIdx) * 0.04;
      const angle = baseSway + earWind * (eIdx === 0 ? 0.65 : 0.45);
      const px = ox + er.pivotCol * cs;
      const py = oy + er.pivotRow * cs;

      for (const cell of er.cells) {
        const [ec, erow, evalLum] = cell;
        const eIdxCell = erow * COLS + ec;
        const fallP = Math.max(0.0, Math.min(1.0, (t - cellDelay[eIdxCell]) / cellDuration[eIdxCell]));
        if (fallP <= 0.005) continue;
        const easeDrop = 1.0 - (1.0 - fallP) ** 3;
        const targetCellY = oy + (erow + 0.5) * cs;
        const fallOffsetY = (cellStartPx[eIdxCell] - targetCellY) * (1.0 - easeDrop);

        const dx = (ec + 0.5) * cs - er.pivotCol * cs;
        const dy = (erow + 0.5) * cs - er.pivotRow * cs;
        const tierFactor = Math.max(0.0, dy / (cs * 13.0));
        const localAngle = angle * (0.72 + 0.55 * tierFactor) * easeDrop;
        const cosA = Math.cos(localAngle);
        const sinA = Math.sin(localAngle);
        const rx = px + dx * cosA - dy * sinA;
        const ry = py + dx * sinA + dy * cosA + fallOffsetY;

        const ch = LETTERS[(ec + erow * 2) % LETTERS.length];
        const charIdx = ATLAS_CHAR_INDEX[ch] || 0;
        const sparkle = 0.92 + 0.08 * Math.sin(t * 3.8 + ec + erow);
        ctx.globalAlpha = Math.min(1.0, evalLum * sparkle * Math.min(1.0, fallP * 1.5));
        ctx.drawImage(
          atlasCanvas,
          charIdx * atlasSlotPx,
          2 * atlasSlotPx,
          atlasSlotPx,
          atlasSlotPx,
          rx - halfSlot,
          ry - halfSlot,
          atlasSlotCss,
          atlasSlotCss
        );
      }
    }

    ctx.globalAlpha = 1.0;
    ctx.restore();

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
})();
