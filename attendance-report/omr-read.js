// 종이 OMR 사진 읽기 — 학생이 펜으로 칠한 답안지를 찍으면 고른 번호를 읽어 줍니다.
//   AI 를 부르지 않고 브라우저 안에서 계산합니다 (요금 없음 · 사진이 서버로 가지 않음).
//
//   방법: ① 답안지 네 모서리의 검은 네모를 찾는다 → ② 그 네 점으로 사진을 반듯하게 편다
//         → ③ 칸마다 얼마나 까맣게 칠했는지 재서 가장 진한 칸을 답으로 본다.
//   칸의 위치는 따로 적어 두지 않고, 인쇄한 것과 같은 omr.html 을 숨겨서 띄워 재 옵니다
//   (그래서 답안지 모양을 바꿔도 여기를 고칠 필요가 없습니다).
//   ★ 시험의 문항 수 · 선택지 수 · 서술형 개수를 바꾸면 칸 위치가 달라집니다. 답안지를 다시 뽑아야 합니다.
//
//   쓰는 곳: exams.html 결과 화면의 「📷 사진」.   window.OmrRead.geometry(시험id) · window.OmrRead.read(파일, geometry)
//   바꾸고 싶으면: 칠했다고 보는 기준 = FILLED / MAYBE
(function () {
  var FILLED = 0.45;   // 칸 안의 이만큼 이상이 어두우면 '칠함'
  var MAYBE = 0.28;    // 이 사이는 '흐리게 칠함' — 답으로 읽되 확인하라고 알려 줍니다
  var cache = {};

  // ── 칸 위치: omr.html 을 화면 밖에 띄워서 잰다 (단위 = 종이 가로를 1 로 본 비율) ──
  function geometry(examId) {
    if (cache[examId]) return cache[examId];
    return (cache[examId] = new Promise(function (ok, no) {
      var f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
      f.style.cssText = 'position:absolute;left:-9999px;top:0;width:900px;height:1400px;visibility:hidden;border:0';
      var tries = 0;
      var fail = function (m) { f.remove(); delete cache[examId]; no(new Error(m)); };
      f.onload = function check() {
        var doc = f.contentDocument, sheet = doc && doc.querySelector('.sheet');
        if (!sheet) {
          if (doc && doc.querySelector('.err')) return fail('답안지를 불러오지 못했어요. 시험 목록을 새로 고쳐 주세요.');
          return ++tries > 60 ? fail('답안지를 불러오지 못했어요.') : setTimeout(check, 100);
        }
        var s = sheet.getBoundingClientRect(), W = s.width;
        var at = function (el) { var r = el.getBoundingClientRect(); return { x: (r.left + r.width / 2 - s.left) / W, y: (r.top + r.height / 2 - s.top) / W, rx: r.width / 2 / W, ry: r.height / 2 / W }; };
        var mark = function (c) { return at(sheet.querySelector('.mark.' + c)); };
        var g = {
          marks: [mark('tl'), mark('tr'), mark('br'), mark('bl')],
          bars: Array.prototype.map.call(sheet.querySelectorAll('.col .th'), at),
          code: Array.prototype.map.call(sheet.querySelectorAll('.code s'), function (c) { var o = at(c); o.on = c.className === 'on'; return o; }),
          rows: Array.prototype.map.call(sheet.querySelectorAll('.row'), function (row) {
            return { no: Number(row.querySelector('b').textContent), bubbles: Array.prototype.map.call(row.querySelectorAll('i'), at) };
          }),
        };
        f.remove(); ok(g);
      };
      f.src = '/omr.html?id=' + encodeURIComponent(examId);
      document.body.appendChild(f);
    }));
  }

  function loadImage(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); ok(img); };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('사진으로 열 수 없는 파일이에요. JPG·PNG 로 올려 주세요.')); };
      img.src = url;
    });
  }
  // 사진을 긴 쪽 maxSide 로 줄여 밝기(0~255)만 남긴다
  function gray(img, maxSide) {
    var k = Math.min(1, maxSide / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h);
    var d = ctx.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;
    return { w: w, h: h, g: g };
  }

  // ── ① 검은 네모 찾기: 주변보다 훨씬 어두운 점을 모아 덩어리로 묶고, 네모 모양인 것만 남긴다 ──
  function findMarks(im) {
    var w = im.w, h = im.h, g = im.g, S = Math.max(w, h), r = Math.round(S / 16);
    var sum = new Float64Array((w + 1) * (h + 1));
    for (var y = 0; y < h; y++) { var line = 0; for (var x = 0; x < w; x++) { line += g[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + line; } }
    var dark = new Uint8Array(w * h);
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        var mean = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        if (g[y * w + x] < mean * 0.6 && g[y * w + x] < 130) dark[y * w + x] = 1;
      }
    }
    var blobs = [], stack = [], lo = S * 0.008, hi = S * 0.075;
    for (var p = 0; p < dark.length; p++) {
      if (dark[p] !== 1) continue;
      var area = 0, sx = 0, sy = 0, minx = w, maxx = 0, miny = h, maxy = 0;
      stack.push(p); dark[p] = 2;
      while (stack.length) {
        var q = stack.pop(), qx = q % w, qy = (q - qx) / w;
        area++; sx += qx; sy += qy;
        if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
        if (qx > 0 && dark[q - 1] === 1) { dark[q - 1] = 2; stack.push(q - 1); }
        if (qx < w - 1 && dark[q + 1] === 1) { dark[q + 1] = 2; stack.push(q + 1); }
        if (qy > 0 && dark[q - w] === 1) { dark[q - w] = 2; stack.push(q - w); }
        if (qy < h - 1 && dark[q + w] === 1) { dark[q + w] = 2; stack.push(q + w); }
      }
      var bw = maxx - minx + 1, bh = maxy - miny + 1;
      if (bw < lo || bh < lo || bw > hi || bh > hi) continue;
      if (bw / bh < 0.6 || bw / bh > 1.7 || area / (bw * bh) < 0.62) continue;
      blobs.push({ x: sx / area, y: sy / area, area: area });
    }
    if (blobs.length < 4) return null;
    // 사진의 네 구석에서 각각 가장 가까운 네모
    var corners = [[0, 0], [w, 0], [w, h], [0, h]], picked = [];
    for (var c = 0; c < 4; c++) {
      var best = null, bd = Infinity;
      blobs.forEach(function (b) { var d = Math.hypot(b.x - corners[c][0], b.y - corners[c][1]); if (d < bd) { bd = d; best = b; } });
      if (picked.indexOf(best) >= 0) return null;
      picked.push(best);
    }
    var areas = picked.map(function (b) { return b.area; });
    if (Math.max.apply(null, areas) / Math.min.apply(null, areas) > 5) return null;
    return picked;
  }

  // ── ② 네 점 → 사진을 펴는 식 (종이 위의 점 → 사진 위의 점) ──
  function homography(src, dst) {
    var A = [], i, j, k;
    for (i = 0; i < 4; i++) {
      var x = src[i].x, y = src[i].y, u = dst[i].x, v = dst[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (i = 0; i < 8; i++) {
      var piv = i;
      for (j = i + 1; j < 8; j++) if (Math.abs(A[j][i]) > Math.abs(A[piv][i])) piv = j;
      if (Math.abs(A[piv][i]) < 1e-12) return null;
      var t = A[i]; A[i] = A[piv]; A[piv] = t;
      for (j = 0; j < 8; j++) {
        if (j === i) continue;
        var f = A[j][i] / A[i][i];
        for (k = i; k < 9; k++) A[j][k] -= f * A[i][k];
      }
    }
    var m = A.map(function (row, n) { return row[8] / row[n]; });
    return function (x, y) { var d = m[6] * x + m[7] * y + 1; return { x: (m[0] * x + m[1] * y + m[2]) / d, y: (m[3] * x + m[4] * y + m[5]) / d }; };
  }

  // ── ③ 읽기 ──
  async function read(file, geo) {
    var img = await loadImage(file);
    var small = gray(img, 1000), big = gray(img, 2200), up = big.w / small.w;
    var marks = findMarks(small);
    if (!marks) throw new Error('답안지 네 모서리의 검은 네모를 찾지 못했어요. 네 모서리가 모두 보이게, 그림자 없이 위에서 반듯하게 찍어 주세요.');
    var pts = marks.map(function (b) { return { x: b.x * up, y: b.y * up }; });
    var px = function (H, x, y) { var p = H(x, y), ix = Math.round(p.x), iy = Math.round(p.y); return ix < 0 || iy < 0 || ix >= big.w || iy >= big.h ? 255 : big.g[iy * big.w + ix]; };
    // 답안지가 거꾸로·옆으로 찍혔을 수 있습니다. 네 방향을 다 대 보고, 「문번/답 란」 띠가 제자리에 어둡게 보이는 방향을 고릅니다.
    var bestH = null, bestScore = -Infinity;
    for (var rot = 0; rot < 4; rot++) {
      var H = homography(geo.marks, [0, 1, 2, 3].map(function (i) { return pts[(i + rot) % 4]; }));
      if (!H) continue;
      var inBar = 0, above = 0, n = 0;
      geo.bars.forEach(function (b) {
        for (var t = -0.8; t <= 0.8; t += 0.2) { inBar += px(H, b.x + b.rx * t, b.y); above += px(H, b.x + b.rx * t, b.y - b.ry * 2.6); n++; }
      });
      var score = (above - inBar) / n;
      if (score > bestScore) { bestScore = score; bestH = H; }
    }
    if (!bestH || bestScore < 45) throw new Error('이 시험의 답안지가 아니거나 사진이 많이 흐려요. 문항 수를 바꾼 뒤라면 답안지를 다시 뽑아야 합니다. 밝은 곳에서 다시 찍어 주세요.');

    // 맨 위 표식이 이 시험의 것과 같은지 봅니다 (다른 시험의 답안지 · 문항 수를 바꾸기 전에 뽑은 답안지를 걸러 냄)
    var cells = geo.code.map(function (c) { var t = 0; for (var k = -1; k <= 1; k++) t += px(bestH, c.x + c.rx * 0.5 * k, c.y); return t / 3; });
    var lo = Math.min.apply(null, cells), hi = Math.max.apply(null, cells), miss = 0;
    geo.code.forEach(function (c, i) { if ((cells[i] < (lo + hi) / 2) !== c.on) miss++; });
    if (hi - lo < 40 || miss > 1) throw new Error('다른 시험의 답안지로 보입니다. 시험을 고친 뒤라면(문항 수 · 서술형 개수) 답안지를 다시 뽑아야 합니다. 맨 위의 검은 띠까지 또렷하게 나오도록 찍어 주세요.');

    var answers = [], unsure = [], multi = [], blank = [];
    geo.rows.forEach(function (row) {
      var all = [], per = row.bubbles.map(function (b) {
        var v = [];
        for (var dy = -0.72; dy <= 0.721; dy += 0.12) for (var dx = -0.72; dx <= 0.721; dx += 0.18) {
          if (dx * dx + dy * dy > 0.56) continue;
          var gv = px(bestH, b.x + b.rx * dx, b.y + b.ry * dy); v.push(gv); all.push(gv);
        }
        return v;
      });
      // 이 줄의 종이 밝기 = 밝은 쪽 값. 그보다 뚜렷이 어두운 점의 비율이 '칠한 정도'.
      all.sort(function (a, b) { return a - b; });
      var white = all[Math.floor(all.length * 0.9)], cut = white * 0.74;
      var fill = per.map(function (v) { return v.filter(function (x) { return x < cut; }).length / v.length; });
      var order = fill.map(function (f, i) { return i; }).sort(function (a, b) { return fill[b] - fill[a]; });
      var top = fill[order[0]], second = fill[order[1]] || 0, ans = 0;
      if (top >= FILLED && second >= FILLED) multi.push(row.no);
      else if (top >= FILLED) ans = order[0] + 1;
      else if (top >= MAYBE && top - second >= 0.15) { ans = order[0] + 1; unsure.push(row.no); }
      else blank.push(row.no);
      answers[row.no - 1] = ans;
    });
    for (var i = 0; i < answers.length; i++) if (!answers[i]) answers[i] = 0;
    return { answers: answers, unsure: unsure, multi: multi, blank: blank };
  }

  window.OmrRead = { geometry: geometry, read: read };
})();
