/* 《十万个为什么》1980 年版 · 现代离线阅读器逻辑
 * 支持：全14册无缝切换、逐字拼音、少儿版、注记分层、跨学科互链与返回、1980 原页扫描对照、书签与阅读进度
 */
(function () {
  'use strict';

  var MANIFEST = window.SWHY_MANIFEST;
  var CATALOG = window.SWHY_CATALOG || {};
  var PARTS = window.SWHY_PARTS || {};
  var currentVolume = null;
  var navigationId = 0;
  var VOL_CACHE = window.SWHY_VOL || {};

  var $ = function (id) { return document.getElementById(id); };
  var HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff𫚥𩽾𩾌𮬜𫚙𫚉]/u;

  var STORAGE_PREFS = 'swhy1980_prefs_v1';
  var STORAGE_MARKS = 'swhy1980_bookmarks_v1';
  var STORAGE_READ = 'swhy1980_read_v1';

  var STORAGE_POSITION = 'swhy1980_position_v1';
  var positions = loadJson(STORAGE_POSITION, {});
  if (!positions || typeof positions !== 'object' || Array.isArray(positions)) positions = {};
  var positionTimer;

  var THEMES = [
    { id: 'paper', label: '纸感' },
    { id: 'white', label: '纯白' },
    { id: 'dark', label: '夜间' }
  ];

  var state = {
    vol: MANIFEST ? MANIFEST.default_vol : '动物_1',
    n: MANIFEST ? MANIFEST.default_article : 1,
    pinyin: false,
    size: 'md',
    kids: false,
    tocOpen: window.innerWidth > 980,
    scanOpen: false,
    scanPage: 1,
    theme: 'paper',
    dayTheme: 'paper',
    searchScope: 'vol',
    searchQuery: '',
    filter: 'all',
    historyStack: []
  };

  var bookmarks = loadJson(STORAGE_MARKS, {});
  var readSet = loadJson(STORAGE_READ, {});

  function loadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  // Keep the original per-volume bookmark and independent anchors for both editions.
  function editionKey() {
    return keyOf(state.vol, state.n) + (state.kids ? '/kids' : '/original');
  }

  function changeEdition(kids) {
    savePlace();
    state.kids = kids;
    savePrefs();
    syncControlsUI();
    if (currentVolume) renderArticle(currentVolume, positions[editionKey()]);
  }
  function lastPlace(vol) {
    var meta = getVolMeta(vol);
    var place = positions[vol];
    if (meta && place && Number.isInteger(place.n) && place.n > 0 && place.n <= meta.article_count) {
      return place;
    }
  }

  var placeBlocks = '.art-header, .prose > *, .modern-card, .related-reading, .kids-intro, .illus-gallery';
  function capturePlace() {
    var pane = $('reader-scroll');
    var y = Math.max(0, pane.scrollTop);
    var place = { n: state.n, y: y, kids: state.kids };
    if (!y) return place;
    // Anchor to a paragraph or figure as well as the pixel offset for changes of width or font.
    var top = pane.getBoundingClientRect().top;
    var blocks = $('article-content').querySelectorAll(placeBlocks);
    for (var i = 0; i < blocks.length; i++) {
      var rect = blocks[i].getBoundingClientRect();
      if (rect.bottom > top && rect.height) {
        place.block = i;
        place.fraction = (top - rect.top) / rect.height;
        break;
      }
    }
    place.end = pane.scrollHeight - pane.clientHeight - y < 2;
    return place;
  }

  function savePlace() {
    clearTimeout(positionTimer);
    if (!currentVolume) return;
    positions.last = state.vol;
    positions[state.vol] = positions[editionKey()] = capturePlace();
    saveJson(STORAGE_POSITION, positions);
  }

  function restorePlace(place) {
    var pane = $('reader-scroll');
    var y = 0;
    if (place && place.n === state.n && place.kids === state.kids) {
      y = Number.isFinite(place.y) ? place.y : 0;
      if (place.end) y = pane.scrollHeight;
      else if (Number.isInteger(place.block) && Number.isFinite(place.fraction)) {
        var target = $('article-content').querySelectorAll(placeBlocks)[place.block];
        if (target) {
          var rect = target.getBoundingClientRect();
          y = pane.scrollTop + rect.top - pane.getBoundingClientRect().top + place.fraction * rect.height;
        }
      }
    }
    pane.scrollTop = y;
    lastScroll = pane.scrollTop;
    savePlace();
  }

  function openVolume(code) {
    var place = lastPlace(code);
    state.historyStack = [];
    navigateTo(code, place ? place.n : 1, place);
  }

  function loadPrefs() {
    var p = loadJson(STORAGE_PREFS, null);
    if (!p) return;
    if (typeof p.pinyin === 'boolean') state.pinyin = p.pinyin;
    if (p.size) state.size = p.size;
    if (typeof p.kids === 'boolean') state.kids = p.kids;
    if (THEMES.some(function (t) { return t.id === p.theme; })) state.theme = p.theme;
    if (p.dayTheme === 'white') state.dayTheme = 'white';
    if (state.theme !== 'dark') state.dayTheme = state.theme;
  }
  function savePrefs() {
    saveJson(STORAGE_PREFS, {
      pinyin: state.pinyin,
      size: state.size,
      kids: state.kids,
      theme: state.theme,
      dayTheme: state.dayTheme
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2100);
  }

  // Only wrap numeric text after escaping. Keep the sign and unit on one line.
  function keepTemperatures(html) {
    return html.replace(/[+−-]?\d+(?:\.\d+)?℃/g, '<span class="temperature">$&</span>');
  }

  function renderRuby(text, pyStr) {
    if (!state.pinyin || !pyStr) return keepTemperatures(esc(text));
    var syls = pyStr.split(' ');
    var idx = 0;
    var out = '';
    for (var ch of text) {
      if (HAN_RE.test(ch)) {
        var py = idx < syls.length ? syls[idx++] : '';
        out += '<ruby>' + esc(ch) + '<rt>' + esc(py) + '</rt></ruby>';
      } else {
        out += esc(ch);
      }
    }
    return keepTemperatures(out);
  }

  // Formula runs are compiled from the reviewed text at build time. Indices
  // count Unicode characters, just like figure anchors, not UTF-16 units.
  function renderTypeset(text, py, runs, offset) {
    if (!runs) return renderRuby(text, py);
    var chars = Array.from(text), syllables = (py || '').split(' ');
    var pos = 0, syllable = 0, out = '';
    function take(end, formula) {
      var part = chars.slice(pos, end);
      var count = part.filter(function (ch) { return HAN_RE.test(ch); }).length;
      out += formula || renderRuby(part.join(''), syllables.slice(syllable, syllable + count).join(' '));
      syllable += count;
      pos = end;
    }
    runs.forEach(function (run) {
      if (run[0] >= offset && run[1] <= offset + chars.length) {
        take(run[0] - offset);
        take(run[1] - offset, run[2]);
      }
    });
    take(chars.length);
    return out;
  }

  function illustrationURL(it, version) {
    var book = MANIFEST.offline && MANIFEST.offline[state.vol];
    return (version === 'redraw' ? it.redraw : it.src) + '?v=' + (book ? book.rev : '6');
  }

  function illustrationCaption(it) {
    return '（原书第 ' + it.page + ' 页）';
  }

  function isDiagram(it) {
    return !!it.redraw && it.redraw.endsWith('.svg');
  }

  function colorPlate(it) {
    return isDiagram(it) && it.redraw.indexOf('assets/redrawn/science-') === 0;
  }

  function redrawLabel(it) {
    return isDiagram(it) ? '矢量图' : 'AI 重绘';
  }

  function illustrationFigure(it, index, inline, title) {
    var wide = inline && it.display === 'wide';
    var vector = isDiagram(it) && it.vector_size;
    var dimensions = '';
    if (vector) {
      dimensions = ' class="inline-vector' + (colorPlate(it) ? ' color-plate' : '') + '" width="' + vector[0] + '" height="' + vector[1] + '"';
    } else if (it.width && it.height) {
      // Respect the existing height limit without stretching tall figures.
      var height = wide ? it.height : Math.min(it.height, 920);
      var width = Math.round(it.width * height / it.height);
      dimensions = ' width="' + width + '" height="' + height + '"';
    }
    return '<figure class="illus-figure' + (inline ? ' illus-inline' : '') + (wide ? ' illus-wide' : '') + '" data-illus-idx="' + index + '">' +
      '<img src="' + esc(illustrationURL(it, vector ? 'redraw' : 'ink')) + '" alt="' + esc(it.caption || title) + '"' + dimensions + ' loading="lazy" tabindex="0" role="button" aria-haspopup="dialog">' +
      '<figcaption class="illus-caption">' + esc(illustrationCaption(it)) +
      (it.redraw ? '<button type="button" class="illus-compare" aria-haspopup="dialog">' + (vector ? '对照原图' : isDiagram(it) ? '看矢量图' : '看 AI 重绘') + '</button>' : '') +
      '</figcaption></figure>';
  }

  var imageTrigger, moveImage, swipe, ignoreTapUntil = 0;
  function showIllustration(art, figures, fig, trigger, initial) {
    var img = $('lightbox-img'), panel = $('lightbox-modal'), view = $('lightbox-view');
    var versions = $('image-versions'), buttons = versions.querySelectorAll('button');
    var inner = panel.querySelector('.lightbox-inner');
    var prev = $('image-prev'), next = $('image-next'), count = figures.length;
    var index = Array.prototype.indexOf.call(figures, fig), it, preferred = initial;
    imageTrigger = trigger;
    ignoreTapUntil = 0;
    var scanRatio;
    function fitIllustration() {
      var ratio = img.dataset.version === 'redraw' && isDiagram(it)
        ? img.naturalHeight / img.naturalWidth : scanRatio;
      inner.style.setProperty('--diagram-scale', String(ratio || scanRatio || 1));
    }
    img.onload = fitIllustration;
    function select(version) {
      buttons.forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.version === version));
      });
      img.dataset.version = version;
      img.alt = (version === 'redraw' ? redrawLabel(it) + ' · ' : '') + (it.caption || art.title);
      img.setAttribute('aria-pressed', 'false');
      var url = illustrationURL(it, version);
      if (img.getAttribute('src') !== url) img.src = url;
      if (img.complete) fitIllustration();
      view.scrollTop = view.scrollLeft = 0;
    }
    img.onerror = function () {
      if (img.dataset.version === 'redraw') {
        select('ink');
        toast('重绘图暂时不可用，已显示原图。');
      } else toast('这张插图暂时无法加载。');
    };
    buttons.forEach(function (button) {
      button.onclick = function () { preferred = button.dataset.version; select(preferred); };
    });
    moveImage = function (delta) {
      if (index + delta < 0 || index + delta >= count) return;
      index += delta;
      var figure = figures[index], scan = figure.querySelector('img');
      it = art.illustrations[Number(figure.dataset.illusIdx)];
      inner.classList.toggle('has-redraw', !!it.redraw);
      inner.classList.toggle('has-diagram', isDiagram(it));
      inner.classList.toggle('color-plate', colorPlate(it));
      scanRatio = it.height / it.width || scan.naturalHeight / scan.naturalWidth || 1;
      inner.style.setProperty('--diagram-scale', String(scanRatio));
      $('lightbox-caption').textContent = illustrationCaption(it);
      $('image-counter').textContent = count > 1 ? (index + 1) + ' / ' + count : '';
      prev.disabled = !index;
      next.disabled = index === count - 1;
      var refocus = document.activeElement === (prev.disabled ? prev : next.disabled ? next : null) ||
        (!it.redraw && versions.contains(document.activeElement));
      versions.classList.toggle('hidden', !it.redraw);
      buttons[1].textContent = redrawLabel(it);
      select(it.redraw ? preferred : 'ink');
      if (refocus) img.focus({ preventScroll: true });
    };
    prev.classList.toggle('hidden', count < 2);
    next.classList.toggle('hidden', count < 2);
    prev.onclick = function () { moveImage(-1); };
    next.onclick = function () { moveImage(1); };
    moveImage(0);
    $('app').setAttribute('inert', '');
    panel.classList.remove('hidden');
    $('btn-lightbox-close').focus({ preventScroll: true });
  }

  function closeIllustration() {
    $('lightbox-modal').classList.add('hidden');
    $('app').removeAttribute('inert');
    if (imageTrigger) imageTrigger.focus({ preventScroll: true });
    imageTrigger = moveImage = swipe = null;
    $('lightbox-img').onload = $('lightbox-img').onerror = $('image-prev').onclick = $('image-next').onclick = null;
    $('image-versions').querySelectorAll('button').forEach(function (b) { b.onclick = null; });
  }

  // One request for concurrent navigations. Keep data, not script elements.
  var pending = Object.create(null);
  function loadScript(path, revision) {
    if (pending[path]) return pending[path];
    pending[path] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'data/' + path + '.js?v=' + (revision || MANIFEST.data_version || '6');
      s.onload = function () { finish(); };
      s.onerror = function () { finish(new Error('数据下载失败')); };
      function finish(err) {
        delete pending[path];
        s.remove();
        if (err) reject(err); else resolve();
      }
      document.head.appendChild(s);
    });
    return pending[path];
  }

  function loadPart(vol, name) {
    var key = vol + '/' + name;
    if (PARTS[key]) return Promise.resolve(PARTS[key]);
    var book = MANIFEST.offline && MANIFEST.offline[vol];
    return loadScript('reader/' + encodeURIComponent(vol) + '/' + name, book && book.rev).then(function () {
      if (!PARTS[key]) throw new Error('篇目数据为空');
      return PARTS[key];
    });
  }

  function loadFullVolume(vol) {
    if (VOL_CACHE[vol]) return Promise.resolve(VOL_CACHE[vol]);
    return loadScript('vols/' + encodeURIComponent(vol)).then(function () {
      VOL_CACHE = window.SWHY_VOL || {};
      if (!VOL_CACHE[vol]) throw new Error('分册数据为空');
      return VOL_CACHE[vol];
    });
  }

  function batchStart(n) {
    return 1 + Math.floor((n - 1) / MANIFEST.batch_size) * MANIFEST.batch_size;
  }

  function loadReading(vol, n) {
    if (!MANIFEST.batch_size || VOL_CACHE[vol]) return loadFullVolume(vol);
    return Promise.all([CATALOG[vol] || loadPart(vol, 'toc'), loadPart(vol, batchStart(n))])
      .then(function (result) {
        CATALOG[vol] = result[0];
        if (!result[1].some(function (a) { return a.n === n; })) throw new Error('篇目缺失');
        return Object.assign({}, getVolMeta(vol), { articles: result[1] });
      }).catch(function () {
        // The original file is also available during a cache rollover or a partial download.
        return loadFullVolume(vol).then(function (full) {
          if (!CATALOG[vol]) {
            CATALOG[vol] = { vol_name: full.vol_name, toc: full.articles.map(function (a) {
              return [a.n, a.title, a.page, +a.enriched, a.guide && a.guide.reading_level,
                a.modern_science && a.modern_science.status];
            }) };
          }
          return full;
        });
      });
  }

  var nextBatchObserver;
  function prepareNextBatch(n) {
    if (nextBatchObserver) nextBatchObserver.disconnect();
    var net = navigator.connection;
    if (!MANIFEST.batch_size || !window.IntersectionObserver || VOL_CACHE[state.vol] ||
        !n || batchStart(n) === batchStart(state.n) ||
        (net && (net.saveData || /2g$/.test(net.effectiveType)))) return;
    var vol = state.vol;
    nextBatchObserver = new IntersectionObserver(function (entries, observer) {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      loadPart(vol, batchStart(n)).catch(function () { /* Retry on explicit navigation. */ });
    }, { root: $('reader-scroll'), rootMargin: '400px' });
    nextBatchObserver.observe($('sheet-footer'));
  }

  function getVolMeta(volCode) {
    return (MANIFEST.volumes || []).find(function (v) { return v.vol_code === volCode; }) || null;
  }

  function keyOf(vol, n) { return vol + '#' + n; }

  function parseHash() {
    var h;
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (_) { return; }
    if (!h) return;
    var parts = h.split('/');
    if (parts.length >= 2 && getVolMeta(parts[0])) {
      var num = Number(parts[1]);
      if (Number.isInteger(num) && num >= 1 && num <= getVolMeta(parts[0]).article_count) {
        return { vol: parts[0], n: num };
      }
    }
  }

  function updateHash() {
    var target = '#' + encodeURIComponent(state.vol) + '/' + state.n;
    if (location.hash !== target) {
      try { history.replaceState(null, '', target); } catch (e) { location.hash = target; }
    }
  }

  function syncControlsUI() {
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.dataset.size = state.size;

    var ws = $('workspace');
    ws.classList.toggle('toc-closed', !state.tocOpen);
    var toggle = $('btn-toc');
    var sidebar = $('sidebar');
    var action = state.tocOpen ? '收起' : '展开';
    toggle.setAttribute('aria-expanded', String(state.tocOpen));
    toggle.setAttribute('aria-label', action + '目录');
    toggle.title = action + '目录 (T)';
    toggle.querySelector('.panel-action').textContent = action;
    if (!state.tocOpen && sidebar.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    sidebar.toggleAttribute('inert', !state.tocOpen);
    if (state.tocOpen && tocDirty) syncToc();

    var btnPy = $('btn-pinyin');
    btnPy.classList.toggle('active', state.pinyin);
    btnPy.setAttribute('aria-pressed', String(state.pinyin));

    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.size === state.size);
    });

    var btnKids = $('btn-kids');
    btnKids.classList.toggle('kids-active', state.kids);
    btnKids.setAttribute('aria-pressed', String(state.kids));

    var btnScan = $('btn-scan');
    var hasAnyScans = scansAvailable();
    if (!hasAnyScans) {
      state.scanOpen = false;
    }
    btnScan.classList.toggle('hidden', !hasAnyScans);
    btnScan.classList.toggle('active', state.scanOpen);
    btnScan.setAttribute('aria-pressed', String(state.scanOpen));
    $('scan-pane').classList.toggle('hidden', !state.scanOpen);

    var th = THEMES.find(function (t) { return t.id === state.theme; }) || THEMES[0];
    $('btn-theme').textContent = th.label;
    var nextMode = state.theme === 'dark' ? '日间' : '夜间';
    $('btn-night').querySelector('span').textContent = nextMode;
    $('btn-night').setAttribute('aria-label', '切换到' + nextMode + '模式');

    $('vol-select').value = state.vol;

    var crumb = $('return-crumb');
    if (state.historyStack.length > 0) {
      var prev = state.historyStack[state.historyStack.length - 1];
      $('btn-return-prev').textContent = '← 返回《' + prev.volName + '》第 ' + prev.n + ' 篇：' + prev.title;
      crumb.classList.remove('hidden');
    } else {
      crumb.classList.add('hidden');
    }
  }

  function populateVolSelect() {
    var sel = $('vol-select');
    sel.innerHTML = '';
    (MANIFEST.volumes || []).forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v.vol_code;
      opt.textContent = v.vol_name;
      sel.appendChild(opt);
    });
  }

  function renderShelf() {
    var grid = $('shelf-grid');
    grid.innerHTML = '';
    (MANIFEST.volumes || []).forEach(function (v) {
      var code = v.vol_code;
      var book = MANIFEST.offline && MANIFEST.offline[code];
      var place = lastPlace(code);
      var tile = document.createElement('div');
      tile.className = 'shelf-book' + (code === state.vol ? ' current' : '');
      tile.dataset.vol = code;
      var btn = document.createElement('button');
      btn.className = 'book-tile';
      var label = place ? '续读 · 第 ' + place.n + ' 篇' : v.article_count + ' 篇 · ' + v.total_pages + ' 页';
      btn.setAttribute('aria-label', v.vol_name + '，' + label);
      btn.innerHTML =
        '<span class="book-cover-wrap"><span aria-hidden="true">' + esc(v.vol_name) + '</span>' +
          '<img src="' + esc(v.cover + (book ? '?v=' + book.rev : '')) + '" alt="" loading="lazy">' +
        '</span>' +
        '<span class="book-tile-name">' + esc(v.vol_name) + '</span>' +
        '<span class="book-tile-meta' + (place ? ' resume' : '') + '">' + label + '</span>';
      var image = btn.querySelector('img');
      image.onerror = function () { image.classList.add('hidden'); };
      btn.onclick = function () {
        closeShelf();
        if (window.innerWidth <= 980) {
          state.tocOpen = false;
          syncControlsUI();
        }
        if (code !== state.vol || !currentVolume) openVolume(code);
      };
      tile.appendChild(btn);
      grid.appendChild(tile);
    });
    if (window.WhyLibrary) window.WhyLibrary.refresh();
  }

  var shelfTrigger;
  function closeShelf() {
    $('shelf-modal').classList.add('hidden');
    $('app').removeAttribute('inert');
    if (shelfTrigger) shelfTrigger.focus({ preventScroll: true });
  }

  var tocRequest = 0;
  var tocDirty = false;
  function syncToc() {
    // On phones the drawer starts closed. Build the list on first open.
    tocDirty = !state.tocOpen;
    if (tocDirty) {
      ++tocRequest;
      return;
    }
    renderToc(true);
  }

  var searchTimer, revealCurrent;
  function scopeCodes() {
    var saved = window.WhyLibrary ? window.WhyLibrary.saved() : [];
    return MANIFEST.volumes.filter(function (v) {
      return state.searchScope === 'saved' ? saved.includes(v.vol_code)
        : state.searchScope === 'all' || state.vol === v.vol_code;
    }).map(function (v) { return v.vol_code; });
  }

  function showScope(scope) {
    state.searchScope = scope;
    document.querySelectorAll('.scope-tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.scope === scope);
      tab.setAttribute('aria-pressed', String(tab.dataset.scope === scope));
    });
  }

  function savedBooksChanged() {
    var saved = window.WhyLibrary && window.WhyLibrary.saved().length;
    $('scope-saved').classList.toggle('hidden', !saved);
    if (!saved && state.searchScope === 'saved') showScope('vol');
    else if (saved && !navigator.onLine) showScope('saved');
    else if (state.searchScope !== 'saved') return;
    syncToc();
  }

  function matchText(text, q, excerpt) {
    var i = text.toLowerCase().indexOf(q);
    if (i < 0) return esc(text);
    var a = excerpt ? Math.max(0, i - 15) : 0;
    var b = excerpt ? Math.min(text.length, i + q.length + 26) : text.length;
    if (a && /[\uDC00-\uDFFF]/.test(text[a])) a--;
    if (b < text.length && /[\uDC00-\uDFFF]/.test(text[b])) b++;
    return (a ? '…' : '') + esc(text.slice(a, i)) + '<mark>' + esc(text.slice(i, i + q.length)) +
      '</mark>' + esc(text.slice(i + q.length, b)) + (b < text.length ? '…' : '');
  }

  var fields = { a: '作者', b: '原文', k: '少儿版', m: '知识更新', c: '概念', s: '摘要', vn: '分册' };
  function searchHit(item, entry, q) {
    var title = item.t.toLowerCase();
    if (title.includes(q)) {
      item.rank = title === q ? 0 : 1;
      return true;
    }
    if (!entry) return false;
    var order = state.kids ? ['a', 'k', 'b', 'm', 'c', 's'] : ['a', 'b', 'k', 'm', 'c', 's'];
    if (state.searchScope !== 'vol' && q.length > 1) order.push('vn');
    return order.some(function (field, i) {
      var text = entry[field];
      if (!text || !text.toLowerCase().includes(q)) return false;
      item.field = field;
      item.rank = 2 + i;
      item.snippet = fields[field] + ' · ' + matchText(text, q, true);
      return true;
    });
  }

  // Keep catalog rows usable while fetching text. Failed books leave the others searchable.
  function renderToc(followCurrent) {
    clearTimeout(searchTimer);
    var request = ++tocRequest, codes = scopeCodes(), tasks = [];
    var q = state.searchQuery.trim().replace(/°\s*c/gi, '℃').toLowerCase();
    if (MANIFEST.batch_size) {
      codes.forEach(function (code) {
        if (!CATALOG[code]) tasks.push(loadPart(code, 'toc').then(function (cat) { CATALOG[code] = cat; }));
        if (q && !PARTS[code + '/search']) tasks.push(loadPart(code, 'search'));
      });
    } else if (q && !window.SWHY_SEARCH) tasks.push(loadScript('search_index'));
    drawResults(codes, q, tasks.length > 0, followCurrent === true);
    if (tasks.length) Promise.allSettled(tasks).then(function () {
      if (request === tocRequest) drawResults(codes, q, false, followCurrent === true);
    });
  }

  function readLabel(key) {
    return readSet[key] === 1 ? '已读完' : readSet[key] === 'reading' ? '阅读中' : '未读';
  }

  function drawResults(codes, q, loading, followCurrent) {
    var items = [], missing = 0, legacy = false, list = $('toc-list');
    var indexes = Object.create(null);
    if (q && window.SWHY_SEARCH) window.SWHY_SEARCH.forEach(function (entry) {
      (indexes[entry.v] || (indexes[entry.v] = [])).push(entry);
    });
    codes.forEach(function (code) {
      var cat = CATALOG[code], index = indexes[code] || PARTS[code + '/search'];
      if (!cat || (q && !index)) missing++;
      if (!cat) return;
      if (q && index && index.length && index[0].k == null) legacy = true;
      cat.toc.forEach(function (row, i) {
        var key = keyOf(code, row[0]);
        if (state.filter === 'kid' && row[4] !== '低龄友好') return;
        if (state.filter === 'revised' && row[5] !== 'revised') return;
        if (state.filter === 'bookmark' && !bookmarks[key]) return;
        var item = { v: code, vn: cat.vol_name, n: row[0], t: row[1], math: row[6], key: key };
        if (!q || searchHit(item, index && index[i], q)) items.push(item);
      });
    });
    if (q) items.sort(function (a, b) { return a.rank - b.rank; });
    var total = items.length;
    $('toc-count').textContent = loading ? (q ? '正在检索全文…' : '正在加载目录…')
      : (q ? '命中 ' : '') + total + ' 篇' + (missing ? ' · 部分结果' : '');
    list.innerHTML = '';
    revealCurrent = null;
    if (!loading && (missing || legacy)) {
      var notice = document.createElement('button');
      notice.className = 'text-link toc-more';
      notice.textContent = missing ? missing + ' 册未能完整加载，点击重试' : '部分分册只有摘要，请到书架更新离线版';
      notice.onclick = missing ? renderToc : function () { $('btn-shelf').click(); };
      list.appendChild(notice);
    }
    if (!total && !missing) {
      var empty = document.createElement('div');
      empty.className = 'toc-empty';
      empty.textContent = state.filter === 'bookmark' && !q
        ? '还没有书签。点击正文右上角的书签图标，就能把文章收在这里。'
        : '没有匹配的篇目';
      list.appendChild(empty);
    }
    var shown = 0, more = document.createElement('button');
    more.className = 'text-link toc-more';
    more.onclick = function () { appendRows(shown + 60); };
    function appendRows(limit) {
      var fragment = document.createDocumentFragment();
      items.slice(shown, limit).forEach(function (item) {
        var btn = document.createElement('button');
        var active = item.v === state.vol && item.n === state.n;
        btn.className = 'toc-item' + (active ? ' active' : '');
        btn.dataset.vol = item.v;
        btn.dataset.n = String(item.n);
        if (active) btn.setAttribute('aria-current', 'true');
        var marker = bookmarks[item.key]
          ? '<svg class="bookmark-icon toc-bookmark" width="12" height="16" role="img" aria-label="已加书签"><use href="#bookmark-shape"/></svg>'
          : '';
        var title = q && !item.math ? matchText(item.t, q) : renderTypeset(item.t, '', item.math, 0);
        var progress = readLabel(item.key);
        btn.innerHTML = '<span class="toc-number">' + item.n + '.</span> ' +
          '<span class="toc-item-main">' + title +
          (item.snippet ? '<span class="toc-snippet">' + item.snippet + '</span>' : '') +
          '<span class="toc-item-sub">' + (state.searchScope === 'vol' ? '' : esc(item.vn) + ' ') +
          '<span class="read-status" data-status="' + progress + '">' + progress + '</span></span></span>' + marker;
        btn.onclick = function () {
          if (window.innerWidth <= 980) {
            state.tocOpen = false;
            syncControlsUI();
          }
          navigateTo(item.v, item.n, null, q && { field: item.field, q: q });
        };
        fragment.appendChild(btn);
      });
      shown = Math.min(limit, total);
      if (shown < total) {
        more.textContent = '显示更多（已显示 ' + shown + ' / ' + total + '）';
        fragment.appendChild(more);
      } else more.remove();
      list.appendChild(fragment);
    }
    var activeIndex = items.findIndex(function (item) { return item.v === state.vol && item.n === state.n; });
    if (activeIndex >= 0) revealCurrent = function () {
      if (activeIndex >= shown) appendRows(activeIndex + 10);
    };
    appendRows(state.searchScope === 'vol' ? total : 60);
    if (followCurrent && revealCurrent && !loading) {
      revealCurrent();
      list.querySelector('.toc-item.active').scrollIntoView({ block: 'nearest' });
    } else list.scrollTop = 0;
    updateProgress();
  }

  var lastScroll = 0;
  function showCompletion() {
    var finished = readSet[keyOf(state.vol, state.n)] === 1;
    var button = $('btn-finish');
    button.classList.remove('hidden');
    button.setAttribute('aria-pressed', String(finished));
    button.textContent = finished ? '✓ 已读完 · 撤销' : '标为已读完';
  }

  function setComplete(done) {
    var key = keyOf(state.vol, state.n);
    if (!currentVolume || done === (readSet[key] === 1)) return;
    readSet[key] = done ? 1 : 'reading';
    saveJson(STORAGE_READ, readSet);
    showCompletion();
    var status = $('toc-list').querySelector('.toc-item.active .read-status');
    if (status) status.textContent = status.dataset.status = readLabel(key);
    updateProgress();
  }

  function updateProgress() {
    var cat = CATALOG[state.vol];
    var total = cat ? cat.toc.length : 0;
    var done = 0;
    if (cat) {
      cat.toc.forEach(function (r) {
        if (readSet[keyOf(state.vol, r[0])] === 1) done++;
      });
    }
    var pct = total ? Math.round((done / total) * 100) : 0;
    $('read-progress-label').textContent = '本册已读完 ' + done + ' / ' + total;
    $('read-progress-pct').textContent = pct + '%';
    $('read-progress-fill').style.width = pct + '%';
  }

  function scrollTocToActive() {
    if (!revealCurrent) {
      $('search-input').value = state.searchQuery = '';
      showScope('vol');
      document.querySelector('.pill[data-filter="all"]').click();
    }
    if (revealCurrent) revealCurrent();
    var act = $('toc-list').querySelector('.toc-item.active');
    if (act) act.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function relatedReading(art) {
    if (!art.cross_links || !art.cross_links.length) return '';
    var links = art.cross_links.map(function (lk, i) {
      var location = lk.target_n + ' 篇';
      return '<button class="ext-link" data-link-idx="' + i + '">' +
               '<div class="ext-link-top">' +
                 '<span class="ext-link-title">' + esc(lk.target_title) + '</span>' +
                 '<span class="ext-link-meta">另见《' + esc(lk.target_vol_name) + '》 · 第 ' + location + ' · 关联「' + keepTemperatures(esc(lk.bridge_topic)) + '」</span>' +
               '</div>' +
               '<div class="ext-link-reason">' + keepTemperatures(esc(lk.reason)) + '</div>' +
             '</button>';
    }).join('');
    var list = '<div class="ext-list">' + links + '</div>';
    return '<details class="related-reading"><summary>延伸阅读</summary>' + list + '</details>';
  }

  function scienceSources(m) {
    if (!m.checked_at || !Array.isArray(m.sources)) return '';
    var links = m.sources.filter(function (ref) { return /^https:\/\/[a-z0-9.-]+\//i.test(ref.url); })
      .map(function (ref) {
        return '<a href="' + esc(ref.url) + '" target="_blank" rel="noopener noreferrer">' + esc(ref.title) + '&nbsp;↗</a>';
      });
    return links.length ? '<div class="modern-sources">' + links.join('') +
      '<time datetime="' + esc(m.checked_at) + '">核对于 ' + esc(m.checked_at) + '</time></div>' : '';
  }

  // Locate the first hit without changing formula markup or splitting ruby pairs.
  function locateHit(hit) {
    var selectors = { b: '.prose p', k: '.kids-intro, .prose p, .fun-q-text',
      m: '.modern-headline, .modern-text', a: '.art-byline' };
    if (!hit || !selectors[hit.field]) return;
    var blocks = $('article-content').querySelectorAll(selectors[hit.field]);
    for (var block of blocks) {
      var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      var text = '', spans = [], node;
      while ((node = walker.nextNode())) {
        if (node.parentElement.closest('rt')) continue;
        spans.push({ node: node, offset: text.length });
        text += node.data;
      }
      var at = text.toLowerCase().indexOf(hit.q);
      if (at < 0) continue;
      var end = at + hit.q.length;
      var first = spans.find(function (s) { return s.offset + s.node.length > at; });
      var last = spans.find(function (s) { return s.offset + s.node.length >= end; });
      if (!first || !last) continue;
      var range = document.createRange();
      range.setStart(first.node, at - first.offset);
      range.setEnd(last.node, end - last.offset);
      var pane = $('reader-scroll');
      pane.scrollTop += range.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientHeight / 3;
      lastScroll = pane.scrollTop;
      if (window.CSS && CSS.highlights && window.Highlight) CSS.highlights.set('reader-match', new Highlight(range));
      savePlace();
      return;
    }
  }

  function renderArticle(volData, place) {
    var arts = volData.articles || [];
    var idx = arts.findIndex(function (a) { return a.n === state.n; });
    if (idx < 0) throw new Error('未找到该篇目');
    var art = arts[idx];

    var key = keyOf(state.vol, art.n);
    if (!readSet[key]) {
      readSet[key] = 'reading';
      saveJson(STORAGE_READ, readSet);
    }
    updateHash();

    document.title = art.title + ' · ' + volData.vol_name + ' · 1980《十万个为什么》';
    var html = '';
    $('btn-bookmark').disabled = false;
    showBookmark(!!bookmarks[keyOf(state.vol, art.n)]);

    // Article Heading
    html += '<div class="art-header">';
    html += '<h1 class="art-title">' + renderTypeset(art.title, art.title_py, art.math && art.math.title, 0) + '</h1>';
    if (art.author) html += '<p class="art-byline">' + esc(art.author) + '</p>';
    html += '</div>';

    // Body Text: Kids Edition OR 1980 Original Edition
    var useKids = state.kids && art.kids_edition;
    var placedIllustrations = {};
    if (state.kids && !art.kids_edition) {
      html += '<div class="kids-banner"><span>当前分册尚未生成少儿版，以下为您展示 1980 原文（可开启「拼音」辅助阅读）。</span></div>';
    }

    if (useKids) {
      html += '<div class="kids-banner">' +
                '<span>🌱 <strong>少儿精编版</strong>（适合 6–10 岁亲子共读 · 支持上方「拼音」逐字注音）</span>' +
                '<button class="text-link" id="btn-switch-orig">切换回 1980 原文 →</button>' +
              '</div>';
      html += '<div class="kids-intro' + (state.pinyin ? ' with-pinyin' : '') + '">' +
                renderRuby(art.kids_edition.intro, art.kids_edition.intro_py) +
              '</div>';
      html += '<div class="prose' + (state.pinyin ? ' with-pinyin' : '') + '">';
      art.kids_edition.paras.forEach(function (p, i) {
        var py = (art.kids_edition.paras_py || [])[i] || '';
        html += '<p>' + renderRuby(p, py) + '</p>';
      });
      html += '</div>';
    } else {
      html += '<div class="prose' + (state.pinyin ? ' with-pinyin' : '') + '">';
      art.paras.forEach(function (p, i) {
        var chars = Array.from(p);
        var syls = ((art.paras_py || [])[i] || '').split(' ');
        var anchors = [];
        (art.illustrations || []).forEach(function (it, idx) {
          if (it.after_para === i && Number.isInteger(it.after_char) && it.after_char > 0 && it.after_char <= chars.length) {
            anchors.push({ end: it.after_char, item: it, index: idx });
          }
        });
        anchors.sort(function (a, b) { return a.end - b.end || a.index - b.index; });
        var start = 0, pyIndex = 0;
        function addText(end) {
          if (end <= start) return;
          var chunk = chars.slice(start, end).join('');
          var hanCount = Array.from(chunk).filter(function (ch) { return HAN_RE.test(ch); }).length;
          html += '<p' + (start ? ' class="prose-continuation"' : '') + '>' +
            renderTypeset(chunk, syls.slice(pyIndex, pyIndex + hanCount).join(' '), art.math && art.math[i], start) + '</p>';
          pyIndex += hanCount;
          start = end;
        }
        anchors.forEach(function (anchor) {
          addText(anchor.end);
          html += illustrationFigure(anchor.item, anchor.index, true, art.title);
          placedIllustrations[anchor.index] = true;
        });
        addText(chars.length);
      });
      html += '</div>';
    }

    // Original 1980 Illustrations
    if (art.illustrations && art.illustrations.some(function (_, i) { return !placedIllustrations[i]; })) {
      html += '<div class="illus-gallery">';
      art.illustrations.forEach(function (it, i) {
        if (!placedIllustrations[i]) html += illustrationFigure(it, i, false, art.title);
      });
      html += '</div>';
    }

    // Kids Fun Question
    if (useKids && art.kids_edition.fun_question) {
      html += '<section class="fun-question-card">' +
                '<div class="fun-q-title">💡 亲子小思考</div>' +
                '<p class="fun-q-text">' + keepTemperatures(esc(art.kids_edition.fun_question)) + '</p>' +
              '</section>';
    }

    // Contemporary knowledge update
    if (art.enriched && art.modern_science) {
      var m = art.modern_science;
      html += '<section class="modern-card status-' + esc(m.status) + '">' +
                '<h2 class="modern-eyebrow">当代知识更新</h2>' +
                '<h3 class="modern-headline">' + keepTemperatures(esc(m.headline)) + '</h3>' +
                '<p class="modern-text">' + keepTemperatures(esc(m.update_text)) + '</p>' +
                '<div class="modern-milestone">参考学科 / 里程碑：' + keepTemperatures(esc(m.milestone)) + '</div>' +
                scienceSources(m) +
              '</section>';
    }

    html += relatedReading(art);

    $('article-content').innerHTML = html;

    // Bind dynamic handlers inside article
    var swOrig = $('btn-switch-orig');
    if (swOrig) {
      swOrig.onclick = function () { changeEdition(false); };
    }

    $('article-content').querySelectorAll('.ext-link').forEach(function (el) {
      el.onclick = function () {
        var lk = art.cross_links[parseInt(el.dataset.linkIdx, 10)];
        if (!lk) return;
        state.historyStack.push({ vol: state.vol, volName: volData.vol_name, n: art.n, title: art.title, place: capturePlace() });
        navigateTo(lk.target_vol, lk.target_n);
      };
    });

    var figures = $('article-content').querySelectorAll('.illus-figure');
    figures.forEach(function (fig) {
      var image = fig.querySelector('img');
      var it = art.illustrations[Number(fig.dataset.illusIdx)];
      if (image.classList.contains('inline-vector')) {
        image.onerror = function () {
          image.onerror = null;
          image.classList.remove('inline-vector', 'color-plate');
          image.removeAttribute('height');
          image.removeAttribute('width');
          image.src = illustrationURL(it);
          fig.querySelector('.illus-compare').textContent = '看矢量图';
        };
      }
      image.onkeydown = function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          image.click();
        }
      };
      fig.onclick = function (e) {
        if (!it) return;
        var compare = e.target.closest('.illus-compare');
        var vector = image.classList.contains('inline-vector');
        showIllustration(art, figures, fig, compare || image, vector !== !!compare ? 'redraw' : 'ink');
      };
    });

    // Footer Prev / Next
    var rows = CATALOG[state.vol].toc;
    var pos = rows.findIndex(function (row) { return row[0] === art.n; });
    var prev = rows[pos - 1], next = rows[pos + 1];
    var footHtml = prev
      ? '<button class="foot-nav-btn" id="foot-prev">← 上一篇：' + esc(prev[1]) + '</button>'
      : '<span></span>';
    if (scansAvailable() && volData.has_scans) {
      footHtml += '<button class="nav-chip" id="foot-scan">对照 1980 原书第 ' + art.page + ' 页</button>';
    } else {
      footHtml += '<span></span>';
    }
    if (next) {
      footHtml += '<button class="foot-nav-btn" id="foot-next">下一篇：' + esc(next[1]) + ' →</button>';
    }
    $('sheet-footer').innerHTML = footHtml;
    if (prev) $('foot-prev').onclick = function () { navigateTo(state.vol, prev[0]); };
    if (next) $('foot-next').onclick = function () { navigateTo(state.vol, next[0]); };
    prepareNextBatch(next && next[0]);
    if ($('foot-scan')) $('foot-scan').onclick = function () {
      state.scanOpen = true;
      state.scanPage = art.page;
      syncControlsUI();
      renderScanPane(volData);
    };

    // Update scan pane if open
    state.scanPage = art.page;
    if (state.scanOpen) renderScanPane(volData);

    // Sync active TOC item and ensure it is visible in the sidebar
    showCompletion();
    syncToc();
    restorePlace(place || positions[editionKey()]);
  }

  function showBookmark(saved) {
    var btn = $('btn-bookmark');
    btn.setAttribute('aria-pressed', String(saved));
    btn.title = saved ? '移除书签' : '添加书签';
    btn.setAttribute('aria-label', btn.title);
  }

  function pad3(num) {
    var s = String(num);
    while (s.length < 3) s = '0' + s;
    return s;
  }

  function scansAvailable() {
    if (!MANIFEST || MANIFEST.public_web) return false;
    var vols = MANIFEST.volumes || [];
    for (var i = 0; i < vols.length; i++) {
      if (vols[i].has_scans) return true;
    }
    return false;
  }

  function renderScanFallback(body, volData, pdfPage) {
    if (MANIFEST && MANIFEST.public_web) {
      body.innerHTML =
        '<div class="scan-fallback">' +
          '<p>当前在线公开版未托管 1980 原书扫描页。</p>' +
          '<p>如需原书扫描页分屏对照，请按仓库说明在本地构建离线阅读器。</p>' +
        '</div>';
      return;
    }
    body.innerHTML =
      '<div class="scan-fallback">' +
        '<p>本册尚未检测到本地预渲染扫描图。</p>' +
        '<p>您可以直接点击上方 <strong>PDF ↗</strong> 打开本地 1980 扫描原件第 ' + pdfPage + ' 页，或运行：<br>' +
        '<code>.venv/bin/python scripts/render_scans.py --vol ' + esc(volData.vol_code) + '</code></p>' +
      '</div>';
  }

  function renderScanPane(volData) {
    var p = Math.max(1, Math.min(volData.total_pages, state.scanPage || 1));
    state.scanPage = p;
    var pdfPage = p + (volData.pdf_offset || 0);
    var pdfHref = '../source/pdfs/' + encodeURIComponent(volData.pdf_file) + '#page=' + pdfPage;
    $('scan-page-label').textContent = volData.vol_name + ' · 原书第 ' + p + ' 页（PDF 第 ' + pdfPage + ' 页）';
    var pdfBtn = $('btn-scan-pdf');
    pdfBtn.href = pdfHref;
    pdfBtn.classList.toggle('hidden', Boolean(MANIFEST && MANIFEST.public_web));
    $('btn-scan-prev').disabled = p <= 1;
    $('btn-scan-next').disabled = p >= volData.total_pages;

    var body = $('scan-body');
    if (scansAvailable() && volData.has_scans) {
      var imgSrc = 'scans/' + encodeURIComponent(volData.vol_code) + '/p' + pad3(p) + '.jpg';
      body.innerHTML = '';
      var img = document.createElement('img');
      img.src = imgSrc;
      img.alt = '1980 原书第 ' + p + ' 页扫描件';
      img.onerror = function () {
        renderScanFallback(body, volData, pdfPage);
      };
      body.appendChild(img);
    } else {
      renderScanFallback(body, volData, pdfPage);
    }
  }

  function navigateTo(volCode, articleN, place, hit) {
    var meta = getVolMeta(volCode);
    if (!meta) return;
    if (imageTrigger) closeIllustration();
    savePlace();
    if (window.CSS && CSS.highlights) CSS.highlights.delete('reader-match');
    $('btn-finish').classList.add('hidden');
    var request = ++navigationId;
    state.vol = volCode;
    state.n = articleN >= 1 && articleN <= meta.article_count ? articleN : 1;
    currentVolume = null;
    if (nextBatchObserver) nextBatchObserver.disconnect();
    $('btn-bookmark').disabled = true;
    $('sheet-footer').textContent = '';
    syncControlsUI();
    $('article-content').innerHTML = '<div class="loading-state">正在加载《' + esc(meta.vol_name) + '》…</div>';
    loadReading(volCode, state.n).then(function (volData) {
      if (request !== navigationId) return;
      currentVolume = volData;
      if (hit && (hit.field === 'k' || hit.field === 'b')) {
        state.kids = hit.field === 'k';
        savePrefs();
      }
      if (hit) place = { n: state.n, kids: state.kids, y: 0 };
      renderArticle(volData, place && place.kids === state.kids ? place : undefined);
      locateHit(hit);
      syncControlsUI();
    }).catch(function () {
      if (request !== navigationId) return;
      currentVolume = null;
      var msg = navigator.onLine === false ? '这篇文章尚未离线保存。' : '暂时无法加载这一篇。';
      $('article-content').innerHTML = '<div class="loading-state">' + msg +
          '<p><button class="nav-chip" id="retry-reading">重新加载</button> ' +
          '<button class="nav-chip" id="choose-book">打开书架</button></p></div>';
      $('retry-reading').onclick = function () { navigateTo(volCode, articleN, place, hit); };
      $('choose-book').onclick = function () { $('btn-shelf').click(); };
    });
  }

  function bindGlobalEvents() {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    $('reader-scroll').addEventListener('scroll', function () {
      if (!currentVolume) return;
      if (this.scrollTop > lastScroll && this.scrollTop > 0 &&
          this.scrollHeight - this.clientHeight - this.scrollTop <= 5) setComplete(true);
      lastScroll = this.scrollTop;
      clearTimeout(positionTimer);
      positionTimer = setTimeout(savePlace, 180);
    }, { passive: true });
    var pageWidth = window.innerWidth;
    window.addEventListener('resize', function () {
      if (pageWidth === window.innerWidth) return;
      pageWidth = window.innerWidth;
      var place = lastPlace(state.vol);
      if (currentVolume && place && place.n === state.n) restorePlace(place);
    });
    window.addEventListener('pagehide', savePlace);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) savePlace();
    });

    $('btn-bookmark').onclick = function () {
      var k = keyOf(state.vol, state.n);
      if (bookmarks[k]) { delete bookmarks[k]; toast('已移除书签'); }
      else { bookmarks[k] = 1; toast('已添加书签'); }
      saveJson(STORAGE_MARKS, bookmarks);
      showBookmark(!!bookmarks[k]);
      syncToc();
    };

    $('btn-shelf').onclick = function () {
      savePlace();
      shelfTrigger = this;
      renderShelf();
      $('app').setAttribute('inert', '');
      $('shelf-modal').classList.remove('hidden');
      $('btn-shelf-close').focus({ preventScroll: true });
    };
    $('btn-open-shelf-side').onclick = $('btn-shelf').onclick;
    $('btn-shelf-close').onclick = closeShelf;
    $('shelf-modal').onclick = function (e) { if (e.target === $('shelf-modal')) closeShelf(); };

    $('btn-finish').onclick = function () {
      setComplete(readSet[keyOf(state.vol, state.n)] !== 1);
    };
    var view = $('lightbox-view');
    view.addEventListener('touchstart', function (event) {
      swipe = event.touches.length === 1 && $('lightbox-img').getAttribute('aria-pressed') === 'false' &&
        (!window.visualViewport || window.visualViewport.scale <= 1) ? event.touches[0] : null;
    }, { passive: true });
    view.addEventListener('touchcancel', function () { swipe = null; }, { passive: true });
    view.addEventListener('touchend', function (event) {
      if (!swipe || !moveImage) return;
      var dx = event.changedTouches[0].clientX - swipe.clientX;
      var dy = event.changedTouches[0].clientY - swipe.clientY;
      swipe = null;
      if (Math.abs(dx) > 42 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        ignoreTapUntil = Date.now() + 350;
        moveImage(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
    $('lightbox-img').onclick = function (event) {
      if (event.detail && Date.now() < ignoreTapUntil) return;
      var zoom = this.getAttribute('aria-pressed') !== 'true';
      var view = $('lightbox-view');
      if (!zoom || !this.naturalWidth) {
        this.setAttribute('aria-pressed', 'false');
        view.scrollLeft = view.scrollTop = 0;
        return;
      }
      // Hit-test the contained picture, excluding letterboxing. Keyboard
      // activation zooms around the centre of the picture.
      var rect = this.getBoundingClientRect();
      var scale = Math.min(rect.width / this.naturalWidth, rect.height / this.naturalHeight);
      var w = this.naturalWidth * scale, h = this.naturalHeight * scale;
      var x = event.detail ? .5 + (event.clientX - rect.left - rect.width / 2) / w : .5;
      var y = event.detail ? .5 + (event.clientY - rect.top - rect.height / 2) / h : .5;
      this.style.setProperty('--diagram-zoom', Math.max(2 * w, view.clientWidth, this.naturalWidth * .32) + 'px');
      this.setAttribute('aria-pressed', 'true');
      view.scrollLeft = x * this.offsetWidth - view.clientWidth / 2;
      view.scrollTop = y * this.offsetHeight - view.clientHeight / 2;
    };
    $('lightbox-img').onkeydown = function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.click();
      }
    };
    $('btn-lightbox-close').onclick = closeIllustration;
    $('lightbox-modal').onclick = function (e) { if (e.target === $('lightbox-modal')) closeIllustration(); };

    $('vol-select').onchange = function () {
      openVolume(this.value);
    };

    $('btn-toc').onclick = function () {
      state.tocOpen = !state.tocOpen;
      syncControlsUI();
    };

    $('btn-pinyin').onclick = function () {
      var place = currentVolume && capturePlace();
      state.pinyin = !state.pinyin;
      savePrefs();
      syncControlsUI();
      if (currentVolume) renderArticle(currentVolume, place);
    };

    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.onclick = function () {
        var place = currentVolume && capturePlace();
        state.size = b.dataset.size;
        savePrefs();
        syncControlsUI();
        if (place) restorePlace(place);
      };
    });

    $('btn-kids').onclick = function () { changeEdition(!state.kids); };

    $('btn-scan').onclick = function () {
      state.scanOpen = !state.scanOpen;
      syncControlsUI();
      if (state.scanOpen && currentVolume) renderScanPane(currentVolume);
    };
    $('btn-scan-close').onclick = function () {
      state.scanOpen = false;
      syncControlsUI();
    };
    $('btn-scan-prev').onclick = function () {
      state.scanPage -= 1;
      if (currentVolume) renderScanPane(currentVolume);
    };
    $('btn-scan-next').onclick = function () {
      state.scanPage += 1;
      if (currentVolume) renderScanPane(currentVolume);
    };

    function setTheme(theme) {
      state.theme = theme;
      if (theme !== 'dark') state.dayTheme = theme;
      savePrefs();
      syncControlsUI();
    }

    $('btn-night').onclick = function () {
      setTheme(state.theme === 'dark' ? state.dayTheme : 'dark');
    };

    $('btn-theme').onclick = function () {
      var i = THEMES.findIndex(function (t) { return t.id === state.theme; });
      setTheme(THEMES[(i + 1) % THEMES.length].id);
    };

    $('btn-print').onclick = function () { window.print(); };

    $('btn-share').onclick = function () {
      var url = location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { toast('已复制当前篇目链接'); }).catch(function () { toast('当前位置：#' + state.vol + '/' + state.n); });
      } else {
        toast('当前位置：#' + state.vol + '/' + state.n);
      }
    };

    $('btn-return-prev').onclick = function () {
      var prev = state.historyStack.pop();
      if (prev) navigateTo(prev.vol, prev.n, prev.place);
    };

    $('search-input').addEventListener('input', function () {
      state.searchQuery = this.value;
      ++tocRequest;
      clearTimeout(searchTimer);
      if (window.CSS && CSS.highlights) CSS.highlights.delete('reader-match');
      searchTimer = setTimeout(renderToc, 160);
    });

    window.addEventListener('why-library-change', savedBooksChanged);
    window.addEventListener('offline', savedBooksChanged);
    document.querySelectorAll('.scope-tab').forEach(function (tab) {
      tab.onclick = function () {
        showScope(tab.dataset.scope);
        renderToc();
      };
    });

    document.querySelectorAll('.pill').forEach(function (p) {
      p.onclick = function () {
        state.filter = p.dataset.filter;
        document.querySelectorAll('.pill').forEach(function (x) {
          x.classList.toggle('active', x === p);
        });
        renderToc();
      };
    });

    $('btn-jump-current').onclick = scrollTocToActive;

    window.addEventListener('hashchange', function () {
      var target = parseHash();
      if (target) navigateTo(target.vol, target.n);
    });

    window.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
      var modal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (modal) {
        if (moveImage && modal.id === 'lightbox-modal' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          moveImage(e.key === 'ArrowLeft' ? -1 : 1);
        } else if (e.key === 'Escape') {
          if (modal.id === 'shelf-modal') closeShelf();
          else if (modal.id === 'lightbox-modal') closeIllustration();
          else modal.classList.add('hidden');
        }
        return;
      }
      if (e.key === 't' || e.key === 'T' || (e.key === 'Escape' && state.tocOpen)) {
        if (e.repeat) return;
        e.preventDefault();
        $('btn-toc').click();
        $('btn-toc').focus({ preventScroll: true });
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var link = $(e.key === 'ArrowLeft' ? 'foot-prev' : 'foot-next');
        if (link) link.click();
      } else if (e.key === 'p' || e.key === 'P') {
        $('btn-pinyin').click();
      } else if (e.key === 'k' || e.key === 'K') {
        $('btn-kids').click();
      } else if (e.key === 's' || e.key === 'S') {
        if (scansAvailable()) $('btn-scan').click();
      } else if (e.key === '/') {
        e.preventDefault();
        state.tocOpen = true;
        syncControlsUI();
        $('search-input').focus();
      }
    });
  }

  function init() {
    if (!MANIFEST) {
      $('article-content').innerHTML = '<div class="loading-state">缺少数据文件 web/data/manifest.js，请先运行 build_dataset.py。</div>';
      return;
    }
    if (MANIFEST.stats && MANIFEST.stats.total_articles) {
      showScope('vol');
      var allTab = document.querySelector('.scope-tab[data-scope="all"]');
      if (allTab) {
        allTab.textContent = '全套 ' + MANIFEST.stats.volumes + ' 册';
        allTab.title = '全套 ' + MANIFEST.stats.total_articles + ' 篇';
      }
    }
    loadPrefs();
    populateVolSelect();
    var target = parseHash();
    var code = target ? target.vol : lastPlace(positions.last) ? positions.last : state.vol;
    var place = lastPlace(code);
    var n = target ? target.n : place ? place.n : state.n;
    bindGlobalEvents();
    navigateTo(code, n, place);
    // Start the optional offline library after the reading UI is ready.
    if (MANIFEST.offline && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        var script = document.createElement('script');
        script.src = 'assets/library.js?v=16';
        document.head.appendChild(script);
      }, { once: true });
    }
  }

  init();
})();
