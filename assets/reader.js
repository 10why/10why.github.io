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

  // Each volume remembers one place. Never change it while a new article is loading.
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
    positions[state.vol] = capturePlace();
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

  function redrawLabel(it) {
    return isDiagram(it) ? '矢量图' : 'AI 重绘';
  }

  function illustrationFigure(it, index, inline, title) {
    var wide = inline && it.display === 'wide';
    var dimensions = '';
    if (it.width && it.height) {
      // Respect the existing height limit without stretching tall figures.
      var height = wide ? it.height : Math.min(it.height, 920);
      var width = Math.round(it.width * height / it.height);
      dimensions = ' width="' + width + '" height="' + height + '"';
    }
    return '<figure class="illus-figure' + (inline ? ' illus-inline' : '') + (wide ? ' illus-wide' : '') + '" data-illus-idx="' + index + '">' +
      '<img src="' + esc(illustrationURL(it)) + '" alt="' + esc(it.caption || title) + '"' + dimensions + ' loading="lazy" tabindex="0" role="button" aria-haspopup="dialog">' +
      '<figcaption class="illus-caption">' + esc(illustrationCaption(it)) +
      (it.redraw ? '<button type="button" class="illus-compare" aria-haspopup="dialog">' + (isDiagram(it) ? '看矢量图' : '看 AI 重绘') + '</button>' : '') +
      '</figcaption></figure>';
  }

  var imageTrigger;
  function showIllustration(it, title, trigger, initial) {
    var img = $('lightbox-img'), panel = $('lightbox-modal');
    var versions = $('image-versions');
    var buttons = versions.querySelectorAll('button');
    imageTrigger = trigger;
    function select(version) {
      buttons.forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.version === version));
      });
      img.dataset.version = version;
      img.alt = (version === 'redraw' ? redrawLabel(it) + ' · ' : '') + (it.caption || title);
      img.setAttribute('aria-pressed', 'false');
      var url = illustrationURL(it, version);
      if (img.getAttribute('src') !== url) img.src = url;
      $('lightbox-view').scrollTop = $('lightbox-view').scrollLeft = 0;
    }
    img.onerror = function () {
      if (img.dataset.version === 'redraw') {
        select('ink');
        toast('重绘图暂时不可用，已显示原图。');
      }
    };
    var inner = panel.querySelector('.lightbox-inner');
    inner.classList.toggle('has-redraw', !!it.redraw);
    inner.classList.toggle('has-diagram', isDiagram(it));
    if (isDiagram(it)) {
      // Use a stable frame when switching between scan and vector.
      var scan = trigger.closest('figure').querySelector('img');
      var ratio = it.height / it.width || scan.naturalHeight / scan.naturalWidth || 1;
      inner.style.setProperty('--diagram-scale', String(ratio));
    }
    $('lightbox-caption').textContent = illustrationCaption(it);
    versions.classList.toggle('hidden', !it.redraw);
    buttons.forEach(function (button) {
      if (button.dataset.version === 'redraw') button.textContent = redrawLabel(it);
      button.onclick = function () { select(button.dataset.version); };
    });
    select(initial);
    $('app').setAttribute('inert', '');
    panel.classList.remove('hidden');
    $('btn-lightbox-close').focus({ preventScroll: true });
  }

  function closeIllustration() {
    $('lightbox-modal').classList.add('hidden');
    $('app').removeAttribute('inert');
    if (imageTrigger) imageTrigger.focus({ preventScroll: true });
    imageTrigger = null;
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
    renderToc();
    var active = $('toc-list').querySelector('.toc-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function renderToc() {
    var request = ++tocRequest;
    var vol = state.vol;
    var all = state.searchScope === 'all';
    var listEl = $('toc-list');
    var q = state.searchQuery.trim().replace(/°\s*c/gi, '℃').toLowerCase();
    var volumes = all ? MANIFEST.volumes : [getVolMeta(vol)];
    var tasks = [];

    // Titles, bookmarks and filters work without downloading any search text.
    if (all && volumes.some(function (v) { return !CATALOG[v.vol_code]; })) {
      tasks.push(loadScript('catalog').then(function () {
        if (volumes.some(function (v) { return !window.SWHY_CATALOG[v.vol_code]; })) {
          throw new Error('目录加载失败');
        }
        CATALOG = window.SWHY_CATALOG;
      }));
    }
    var index = window.SWHY_SEARCH || (!all && PARTS[vol + '/search']);
    if (q && !index) {
      if (all || !MANIFEST.batch_size) {
        tasks.push(loadScript('search_index').then(function () {
          if (!window.SWHY_SEARCH) throw new Error('搜索索引加载失败');
        }));
      } else {
        tasks.push(loadPart(vol, 'search'));
      }
    }
    if (tasks.length) {
      Promise.all(tasks).then(function () {
        if (request === tocRequest) renderToc();
      }, function () {
        if (request !== tocRequest) return;
        $('toc-count').textContent = '仅显示已加载的题目';
        var retry = document.createElement('button');
        retry.className = 'text-link';
        retry.textContent = '加载失败，点此重试';
        retry.onclick = renderToc;
        listEl.prepend(retry);
      });
    }

    var matched = Object.create(null);
    if (q && index) {
      index.forEach(function (e) {
        if (!all && e.v !== vol) return;
        var text = e.t + ' ' + e.c + ' ' + e.s + ' ' + e.b + (all ? ' ' + e.vn : '');
        if (text.toLowerCase().indexOf(q) !== -1) matched[keyOf(e.v, e.n)] = true;
      });
    }
    var items = [];
    volumes.forEach(function (v) {
      var code = v.vol_code;
      var cat = CATALOG[code];
      if (!cat) return;
      cat.toc.forEach(function (row) {
        var key = keyOf(code, row[0]);
        if (state.filter === 'kid' && row[4] !== '低龄友好') return;
        if (state.filter === 'revised' && row[5] !== 'revised') return;
        if (state.filter === 'bookmark' && !bookmarks[key]) return;
        if (q && !(index ? matched[key] : row[1].toLowerCase().includes(q))) return;
        items.push({ v: code, vn: cat.vol_name, n: row[0], t: row[1], math: row[6] });
      });
    });
    var total = items.length;
    if (all) items = items.slice(0, q ? 200 : 250);
    $('toc-count').textContent = tasks.length ? (q ? '正在检索正文…' : '正在加载目录…')
      : all ? (q ? '命中 ' + total + ' 篇（全套）' : '全套显示 ' + items.length + ' / ' + total + ' 篇')
      : total + ' 篇';

    listEl.innerHTML = '';
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'toc-empty';
      empty.textContent = tasks.length ? '正在加载…' : state.filter === 'bookmark' && !q
        ? '还没有书签。点击正文右上角的书签图标，就能把文章收在这里。'
        : '没有匹配的篇目';
      listEl.appendChild(empty);
      updateProgress();
      return;
    }

    var frag = document.createDocumentFragment();
    items.forEach(function (it) {
      var btn = document.createElement('button');
      var isAct = it.v === state.vol && it.n === state.n;
      btn.className = 'toc-item' + (isAct ? ' active' : '');
      btn.dataset.vol = it.v;
      btn.dataset.n = String(it.n);

      if (isAct) btn.setAttribute('aria-current', 'true');
      var marker = bookmarks[keyOf(it.v, it.n)]
        ? '<svg class="bookmark-icon toc-bookmark" width="12" height="16" role="img" aria-label="已加书签"><use href="#bookmark-shape"/></svg>'
        : '';
      // The number belongs to the article, even in a filtered list.
      btn.innerHTML =
        '<span class="toc-number">' + it.n + '.</span> ' +
        '<span class="toc-item-main">' + renderTypeset(it.t, '', it.math, 0) +
          (state.searchScope === 'all' ? '<span class="toc-item-sub">' + esc(it.vn) + '</span>' : '') +
        '</span>' + marker;

      btn.onclick = function () {
        navigateTo(it.v, it.n);
        if (window.innerWidth <= 980) {
          state.tocOpen = false;
          syncControlsUI();
        }
      };
      frag.appendChild(btn);
    });
    listEl.appendChild(frag);
    updateProgress();
  }

  function updateProgress() {
    var cat = CATALOG[state.vol];
    var total = cat ? cat.toc.length : 0;
    var done = 0;
    if (cat) {
      cat.toc.forEach(function (r) {
        if (readSet[keyOf(state.vol, r[0])]) done++;
      });
    }
    var pct = total ? Math.round((done / total) * 100) : 0;
    $('read-progress-label').textContent = '本册已读 ' + done + ' / ' + total;
    $('read-progress-pct').textContent = pct + '%';
    $('read-progress-fill').style.width = pct + '%';
  }

  function scrollTocToActive() {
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

  function renderArticle(volData, place) {
    var arts = volData.articles || [];
    var idx = arts.findIndex(function (a) { return a.n === state.n; });
    if (idx < 0) throw new Error('未找到该篇目');
    var art = arts[idx];

    // Mark read
    readSet[keyOf(state.vol, art.n)] = 1;
    saveJson(STORAGE_READ, readSet);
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
              '</section>';
    }

    html += relatedReading(art);

    $('article-content').innerHTML = html;

    // Bind dynamic handlers inside article
    var swOrig = $('btn-switch-orig');
    if (swOrig) {
      swOrig.onclick = function () {
        state.kids = false;
        savePrefs();
        syncControlsUI();
        renderArticle(volData);
      };
    }

    $('article-content').querySelectorAll('.ext-link').forEach(function (el) {
      el.onclick = function () {
        var lk = art.cross_links[parseInt(el.dataset.linkIdx, 10)];
        if (!lk) return;
        state.historyStack.push({ vol: state.vol, volName: volData.vol_name, n: art.n, title: art.title, place: capturePlace() });
        navigateTo(lk.target_vol, lk.target_n);
      };
    });

    $('article-content').querySelectorAll('.illus-figure').forEach(function (fig) {
      var image = fig.querySelector('img');
      image.onkeydown = function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          image.click();
        }
      };
      fig.onclick = function (e) {
        var it = art.illustrations[parseInt(fig.dataset.illusIdx, 10)];
        if (!it) return;
        var compare = e.target.closest('.illus-compare');
        showIllustration(it, art.title, compare || image, compare ? 'redraw' : 'ink');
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
    syncToc();
    restorePlace(place);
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

  function navigateTo(volCode, articleN, place) {
    var meta = getVolMeta(volCode);
    if (!meta) return;
    savePlace();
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
      renderArticle(volData, place);
      syncControlsUI();
    }).catch(function () {
      if (request !== navigationId) return;
      currentVolume = null;
      var msg = navigator.onLine === false ? '这篇文章尚未离线保存。' : '暂时无法加载这一篇。';
      $('article-content').innerHTML = '<div class="loading-state">' + msg +
          '<p><button class="nav-chip" id="retry-reading">重新加载</button> ' +
          '<button class="nav-chip" id="choose-book">打开书架</button></p></div>';
      $('retry-reading').onclick = function () { navigateTo(volCode, articleN, place); };
      $('choose-book').onclick = function () { $('btn-shelf').click(); };
    });
  }

  function bindGlobalEvents() {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    $('reader-scroll').addEventListener('scroll', function () {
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

    $('lightbox-img').onclick = function (event) {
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
      this.style.setProperty('--diagram-zoom', Math.max(2 * w, this.naturalWidth * .32) + 'px');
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

    $('btn-kids').onclick = function () {
      state.kids = !state.kids;
      savePrefs();
      syncControlsUI();
      if (currentVolume) renderArticle(currentVolume);
    };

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
      renderToc();
    });

    document.querySelectorAll('.scope-tab').forEach(function (tab) {
      tab.onclick = function () {
        state.searchScope = tab.dataset.scope;
        document.querySelectorAll('.scope-tab').forEach(function (t) {
          t.classList.toggle('active', t === tab);
        });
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
        if (e.key === 'Escape') {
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
      var allTab = document.querySelector('.scope-tab[data-scope="all"]');
      if (allTab) {
        allTab.textContent = '全套' + MANIFEST.stats.volumes + '册 (' + MANIFEST.stats.total_articles + '篇)';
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
        script.src = 'assets/library.js?v=13';
        document.head.appendChild(script);
      }, { once: true });
    }
  }

  init();
})();
