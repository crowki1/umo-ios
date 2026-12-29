/* UmoGifPlayer — маленький самодостаточный плеер GIF на canvas.
   Нужно для того, чтобы анимированный фон можно было приостановить и
   изменять скорость: обычный <img> с GIF такого не умеет.

   conf: {
     image: 'data:image/gif;base64,...',
     target: 'id canvas' (необязательно — иначе создаётся #umo-site-bg),
     speed: 1, paused: false, dim: 0, maxDimension: 1600
   }
   Возвращает контроллер { pause, play, setSpeed, destroy, frames }.
   Функция полностью самодостаточна — её можно передать строкой в webview. */
window.UmoGifPlayer = function UmoGifPlayer(conf) {
  function decode(dataUrl, maxDimension) {
    var raw = atob(String(dataUrl || '').split(',')[1] || '');
    var b = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i);
    var p = 0;
    function u16() { var v = b[p] | (b[p + 1] << 8); p += 2; return v; }
    p = 6; // GIF87a / GIF89a
    var W = u16(), H = u16(), packed = b[p++];
    // Декодируем сразу в уменьшенный canvas, чтобы не держать огромные ImageData.
    var scale = Math.min(1, maxDimension / Math.max(W, H));
    var outW = Math.max(1, Math.round(W * scale));
    var outH = Math.max(1, Math.round(H * scale));
    function mapX(v) { return Math.min(outW, Math.max(0, Math.round(v * scale))); }
    function mapY(v) { return Math.min(outH, Math.max(0, Math.round(v * scale))); }
    p += 2; // bg color, aspect
    var global = null;
    if (packed & 0x80) {
      var gs = 3 * Math.pow(2, (packed & 7) + 1);
      global = b.slice(p, p + gs); p += gs;
    }
    var frames = [], gce = null;

    function lzw(data, minCode, maxLen) {
      var clear = 1 << minCode, end = clear + 1;
      var size = minCode + 1, dict = [], next = end + 1, bit = 0, prev = null;
      var out = new Uint8Array(maxLen), outLen = 0;
      function reset() {
        dict = []; for (var i = 0; i < clear; i++) dict[i] = [i];
        next = end + 1; size = minCode + 1; prev = null;
      }
      function read() {
        var val = 0;
        for (var k = 0; k < size; k++) {
          var byte = data[bit >> 3];
          if (byte === undefined) return -1;
          val |= ((byte >> (bit & 7)) & 1) << k;
          bit++;
        }
        return val;
      }
      reset();
      while (true) {
        var code = read();
        if (code === clear) { reset(); continue; }
        if (code < 0 || code === end) break;
        var entry;
        if (code < next && dict[code]) entry = dict[code];
        else if (code === next && prev) entry = prev.concat([prev[0]]);
        else break;
        for (var j = 0; j < entry.length && outLen < maxLen; j++) out[outLen++] = entry[j];
        if (prev) {
          dict[next++] = prev.concat([entry[0]]);
          if (next === (1 << size) && size < 12) size++;
        }
        prev = entry;
      }
      return out.subarray(0, outLen);
    }

    while (p < b.length) {
      var mark = b[p++];
      if (mark === 0x3B) break; // trailer
      if (mark === 0x21) {
        var label = b[p++], sub = [];
        while (p < b.length) {
          var n = b[p++];
          if (n === 0) break;
          for (var q = 0; q < n; q++) sub.push(b[p++]);
        }
        if (label === 0xF9 && sub.length >= 4) {
          var delay = (sub[1] | (sub[2] << 8)) * 10;
          gce = {
            disposal: (sub[0] >> 2) & 7,
            delay: delay > 10 ? delay : 100,
            transparent: (sub[0] & 1) ? sub[3] : -1
          };
        }
        continue;
      }
      if (mark === 0x2C) {
        var left = u16(), top = u16(), fw = u16(), fh = u16(), ip = b[p++];
        var pal = global;
        if (ip & 0x80) {
          var ls = 3 * Math.pow(2, (ip & 7) + 1);
          pal = b.slice(p, p + ls); p += ls;
        }
        var minCode = b[p++], blocks = [];
        while (p < b.length) {
          var m = b[p++];
          if (m === 0) break;
          for (var z = 0; z < m; z++) blocks.push(b[p++]);
        }
        var idx = lzw(blocks, minCode, fw * fh);
        // Координаты кадра переводим в масштабированное пространство canvas.
        var fx0 = mapX(left), fy0 = mapY(top);
        var dw = Math.max(1, mapX(left + fw) - fx0);
        var dh = Math.max(1, mapY(top + fh) - fy0);
        var tmp = document.createElement('canvas');
        tmp.width = dw; tmp.height = dh;
        var tc = tmp.getContext('2d');
        var imgData = tc.createImageData(dw, dh);
        var transparent = gce ? gce.transparent : -1;
        for (var y = 0; y < dh; y++) {
          var sy = scale < 1 ? Math.min(fh - 1, Math.floor((y + 0.5) * fh / dh)) : y;
          var srcRow = sy * fw;
          for (var x = 0; x < dw; x++) {
            var sx = scale < 1 ? Math.min(fw - 1, Math.floor((x + 0.5) * fw / dw)) : x;
            var si = srcRow + sx;
            if (si < 0 || si >= idx.length) continue;
            var c = idx[si];
            if (c === transparent) continue;
            var o = c * 3;
            var to = (y * dw + x) * 4;
            imgData.data[to] = pal[o] || 0;
            imgData.data[to + 1] = pal[o + 1] || 0;
            imgData.data[to + 2] = pal[o + 2] || 0;
            imgData.data[to + 3] = 255;
          }
        }
        tc.putImageData(imgData, 0, 0);
        frames.push({
          canvas: tmp, left: fx0, top: fy0, width: dw, height: dh,
          delay: gce ? gce.delay : 100,
          disposal: gce ? gce.disposal : 0
        });
        gce = null;
        continue;
      }
    }
    if (!frames.length) throw new Error('GIF: нет кадров');
    return { width: outW, height: outH, frames: frames };
  }

  var maxDim = Math.max(1, Number(conf.maxDimension) || 1600);
  var gif = decode(conf.image, maxDim);
  var canvas;
  if (conf.canvas) {
    canvas = conf.canvas;
  } else if (conf.target) {
    canvas = document.getElementById(conf.target);
    if (!canvas) throw new Error('GIF: target canvas не найден');
  } else {
    var old = document.getElementById('umo-site-bg');
    if (old) old.remove();
    canvas = document.createElement('canvas');
    canvas.id = 'umo-site-bg';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
  }
  canvas.width = gif.width;
  canvas.height = gif.height;
  var ctx = canvas.getContext('2d');
  var backup = document.createElement('canvas');
  backup.width = gif.width; backup.height = gif.height;
  var bctx = backup.getContext('2d');

  var speed = Number(conf.speed) || 1;
  var paused = !!conf.paused;
  var index = 0, acc = 0, last = 0, stopped = false;
  var prevFrame = null, prevDisposal = 0;
  var rafId = 0, resumeTimer = 0, observer = null;
  var ioIntersecting = false, drawn = false;
  var hasIO = typeof IntersectionObserver !== 'undefined';

  function drawFrame() {
    if (!gif || !ctx) return;
    var f = gif.frames[index];
    if (!f || !f.canvas) return;
    // Восстанавливаем состояние, которое требовал предыдущий кадр.
    if (prevDisposal === 3) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(backup, 0, 0);
    } else if (prevDisposal === 2 && prevFrame) {
      ctx.clearRect(prevFrame.left, prevFrame.top, prevFrame.width, prevFrame.height);
    }
    if (f.disposal === 3) {
      bctx.clearRect(0, 0, backup.width, backup.height);
      bctx.drawImage(canvas, 0, 0);
    }
    ctx.drawImage(f.canvas, f.left, f.top);
    prevFrame = f;
    prevDisposal = f.disposal;
    drawn = true;
  }

  // Рисуем только когда документ виден и canvas пересекает viewport.
  function inViewport() {
    if (!canvas || !canvas.getBoundingClientRect) return true;
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    var vh = window.innerHeight || 0, vw = window.innerWidth || 0;
    return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  }

  function canRender() {
    if (stopped || document.hidden || !gif || !gif.frames.length) return false;
    return hasIO ? ioIntersecting : inViewport();
  }

  function schedule() {
    if (stopped) return;
    if (canRender()) {
      if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = 0; }
      if (!drawn) drawFrame(); // первый кадр — тоже только когда видно
      if (!paused && gif.frames.length > 1 && !rafId) {
        var delay = Math.max(0, (gif.frames[index].delay - acc) / speed - 10);
        if (!last) last = performance.now();
        resumeTimer = setTimeout(function () {
          resumeTimer = 0;
          if (!stopped && !paused) rafId = requestAnimationFrame(loop);
        }, Math.max(conf.minFrameMs || 0, delay));
      }
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      last = 0; // после возврата не "догоняем" пропущенные кадры
      if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = 0; }
      if (!hasIO && !document.hidden && !paused) {
        // Один таймер проверки, пока скрыто — без отрисовки кадров.
        resumeTimer = setTimeout(function () {
          resumeTimer = 0;
          schedule();
        }, 700);
      }
    }
  }

  function loop(now) {
    rafId = 0;
    if (stopped || !canRender()) { schedule(); return; }
    if (!last) last = now;
    var dt = now - last;
    last = now;
    if (!paused) {
      acc += dt * speed;
      var guard = 0;
      var f = gif.frames[index];
      while (f && acc >= f.delay && guard++ < 12) {
        acc -= f.delay;
        index = (index + 1) % gif.frames.length;
        drawFrame();
        f = gif.frames[index];
      }
    }
    schedule();
  }

  var visibilityHandler = function () { last = 0; schedule(); };
  document.addEventListener('visibilitychange', visibilityHandler);
  if (hasIO) {
    observer = new IntersectionObserver(function (entries) {
      var e = entries[entries.length - 1];
      ioIntersecting = !!(e && e.isIntersecting);
      last = 0;
      schedule();
    });
    observer.observe(canvas);
  }
  schedule();

  var ctrl = {
    frames: gif.frames.length,
    pause: function () { paused = true; schedule(); },
    play: function () { paused = false; last = 0; schedule(); },
    toggle: function () { paused = !paused; last = 0; schedule(); return paused; },
    setSpeed: function (v) { speed = Math.max(0.1, Math.min(8, Number(v) || 1)); schedule(); },
    getSpeed: function () { return speed; },
    isPaused: function () { return paused; },
    destroy: function () {
      stopped = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = 0; }
      if (observer) { observer.disconnect(); observer = null; }
      document.removeEventListener('visibilitychange', visibilityHandler);
      if (gif) { gif.frames.length = 0; gif = null; }
      ctx = null; bctx = null; backup = null; prevFrame = null;
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas = null;
      if (window.__umoGifCtrl === ctrl) delete window.__umoGifCtrl;
    }
  };
  window.__umoGifCtrl = ctrl;
  return ctrl;
};
