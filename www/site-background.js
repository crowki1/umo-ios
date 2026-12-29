// Runs in a separate world in the top-level guest. Keep the wallpaper
// pixels and animation controller out of the site's JavaScript environment.
window.umoApplyBackground = function (origin, config) {
  if (location.origin !== origin || !document.body) return;
  window.umoRemoveBackground?.();
  if (!config) return;
  const root = document.documentElement;
  const host = location.hostname;
  const mode = ['youtube', 'github', 'soundcloud', 'pinterest', 'chatgpt', 'openai']
    .find(site => new RegExp('(^|\\.)' + site + (site === 'pinterest' ? '\\.' : '\\.com$')).test(host));
  const style = new CSSStyleSheet();
  style.replaceSync(config.css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
  root.dataset.umoBg = mode === 'openai' ? 'chatgpt' : mode || 'generic';
  root.style.setProperty('--umo-wblur', config.blur + 'px');
  let layer, player, effects, animation, resize, lastDraw = 0, onVisibility;
  const mediaEvents = ['playing', 'pause', 'ended', 'emptied', 'enterpictureinpicture', 'leavepictureinpicture'];
  function updatePlayback() {
    const playing = [...document.querySelectorAll('video')].some(video =>
      video !== document.pictureInPictureElement && !video.paused && !video.ended &&
      video.clientWidth >= 320 && video.clientHeight >= 160);
    if (playing === root.hasAttribute('data-umo-playing')) return;
    root.toggleAttribute('data-umo-playing', playing);
    if (!config.paused) playing ? player?.pause() : player?.play();
    onVisibility?.();
  }
  for (const event of mediaEvents) document.addEventListener(event, updatePlayback, true);
  window.umoRemoveBackground = () => {
    for (const event of mediaEvents) document.removeEventListener(event, updatePlayback, true);
    root.removeAttribute('data-umo-playing');
    player?.destroy();
    layer?.remove();
    effects?.remove();
    if (animation) cancelAnimationFrame(animation);
    if (resize) window.removeEventListener('resize', resize);
    if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== style);
    delete root.dataset.umoBg;
    root.style.removeProperty('--umo-wblur');
    delete window.umoRemoveBackground;
  };

  if (config.image) {
    layer = document.createElement('div');
    layer.id = 'umo-site-bg';
    layer.setAttribute('aria-hidden', 'true');
    const shadow = layer.attachShadow({ mode: 'closed' });
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
    if (config.dim) {
      layer.style.backgroundColor = '#000';
      canvas.style.opacity = String(1 - config.dim / 100);
    }
    shadow.append(canvas);
    document.body.prepend(layer);
    if (config.anim) {
      try { player = window.UmoGifPlayer({ ...config, canvas, minFrameMs: 34 }); } catch { /* use a still frame */ }
    }
    if (!player) {
      const binary = atob(config.image.slice(config.image.indexOf(',') + 1));
      const data = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
      createImageBitmap(new Blob([data])).then(bitmap => {
        if (layer.isConnected) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d').drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      }).catch(() => layer.remove());
    }
  }

  updatePlayback();
  if (config.fx === 'none') return;
  effects = document.createElement('canvas');
  effects.setAttribute('aria-hidden', 'true');
  effects.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483645';
  document.body.append(effects);
  const ctx = effects.getContext('2d');
  resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    effects.width = innerWidth * dpr;
    effects.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);
  const leaves = config.fx === 'autumn', stars = config.fx === 'stars';
  const colors = ['#d9772b', '#c2551f', '#e0a83a', '#b3402a', '#d18a2f'];
  const particles = Array.from({ length: leaves ? 20 : stars ? 72 : 44 }, () => ({
    x: Math.random(), y: Math.random(), seed: Math.random() * 6.28, speed: 0.4 + Math.random() * 1.4,
    size: leaves ? 5 + Math.random() * 7 : stars ? 0.6 + Math.random() * 1.8 : 1 + Math.random() * 2.6,
    color: leaves ? colors[Math.floor(Math.random() * colors.length)] : '#fff',
  }));
  function draw(time) {
    animation = 0;
    if (!effects.isConnected) return;
    if (document.hidden || root.hasAttribute('data-umo-playing')) return;
    if (time - lastDraw < 40) {
      animation = requestAnimationFrame(draw);
      return;
    }
    lastDraw = time;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const t = time / 1000;
    for (const p of particles) {
      const phase = t * p.speed + p.seed;
      const x = p.x * innerWidth + (stars ? 0 : 20 * Math.sin(phase));
      const y = stars ? p.y * innerHeight : (p.y * innerHeight + t * 50 * p.speed) % (innerHeight + 20) - 10;
      ctx.globalAlpha = stars ? 0.55 + 0.45 * Math.sin(phase) : 0.7;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(x, y, p.size, leaves ? p.size * 0.45 : p.size, phase, 0, 2 * Math.PI);
      ctx.fill();
    }
    animation = requestAnimationFrame(draw);
  }
  onVisibility = () => {
    lastDraw = 0;
    if (document.hidden || root.hasAttribute('data-umo-playing')) {
      if (animation) cancelAnimationFrame(animation);
      animation = 0;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
    } else if (!animation) animation = requestAnimationFrame(draw);
  };
  document.addEventListener('visibilitychange', onVisibility);
  onVisibility();
};
