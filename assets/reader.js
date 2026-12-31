/* 《十万个为什么》1980 年版 · 现代离线阅读器逻辑
 * 支持：全14册无缝切换、逐字拼音、少儿版、注记分层、跨学科互链与返回、1980 原页扫描对照、书签与阅读进度
 */
(function () {
  'use strict';

  var MANIFEST = window.SWHY_MANIFEST;
  var CATALOG = window.SWHY_CATALOG || {};
  var SEARCH = window.SWHY_SEARCH || [];
  var VOL_CACHE = window.SWHY_VOL || {};

  var $ = function (id) { return document.getElementById(id); };
  var HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

  var STORAGE_PREFS = 'swhy1980_prefs_v1';
  var STORAGE_MARKS = 'swhy1980_bookmarks_v1';
  var STORAGE_READ = 'swhy1980_read_v1';

  var NOTE_MODES = [
    { id: 'layered', label: '注记:分层' },
    { id: 'minimal', label: '注记:精简' },
    { id: 'off', label: '纯正文' }
  ];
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
    noteMode: 'layered',
    kids: false,
    tocOpen: window.innerWidth > 980,
    scanOpen: false,
    scanPage: 1,
    theme: 'paper',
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

  function loadPrefs() {
    var p = loadJson(STORAGE_PREFS, null);
    if (!p) return;
    if (typeof p.pinyin === 'boolean') state.pinyin = p.pinyin;
    if (p.size) state.size = p.size;
    if (p.noteMode) state.noteMode = p.noteMode;
    if (typeof p.kids === 'boolean') state.kids = p.kids;
    if (p.theme) state.theme = p.theme;
  }
  function savePrefs() {
    saveJson(STORAGE_PREFS, {
      pinyin: state.pinyin,
      size: state.size,
      noteMode: state.noteMode,
      kids: state.kids,
      theme: state.theme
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

  function renderRuby(text, pyStr) {
    if (!state.pinyin || !pyStr) return esc(text);
    var syls = pyStr.split(' ');
    var idx = 0;
    var out = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (HAN_RE.test(ch)) {
        var py = idx < syls.length ? syls[idx++] : '';
        out += '<ruby>' + esc(ch) + '<rt>' + esc(py) + '</rt></ruby>';
      } else {
        out += esc(ch);
      }
    }
    return out;
  }

  function illustrationCaption(it, fallback) {
    var caption = it.caption || fallback;
    var page = '第 ' + it.page + ' 页';
    if (!caption) return '原书' + page + '插图';
    if (caption.replace(/\s/g, '').includes('第' + it.page + '页')) return caption;
    return caption + '（' + (fallback ? '1980 ' : '') + '原书' + page + '）';
  }

  function illustrationFigure(it, index, inline, title) {
    return '<figure class="illus-figure' + (inline ? ' illus-inline' : '') + (inline && it.display === 'wide' ? ' illus-wide' : '') + '" data-illus-idx="' + index + '">' +
      '<img src="' + esc(it.src) + '" alt="' + esc(it.caption || title) + '" loading="lazy">' +
      '<figcaption class="illus-caption">' + esc(illustrationCaption(it)) + '</figcaption></figure>';
  }

  function loadVolScript(volCode) {
    if (VOL_CACHE[volCode]) return Promise.resolve(VOL_CACHE[volCode]);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'data/vols/' + encodeURIComponent(volCode) + '.js?v=2';
      s.onload = function () {
        VOL_CACHE = window.SWHY_VOL || {};
        if (VOL_CACHE[volCode]) resolve(VOL_CACHE[volCode]);
        else reject(new Error('分册数据为空：' + volCode));
      };
      s.onerror = function () { reject(new Error('无法加载分册：' + volCode)); };
      document.head.appendChild(s);
    });
  }

  function getVolMeta(volCode) {
    return (MANIFEST.volumes || []).find(function (v) { return v.vol_code === volCode; }) || null;
  }

  function keyOf(vol, n) { return vol + '#' + n; }

  function parseHash() {
    var h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!h) return;
    var parts = h.split('/');
    if (parts.length >= 2 && CATALOG[parts[0]]) {
      state.vol = parts[0];
      var num = parseInt(parts[1], 10);
      if (!isNaN(num) && num >= 1) state.n = num;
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
    sidebar.inert = !state.tocOpen;

    var btnPy = $('btn-pinyin');
    btnPy.classList.toggle('active', state.pinyin);
    btnPy.setAttribute('aria-pressed', String(state.pinyin));

    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.size === state.size);
    });

    var nm = NOTE_MODES.find(function (m) { return m.id === state.noteMode; }) || NOTE_MODES[0];
    var btnNotes = $('btn-notes');
    btnNotes.textContent = nm.label;
    btnNotes.classList.toggle('active', state.noteMode !== 'off');
    btnNotes.setAttribute('aria-pressed', String(state.noteMode !== 'off'));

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
      var btn = document.createElement('button');
      btn.className = 'book-tile' + (v.vol_code === state.vol ? ' current' : '');
      btn.innerHTML =
        '<div class="book-cover-wrap">' +
          '<img src="' + esc(v.cover) + '" alt="' + esc(v.vol_name) + '封面" loading="lazy">' +
          '<span class="book-ribbon' + (v.enriched ? '' : ' base') + '">' +
            (v.enriched ? 'AI 精编全册' : '基础电子版') +
          '</span>' +
        '</div>' +
        '<div class="book-tile-name">' + esc(v.vol_name) + '</div>' +
        '<div class="book-tile-meta">' + v.article_count + ' 篇 · ' + v.total_pages + ' 页</div>';
      btn.onclick = function () {
        $('shelf-modal').classList.add('hidden');
        if (v.vol_code !== state.vol) {
          navigateTo(v.vol_code, 1, false);
        }
      };
      grid.appendChild(btn);
    });
  }

  function renderToc() {
    var listEl = $('toc-list');
    var q = state.searchQuery.trim().toLowerCase();
    var items = [];

    if (state.searchScope === 'all') {
      items = SEARCH.filter(function (e) {
        if (q && (e.t + ' ' + e.c + ' ' + e.s + ' ' + e.b + ' ' + e.vn).toLowerCase().indexOf(q) === -1) return false;
        if (state.filter === 'kid') return e.lvl === '低龄友好';
        if (state.filter === 'revised') return e.ms === 'revised';
        if (state.filter === 'bookmark') return !!bookmarks[keyOf(e.v, e.n)];
        return true;
      }).slice(0, q ? 200 : 250);
      $('toc-count').textContent = q ? '命中 ' + items.length + ' 篇（全套）' : '全套显示 ' + items.length + ' / ' + SEARCH.length + ' 篇';
    } else {
      var cat = CATALOG[state.vol];
      var toc = (cat && cat.toc) || [];
      var volSearchMap = {};
      if (q) {
        SEARCH.forEach(function (e) {
          if (e.v === state.vol) volSearchMap[e.n] = (e.t + ' ' + e.c + ' ' + e.s + ' ' + e.b).toLowerCase();
        });
      }
      items = toc.filter(function (row) {
        var n = row[0], title = row[1], lvl = row[4], ms = row[5];
        if (state.filter === 'kid' && lvl !== '低龄友好') return false;
        if (state.filter === 'revised' && ms !== 'revised') return false;
        if (state.filter === 'bookmark' && !bookmarks[keyOf(state.vol, n)]) return false;
        if (q) {
          var hay = volSearchMap[n] || title.toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      }).map(function (row) {
        return { v: state.vol, vn: cat.vol_name, n: row[0], t: row[1] };
      });
      $('toc-count').textContent = items.length + ' 篇';
    }

    listEl.innerHTML = '';
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'toc-empty';
      empty.textContent = state.filter === 'bookmark' && !q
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
        '<span class="toc-item-main">' + esc(it.t) +
          (state.searchScope === 'all' ? '<span class="toc-item-sub">' + esc(it.vn) + '</span>' : '') +
        '</span>' + marker;

      btn.onclick = function () {
        navigateTo(it.v, it.n, false);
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

  function statusMeta(st) {
    if (st === 'revised') return { label: '知识更新 · 1980→今', cls: 'badge-revised', cardCls: 'status-revised' };
    if (st === 'expanded') return { label: '前沿拓展 · 1980→今', cls: 'badge-expanded', cardCls: 'status-expanded' };
    return { label: '结论延续 · 1980→今', cls: 'badge-confirmed', cardCls: 'status-confirmed' };
  }

  function relatedReading(art) {
    if (state.noteMode !== 'layered' || !art.cross_links || !art.cross_links.length) return '';
    var links = art.cross_links.map(function (lk, i) {
      var location = lk.target_n + ' 篇';
      return '<button class="ext-link" data-link-idx="' + i + '">' +
               '<div class="ext-link-top">' +
                 '<span class="ext-link-title">' + esc(lk.target_title) + '</span>' +
                 '<span class="ext-link-meta">另见《' + esc(lk.target_vol_name) + '》 · 第 ' + location + ' · 关联「' + esc(lk.bridge_topic) + '」</span>' +
               '</div>' +
               '<div class="ext-link-reason">' + esc(lk.reason) + '</div>' +
             '</button>';
    }).join('');
    var list = '<div class="ext-list">' + links + '</div>';
    return '<details class="related-reading"><summary>延伸阅读</summary>' + list + '</details>';
  }

  function renderArticle(volData) {
    var arts = volData.articles || [];
    var idx = arts.findIndex(function (a) { return a.n === state.n; });
    if (idx < 0) { idx = 0; state.n = arts[0].n; }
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
    html += '<h1 class="art-title">' + renderRuby(art.title, art.title_py) + '</h1>';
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
            renderRuby(chunk, syls.slice(pyIndex, pyIndex + hanCount).join(' ')) + '</p>';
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
                '<p class="fun-q-text">' + esc(art.kids_edition.fun_question) + '</p>' +
              '</section>';
    }

    // Modern Science Progress Card (当代科学进展 1980 → 今)
    if (art.enriched && art.modern_science && state.noteMode !== 'off') {
      var m = art.modern_science;
      var sm2 = statusMeta(m.status);
      html += '<section class="modern-card ' + sm2.cardCls + '">' +
                '<div class="modern-head">' +
                  '<span class="modern-eyebrow">当代科学进展（1980 → 今）</span>' +
                  '<span class="badge ' + sm2.cls + '">' + esc(sm2.label) + '</span>' +
                '</div>' +
                '<h3 class="modern-headline">' + esc(m.headline) + '</h3>' +
                '<p class="modern-text">' + esc(m.update_text) + '</p>' +
                '<div class="modern-milestone">参考学科 / 里程碑：' + esc(m.milestone) + '</div>' +
              '</section>';
    }

    html += relatedReading(art);

    // Proofread Audit Trail
    if (art.enriched && (art.proof_notes && art.proof_notes.length || art.raw_title !== art.title)) {
      var cnt = (art.proof_notes ? art.proof_notes.length : 0) + (art.raw_title !== art.title ? 1 : 0);
      html += '<details class="proof-details"><summary>精校记录：已修正 ' + cnt + ' 处扫描 OCR 误差（保留 1980 原书用字习惯）</summary><ul class="proof-list">';
      if (art.raw_title !== art.title) {
        html += '<li>标题对照原书目录修订：<code>' + esc(art.raw_title) + '</code> → <code>' + esc(art.title) + '</code></li>';
      }
      (art.proof_notes || []).forEach(function (fx) {
        html += '<li><code>' + esc(fx.from) + '</code> → <code>' + esc(fx.to) + '</code>' + (fx.why ? '（' + esc(fx.why) + '）' : '') + '</li>';
      });
      html += '</ul></details>';
    }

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
        state.historyStack.push({ vol: state.vol, volName: volData.vol_name, n: art.n, title: art.title });
        navigateTo(lk.target_vol, lk.target_n, true);
      };
    });

    $('article-content').querySelectorAll('.illus-figure').forEach(function (fig) {
      fig.onclick = function () {
        var it = art.illustrations[parseInt(fig.dataset.illusIdx, 10)];
        if (!it) return;
        $('lightbox-img').src = it.src;
        $('lightbox-caption').textContent = illustrationCaption(it, art.title);
        $('lightbox-modal').classList.remove('hidden');
      };
    });

    // Footer Prev / Next
    var footHtml = '';
    if (idx > 0) {
      var prevA = arts[idx - 1];
      footHtml += '<button class="foot-nav-btn" id="foot-prev">← 上一篇：' + esc(prevA.title) + '</button>';
    } else {
      footHtml += '<span></span>';
    }
    if (scansAvailable() && volData.has_scans) {
      footHtml += '<button class="nav-chip" id="foot-scan">对照 1980 原书第 ' + art.page + ' 页</button>';
    } else {
      footHtml += '<span></span>';
    }
    if (idx < arts.length - 1) {
      var nextA = arts[idx + 1];
      footHtml += '<button class="foot-nav-btn" id="foot-next">下一篇：' + esc(nextA.title) + ' →</button>';
    }
    $('sheet-footer').innerHTML = footHtml;
    if ($('foot-prev')) $('foot-prev').onclick = function () { navigateTo(state.vol, arts[idx - 1].n, false); };
    if ($('foot-next')) $('foot-next').onclick = function () { navigateTo(state.vol, arts[idx + 1].n, false); };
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
    renderToc();
    var actEl = $('toc-list').querySelector('.toc-item.active');
    if (actEl) actEl.scrollIntoView({ block: 'nearest' });
    $('reader-scroll').scrollTop = 0;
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

  function navigateTo(volCode, articleN, keepReturnCrumb) {
    if (!keepReturnCrumb && volCode === state.vol) {
      // keep stack only when returning or jumping across links
    }
    state.vol = volCode;
    state.n = articleN;
    $('btn-bookmark').disabled = true;
    $('sheet-footer').textContent = '';
    syncControlsUI();
    $('article-content').innerHTML = '<div class="loading-state">正在加载《' + esc((getVolMeta(volCode) || {}).vol_name || volCode) + '》…</div>';
    loadVolScript(volCode).then(function (volData) {
      if (state.vol !== volCode) return;
      renderArticle(volData);
      syncControlsUI();
    }).catch(function (err) {
      if (state.vol !== volCode) return;
      $('article-content').innerHTML = '<div class="loading-state">加载失败：' + esc(err.message) + '</div>';
    });
  }

  function bindGlobalEvents() {
    $('btn-bookmark').onclick = function () {
      var k = keyOf(state.vol, state.n);
      if (bookmarks[k]) { delete bookmarks[k]; toast('已移除书签'); }
      else { bookmarks[k] = 1; toast('已添加书签'); }
      saveJson(STORAGE_MARKS, bookmarks);
      showBookmark(!!bookmarks[k]);
      renderToc();
    };

    $('btn-shelf').onclick = function () {
      renderShelf();
      $('shelf-modal').classList.remove('hidden');
    };
    $('btn-open-shelf-side').onclick = $('btn-shelf').onclick;
    $('btn-shelf-close').onclick = function () { $('shelf-modal').classList.add('hidden'); };
    $('shelf-modal').onclick = function (e) { if (e.target === $('shelf-modal')) $('shelf-modal').classList.add('hidden'); };

    $('btn-lightbox-close').onclick = function () { $('lightbox-modal').classList.add('hidden'); };
    $('lightbox-modal').onclick = function (e) { if (e.target === $('lightbox-modal')) $('lightbox-modal').classList.add('hidden'); };

    $('vol-select').onchange = function () {
      state.historyStack = [];
      navigateTo(this.value, 1, false);
    };

    $('btn-toc').onclick = function () {
      state.tocOpen = !state.tocOpen;
      syncControlsUI();
    };

    $('btn-pinyin').onclick = function () {
      state.pinyin = !state.pinyin;
      savePrefs();
      syncControlsUI();
      if (VOL_CACHE[state.vol]) renderArticle(VOL_CACHE[state.vol]);
    };

    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.onclick = function () {
        state.size = b.dataset.size;
        savePrefs();
        syncControlsUI();
      };
    });

    $('btn-notes').onclick = function () {
      var i = NOTE_MODES.findIndex(function (m) { return m.id === state.noteMode; });
      state.noteMode = NOTE_MODES[(i + 1) % NOTE_MODES.length].id;
      savePrefs();
      syncControlsUI();
      if (VOL_CACHE[state.vol]) renderArticle(VOL_CACHE[state.vol]);
    };

    $('btn-kids').onclick = function () {
      state.kids = !state.kids;
      savePrefs();
      syncControlsUI();
      if (VOL_CACHE[state.vol]) renderArticle(VOL_CACHE[state.vol]);
    };

    $('btn-scan').onclick = function () {
      state.scanOpen = !state.scanOpen;
      syncControlsUI();
      if (state.scanOpen && VOL_CACHE[state.vol]) renderScanPane(VOL_CACHE[state.vol]);
    };
    $('btn-scan-close').onclick = function () {
      state.scanOpen = false;
      syncControlsUI();
    };
    $('btn-scan-prev').onclick = function () {
      state.scanPage -= 1;
      if (VOL_CACHE[state.vol]) renderScanPane(VOL_CACHE[state.vol]);
    };
    $('btn-scan-next').onclick = function () {
      state.scanPage += 1;
      if (VOL_CACHE[state.vol]) renderScanPane(VOL_CACHE[state.vol]);
    };

    $('btn-theme').onclick = function () {
      var i = THEMES.findIndex(function (t) { return t.id === state.theme; });
      state.theme = THEMES[(i + 1) % THEMES.length].id;
      savePrefs();
      syncControlsUI();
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
      if (prev) navigateTo(prev.vol, prev.n, true);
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
      parseHash();
      navigateTo(state.vol, state.n, true);
    });

    window.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
      var modal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (modal) {
        if (e.key === 'Escape') modal.classList.add('hidden');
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
    parseHash();
    bindGlobalEvents();
    syncControlsUI();
    navigateTo(state.vol, state.n, false);
  }

  init();
})();
