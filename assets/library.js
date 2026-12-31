/* Optional public library. No volumes are fetched until the reader asks for one. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const books = window.SWHY_MANIFEST.offline;
  const vols = window.SWHY_MANIFEST.volumes;
  const supported = window.isSecureContext && 'serviceWorker' in navigator &&
    'caches' in window && window.crypto && crypto.subtle;
  const prefix = code => 'swhy-book-' + code + '-';
  const cacheName = code => prefix(code) + books[code].rev;
  const status = $('library-status');
  const install = $('install-app');
  const help = $('install-help');
  const stored = new Map();
  let savedOnly = supported && !navigator.onLine;
  let active = null;
  let notice = '';
  let scanId = 0;
  let registration;

  function setupInstall() {
    const standalone = window.matchMedia('(display-mode: standalone)');
    function hide() {
      install.classList.add('hidden');
      help.classList.add('hidden');
      window.whyInstallPrompt = null;
    }
    if (standalone.matches || navigator.standalone) hide();
    window.addEventListener('appinstalled', hide);
    install.onclick = async () => {
      const prompt = window.whyInstallPrompt;
      if (prompt) {
        window.whyInstallPrompt = null;
        try {
          await prompt.prompt();
          if ((await prompt.userChoice).outcome === 'accepted') hide();
          return;
        } catch (_) { /* A previously offered prompt can expire. */ }
      }
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      help.textContent = ios
        ? '在 Safari 点「分享」→「添加到主屏幕」→「添加」。请从桌面打开后再下载分册。'
        : /Android/.test(navigator.userAgent)
        ? '用 Chrome 打开，点右上角的 ⋮，选择「添加到主屏幕」或「安装应用」。'
        : '在 Chrome 或 Edge 的地址栏或菜单中选择「安装应用」。在 Mac 的 Safari 中选择「文件」→「添加到程序坞」。';
      install.setAttribute('aria-expanded', String(!help.classList.toggle('hidden')));
    };
  }

  function register() {
    if (!registration) {
      registration = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then(() => navigator.serviceWorker.ready)
        .catch(err => { registration = null; throw err; });
    }
    return registration;
  }

  // Registration and shell pre-caching happen after the first render, even if the shelf stays closed.
  function init() {
    setupInstall();
    $('library-tools').classList.remove('hidden');
    if (supported) register().catch(() => {
      notice = '离线阅读暂未就绪，请联网后重试。';
      paint();
    });
    $('show-all').onclick = () => filter(false);
    $('show-saved').onclick = () => filter(true);
    window.addEventListener('offline', () => { notice = ''; paint(); });
    window.addEventListener('online', () => { notice = ''; paint(); });
    window.WhyLibrary = { refresh, saved: () => [...stored].filter(([, entry]) => entry.ready).map(([code]) => code) };
    if (supported && $('shelf-modal').classList.contains('hidden')) scan().catch(() => {});
    if (!$('shelf-modal').classList.contains('hidden')) refresh();
  }

  function filter(saved) {
    savedOnly = saved;
    notice = '';
    $('shelf-grid').scrollTop = 0;
    paint();
  }

  async function scan() {
    const id = ++scanId;
    const names = await caches.keys();
    const entries = await Promise.all(vols.map(async v => {
      const code = v.vol_code;
      const name = cacheName(code);
      const older = names.filter(n => n.startsWith(prefix(code)) && n !== name);
      const count = names.includes(name) ? (await (await caches.open(name)).keys()).length : 0;
      const ready = count === books[code].count;
      return [code, { count, ready, older }];
    }));
    if (id === scanId) {
      const before = window.WhyLibrary.saved().join();
      for (const [code, entry] of entries) stored.set(code, entry);
      if (before !== window.WhyLibrary.saved().join()) window.dispatchEvent(new Event('why-library-change'));
    }
  }

  function refresh() {
    for (const tile of $('shelf-grid').children) {
      const code = tile.dataset.vol;
      if (!supported || tile.querySelector('.book-storage')) continue;
      const btn = document.createElement('button');
      btn.className = 'book-storage';
      btn.onclick = () => choose(code);
      tile.appendChild(btn);
    }
    paint();
    if (supported) scan().then(paint).catch(() => {
      notice = '浏览器无法访问离线存储，请检查隐私设置。';
      paint();
    });
  }

  const symbols = {
    save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    done: 'm4 12 5 5L20 6',
    pause: 'M8 5v14M16 5v14'
  };

  function paint(progressOnly = false) {
    const tiles = $('shelf-grid').children;
    if (!tiles.length) return;
    if (progressOnly && active) {
      const tile = Array.from(tiles).find(t => t.dataset.vol === active.code);
      const button = tile && tile.querySelector('.book-storage.busy');
      if (button) {
        button.style.setProperty('--progress', active.progress + '%');
        button.lastChild.textContent = '暂停 · ' + active.progress + '%';
      }
      return;
    }
    const total = Array.from(stored.values()).filter(x => x.ready).length;
    $('show-saved').textContent = '已下载 ' + total;
    $('show-saved').classList.toggle('hidden', !supported);
    $('show-saved').setAttribute('aria-pressed', String(savedOnly));
    $('show-all').setAttribute('aria-pressed', String(!savedOnly));
    $('shelf-empty').classList.toggle('hidden', !savedOnly || total > 0);
    status.textContent = !supported ? '此浏览器不支持离线保存。' :
      active ? '正在下载《' + active.title + '》，请保持页面打开。' :
      notice || (!navigator.onLine ? '当前离线，已下载的分册可以正常阅读。' :
        savedOnly ? '点「已下载」可移除本机副本，书签和进度会保留。' : '');
    for (const tile of tiles) {
      const code = tile.dataset.vol;
      const entry = stored.get(code);
      const busy = active && active.code === code;
      const ready = entry && entry.ready;
      tile.classList.toggle('hidden', savedOnly && !ready);
      const button = tile.querySelector('.book-storage');
      if (!button) continue;
      const size = (books[code].bytes / 1048576).toFixed(1) + ' MB';
      const name = tile.querySelector('.book-tile-name').textContent;
      const label = busy ? '暂停 · ' + active.progress + '%' :
        ready ? '已下载' : entry && entry.count ? '继续下载' : entry && entry.older.length ? '更新离线版' : '下载';
      const caption = busy ? label : label + ' ' + size;
      const symbol = busy ? 'pause' : ready ? 'done' : 'save';
      button.disabled = !entry || !!(active && !busy);
      button.classList.toggle('saved', !!ready);
      button.classList.toggle('busy', !!busy);
      button.style.setProperty('--progress', busy ? active.progress + '%' : '0%');
      button.title = ready ? '移除离线副本' : label;
      button.setAttribute('aria-label', name + '，' + caption + (ready ? '，点击移除' : ''));
      if (button.textContent !== caption) {
        button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + symbols[symbol] + '"/></svg>';
        button.append(document.createTextNode(caption));
      }
      let remove = tile.querySelector('.partial-remove');
      if (!busy && entry && !ready && (entry.count || entry.older.length)) {
        if (!remove) {
          remove = document.createElement('button');
          remove.className = 'partial-remove text-link';
          remove.textContent = '移除离线文件';
          remove.setAttribute('aria-label', name + '，移除离线文件');
          remove.onclick = () => discard(code);
          tile.appendChild(remove);
        }
      } else if (remove) remove.remove();
    }
  }

  async function discard(code) {
    const name = vols.find(v => v.vol_code === code).vol_name;
    if (active || !confirm('移除《' + name + '》的离线文件？书签和阅读进度会保留。')) return;
    try {
      const keys = (await caches.keys()).filter(key => key.startsWith(prefix(code)));
      await Promise.all(keys.map(key => caches.delete(key)));
      await scan();
      notice = '已移除《' + name + '》的离线文件。';
      if (![...stored.values()].some(x => x.ready)) savedOnly = false;
    } catch (_) {
      notice = '移除失败，请稍后再试。';
    }
    paint();
  }

  async function hash(bytes) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }

  async function fetchFile(url, signal) {
    const result = await fetch(url, { cache: 'no-store', signal });
    if (!result.ok) throw new Error('文件下载失败');
    return result;
  }

  async function saveBook(job) {
    const { code, controller } = job;
    const signal = controller.signal;
    const book = books[code];
    const base = 'data/reader/' + encodeURIComponent(code) + '/';
    const suffix = '?v=' + book.rev;
    let timer;
    try {
      await Promise.race([register(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('离线阅读未就绪')), 20000);
      })]);
    } finally {
      clearTimeout(timer);
    }
    const raw = await (await fetchFile(base + 'files.json' + suffix, signal)).arrayBuffer();
    if (!(await hash(raw)).startsWith(book.rev)) throw new Error('版本不一致');
    const files = JSON.parse(new TextDecoder().decode(raw));
    if (files.length !== book.count) throw new Error('文件清单不完整');
    const cache = await caches.open(cacheName(code));
    const existing = new Set((await cache.keys()).map(r => r.url));
    let done = 0;
    const queue = [];
    for (const [path, size, checksum] of files) {
      const url = new URL(path + suffix, document.baseURI);
      if (url.origin !== location.origin) throw new Error('文件路径无效');
      if (existing.has(url.href)) done += size;
      else queue.push({ url, size, checksum });
    }
    if (navigator.storage && navigator.storage.estimate) {
      const { usage, quota } = await navigator.storage.estimate().catch(() => ({}));
      if (quota && quota - usage < book.bytes - done) throw new DOMException('空间不足', 'QuotaExceededError');
    }
    // Reuse matching bytes from the previous edition, especially large scans.
    const older = await Promise.all(stored.get(code).older.map(name => caches.open(name)));
    async function verifiedBytes(url, size, checksum) {
      for (const previous of older) {
        const hit = await previous.match(url, { ignoreSearch: true });
        if (!hit) continue;
        const bytes = await hit.arrayBuffer();
        if (bytes.byteLength === size && await hash(bytes) === checksum) return bytes;
      }
      const bytes = await (await fetchFile(url, signal)).arrayBuffer();
      if (bytes.byteLength !== size || await hash(bytes) !== checksum) throw new Error('文件校验失败');
      return bytes;
    }
    async function worker() {
      while (queue.length && !signal.aborted) {
        const { url, size, checksum } = queue.shift();
        // Verify decoded bytes so a truncated response or an HTML error cannot count as saved.
        const bytes = await verifiedBytes(url, size, checksum);
        // Rebuilding the response discards the server's content type. In
        // particular, an SVG served as JPEG cannot be decoded offline.
        const mime = url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8'
          : url.pathname.endsWith('.svg') ? 'image/svg+xml'
          : url.pathname.endsWith('.webp') ? 'image/webp'
          : 'image/jpeg';
        await cache.put(url, new Response(bytes, { headers: { 'Content-Type': mime } }));
        done += size;
        const percent = Math.min(99, Math.floor(100 * done / book.bytes));
        if (job.progress !== percent) { job.progress = percent; paint(true); }
      }
    }
    const jobs = Array.from({ length: 5 }, worker);
    try {
      await Promise.all(jobs);
    } catch (err) {
      controller.abort();
      await Promise.allSettled(jobs);
      throw err;
    }
    if (signal.aborted || done !== book.bytes || (await cache.keys()).length !== book.count) {
      throw new Error('下载未完成');
    }
    // Keep the previous download until the new one has been verified.
    await Promise.all(stored.get(code).older.map(key => caches.delete(key)));
  }

  async function choose(code) {
    if (active) {
      if (active.code === code) {
        active.paused = true;
        active.controller.abort();
      }
      return;
    }
    if (stored.get(code).ready) return discard(code);
    if (!navigator.onLine) {
      notice = '请联网后再下载。';
      paint();
      return;
    }
    const title = vols.find(v => v.vol_code === code).vol_name;
    active = { code, title, controller: new AbortController(), progress: 0 };
    paint();
    try {
      await saveBook(active);
      notice = '《' + title + '》已下载，可离线阅读。';
    } catch (err) {
      notice = active.paused ? '下载已暂停，点分册下方的按钮可继续。' :
        err.name === 'QuotaExceededError' ? '设备空间不足，请移除不用的离线文件后再试。' :
        '下载未完成，请检查网络后重试。已保存的文件会保留。';
    } finally {
      await scan().catch(() => { notice = '无法读取离线存储，请检查浏览器设置。'; });
      active = null;
      paint();
    }
  }

  init();
})();
