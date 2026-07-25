/**
 * NAS Dashboard — custom.js  v0.4
 *
 * Architecture:
 *   1. Skeleton-first: render card structure with placeholders, then fill data in-place.
 *   2. Field-level updates: update* functions target specific DOM nodes, never innerHTML.
 *   3. Periodic refresh: setInterval(30s), background fetch, surgical DOM updates.
 *   4. Error resilience: on API failure, keep existing data; show tiny indicator.
 *   5. No MutationObserver loop — uses simple timeout-based retry for initial discovery.
 *
 * Fetches live data from nas-api :3005 (proxies all backends).
 */
(function () {
  "use strict";

  // ── Config ────────────────────────────────────────────
  var REFRESH_MS = 30000; // data refresh interval
  var RETRY_DELAYS = [200, 600, 1500, 4000]; // card discovery retries (ms)

  // ── API endpoints ──────────────────────────────────────
  var API = {
    storage:    "http://100.109.238.89:3005/api/storage",
    uptime:     "http://100.109.238.89:3005/api/uptime",
    speedtest:  "http://100.109.238.89:3005/api/speedtest/latest",
    librespeed: "http://100.109.238.89:3005/api/librespeed/latest",
  };

  var URLS = {
    "Media Worker":      "http://100.109.238.89:8080",
    "Uptime Kuma":       "http://100.109.238.89:3001",
    "Speedtest Tracker": "http://100.109.238.89:3003",
    "LibreSpeed":        "http://100.109.238.89:3002",
  };

  // ── helpers ────────────────────────────────────────────
  function esc(s) {
    if (!s) return "";
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtSize(b) {
    if (b == null || isNaN(b)) return "—";
    if (b >= 1e12) return (b / 1e12).toFixed(1) + " TB";
    if (b >= 1e9)  return (b / 1e9).toFixed(1) + " GB";
    if (b >= 1e6)  return (b / 1e6).toFixed(0) + " MB";
    return b + " B";
  }
  function fmtTime(iso) {
    if (!iso) return "—";
    try { return new Date(iso).toLocaleString("zh-CN", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" }); }
    catch (e) { return iso.slice(0,16); }
  }
  function fmtNow() {
    var d = new Date();
    return ("0"+d.getHours()).slice(-2) + ":" + ("0"+d.getMinutes()).slice(-2) + ":" + ("0"+d.getSeconds()).slice(-2);
  }
  async function fetchJSON(url) {
    var r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // ── State ──────────────────────────────────────────────
  var _cardEls = {};     // name → <li> element (stable ref)
  var _lastData = {};    // name → last successful data
  var _ready = {};       // name → bool (structure built)
  var _interval = null;

  // ═══════════════════════════════════════════════════════
  //  CARD SKELETONS (structure HTML with placeholders)
  // ═══════════════════════════════════════════════════════

  function wrapCard(name, left, right, href) {
    return (
      '<a class="nas-card" href="' + esc(href || URLS[name] || "#") + '" target="_blank" rel="noopener">' +
      '<div class="nas-card-left">'  + left   + '</div>' +
      '<div class="nas-card-right">' + right  + '</div>' +
      '<div class="nas-refresh-time" data-role="refresh-time" style="position:absolute;bottom:4px;right:10px;font-size:9px;color:#475569;opacity:0">—</div>' +
      '</a>'
    );
  }

  function skeletonMediaWorker() {
    return wrapCard("Media Worker",
      '<div class="nas-card-icon" style="background:rgba(59,130,246,0.12);color:#3b82f6">&#128193;</div>' +
      '<div class="nas-card-name">Media Worker</div>' +
      '<div class="nas-card-desc">20TB 媒体库</div>' +
      '<span class="nas-badge nas-badge-green" data-role="mw-badge">HEALTHY</span>',
      '<div data-role="mw-pools"><div class="nas-empty">—</div></div>'
    );
  }

  function skeletonUptime() {
    return wrapCard("Uptime Kuma",
      '<div class="nas-card-icon" style="background:rgba(34,197,94,0.12);color:#22c55e">&#128246;</div>' +
      '<div class="nas-card-name">Uptime Kuma</div>' +
      '<div class="nas-card-desc">服务可用性监控</div>',
      '<div class="uk-summary" data-role="uk-summary">—</div>' +
      '<div class="uk-monitors-wrap" data-role="uk-monitors"><div class="nas-empty">—</div></div>'
    );
  }

  function skeletonSpeedtest() {
    return wrapCard("Speedtest Tracker",
      '<div class="nas-card-icon" style="background:rgba(168,85,247,0.12);color:#a855f7">&#9889;</div>' +
      '<div class="nas-card-name">Speedtest Tracker</div>' +
      '<div class="nas-card-desc">公网测速历史</div>',
      '<div class="nas-time" data-role="st-time">上次测速<br>—</div>' +
      '<div data-role="st-values">' +
        '<div class="nas-speed-grid">' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Download</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> Mbit/s</span></span>' +
          '</div>' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Upload</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> Mbit/s</span></span>' +
          '</div>' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Ping</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> ms</span></span>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function skeletonLibrespeed() {
    return wrapCard("LibreSpeed",
      '<div class="nas-card-icon" style="background:rgba(249,115,22,0.12);color:#f97316">&#127760;</div>' +
      '<div class="nas-card-name">LibreSpeed</div>' +
      '<div class="nas-card-desc">内网测速</div>',
      '<div class="nas-time" data-role="ls-time">上次测速<br>—</div>' +
      '<div data-role="ls-values">' +
        '<div class="nas-speed-grid">' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Download</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> Mbit/s</span></span>' +
          '</div>' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Upload</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> Mbit/s</span></span>' +
          '</div>' +
          '<div class="nas-speed-item">' +
            '<span class="nas-speed-label">Ping</span>' +
            '<span><span class="nas-speed-value">—</span><span class="nas-speed-unit"> ms</span></span>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  // ═══════════════════════════════════════════════════════
  //  FIELD-LEVEL UPDATERS (target specific DOM nodes)
  //  Each receives (cardEl, data) — never touches innerHTML
  // ═══════════════════════════════════════════════════════

  function updateMediaWorker(el, data) {
    var pools = (data && data.pools) || [];
    var isHealthy = !!(data && data.service);

    // Badge
    var badge = el.querySelector('[data-role="mw-badge"]');
    if (badge) {
      badge.textContent = isHealthy ? 'HEALTHY' : 'DOWN';
      badge.className = 'nas-badge ' + (isHealthy ? 'nas-badge-green' : 'nas-badge-red');
    }

    // Pool section — rebuild only if data changed
    var prev = _lastData["Media Worker"];
    var changed = !prev || JSON.stringify(prev.pools) !== JSON.stringify(pools);
    if (!changed) return;

    var container = el.querySelector('[data-role="mw-pools"]');
    if (!container) return;

    if (pools.length === 0) {
      container.innerHTML = '<div class="nas-empty">无存储池数据</div>';
      return;
    }

    var html = '';
    pools.forEach(function (p) {
      var barCls = (p.health === "ok" || p.health === "healthy") ? "ok"
        : (p.health === "warn" || p.health === "warning") ? "warn" : "err";
      var pct = p.used_percent || 0;
      html +=
        '<div class="nas-pool-row">' +
          '<div class="nas-pool-name">' + esc(p.name) + '</div>' +
          '<div class="nas-pool-bar"><div class="nas-pool-bar-fill ' + barCls +
            '" style="width:' + Math.min(pct, 100) + '%"></div></div>' +
          '<div class="nas-pool-meta">' +
            '<span>已用 ' + pct.toFixed(0) + '%</span>' +
            '<span>' + fmtSize(p.free_bytes) + ' 可用</span>' +
          '</div>' +
        '</div>';
    });
    container.innerHTML = html;
  }

  function updateUptime(el, data) {
    var monitors = (data && data.monitors) || [];
    var upCount = monitors.filter(function (m) { return m.status === "up"; }).length;
    var allUp = monitors.length > 0 && upCount === monitors.length;

    // ── Summary line (larger, prominent) ──
    var summary = el.querySelector('[data-role="uk-summary"]');
    if (summary) {
      if (monitors.length === 0) {
        summary.innerHTML = '<span class="uk-summary-err">无监控数据</span>';
      } else if (allUp) {
        summary.innerHTML = '<span class="uk-summary-ok">所有 ' + monitors.length + ' 个服务运行正常</span>';
      } else {
        var downCount = monitors.length - upCount;
        summary.innerHTML = '<span class="uk-summary-err">' + downCount + ' 个服务异常</span>' +
          '<span class="uk-summary-sub"> / ' + monitors.length + ' 在线</span>';
      }
    }

    // ── Monitor heartbeat timelines ──
    var prev = _lastData["Uptime Kuma"];
    var changed = !prev || JSON.stringify(prev.monitors) !== JSON.stringify(monitors);
    if (!changed) return;

    var container = el.querySelector('[data-role="uk-monitors"]');
    if (!container) return;

    if (monitors.length === 0) {
      container.innerHTML = '<div class="nas-empty">暂无监控</div>';
      return;
    }

    var html = '';
    monitors.forEach(function (m) {
      var heartbeats = m.heartbeats || [];
      var barsHtml = '';

      heartbeats.forEach(function (hb) {
        var cls = 'uk-hb-bar';
        if (hb.status === 'up') cls += ' up';
        else if (hb.status === 'down') cls += ' down';

        var timeStr = (hb.time || '').replace('T', ' ').slice(0, 19);
        var statusStr = hb.status === 'up' ? '正常' : (hb.status === 'down' ? '异常' : '未知');
        var tooltip = '状态: ' + statusStr + '\n时间: ' + timeStr;
        if (hb.ping != null) tooltip += '\n响应: ' + hb.ping + 'ms';

        barsHtml += '<span class="' + cls + '" data-tooltip="' + esc(tooltip) + '"></span>';
      });

      html +=
        '<div class="uk-monitor-item">' +
          '<div class="uk-monitor-name">' + esc(m.name) + '</div>' +
          '<div class="uk-hb-timeline">' + barsHtml + '</div>' +
        '</div>';
    });
    // Single time range label at bottom for all monitors
    html += '<div class="uk-hb-labels"><span>1h</span><span>现在</span></div>';
    container.innerHTML = html;
  }

  function updateSpeedtest(el, data) {
    var d = (data && data.data) ? data.data : data;
    var hasData = d && (d.download != null || d.upload != null || d.ping != null);

    // Time
    var timeEl = el.querySelector('[data-role="st-time"]');
    if (timeEl) {
      timeEl.innerHTML = '上次测速<br>' + fmtTime(d && d.created_at);
    }

    // Values
    if (!hasData) return;
    var container = el.querySelector('[data-role="st-values"]');
    if (!container) return;
    var rows = container.querySelectorAll('.nas-speed-value');
    if (rows.length >= 3) {
      rows[0].textContent = (d.download || 0).toFixed(0);
      rows[1].textContent = (d.upload || 0).toFixed(0);
      rows[2].textContent = (d.ping || 0).toFixed(1);
    }
  }

  function updateLibrespeed(el, data) {
    var d = data;

    // Handle fetch error / 404 — show "No recent test"
    if (d && d.error) {
      var timeEl = el.querySelector('[data-role="ls-time"]');
      if (timeEl) timeEl.innerHTML = 'No recent test';
      return; // leave values at skeleton defaults ("—")
    }

    var hasData = d && (d.download != null || d.upload != null || d.ping != null);

    // Time
    var timeEl = el.querySelector('[data-role="ls-time"]');
    if (timeEl) {
      timeEl.innerHTML = '上次测速<br>' + fmtTime(d && d.timestamp);
    }

    // Values
    if (!hasData) return;
    var container = el.querySelector('[data-role="ls-values"]');
    if (!container) return;
    var rows = container.querySelectorAll('.nas-speed-value');
    if (rows.length >= 3) {
      rows[0].textContent = (d.download || 0).toFixed(1);
      rows[1].textContent = (d.upload || 0).toFixed(1);
      rows[2].textContent = (d.ping || 0).toFixed(1);
    }
  }

  // ═══════════════════════════════════════════════════════
  //  CARD REGISTRY
  // ═══════════════════════════════════════════════════════
  var CARDS = {
    "Media Worker":      { api: API.storage,    skeleton: skeletonMediaWorker,  update: updateMediaWorker },
    "Uptime Kuma":       { api: API.uptime,     skeleton: skeletonUptime,      update: updateUptime },
    "Speedtest Tracker": { api: API.speedtest,  skeleton: skeletonSpeedtest,   update: updateSpeedtest },
    "LibreSpeed":        { api: API.librespeed, skeleton: skeletonLibrespeed,  update: updateLibrespeed },
  };

  // ═══════════════════════════════════════════════════════
  //  DOM helpers
  // ═══════════════════════════════════════════════════════

  function findCard(name) {
    // Homepage renders each service as <li class="service" data-name="xxx">.
    // Use data-name for reliable matching — never rely on textContent of <a>
    // elements, which can be polluted by our skeleton HTML after replacement.
    var lis = document.querySelectorAll('li.service[data-name]');
    for (var i = 0; i < lis.length; i++) {
      if (lis[i].dataset.name === name) return lis[i];
    }
    return null;
  }

  /** Mark a refresh-time indicator on the card */
  function markRefreshTime(el, ok) {
    var t = el.querySelector('[data-role="refresh-time"]');
    if (!t) return;
    t.textContent = fmtNow();
    t.style.opacity = ok ? "0.5" : "0.8";
    t.style.color = ok ? "#475569" : "#ef4444";
  }

  // ═══════════════════════════════════════════════════════
  //  LIFECYCLE
  // ═══════════════════════════════════════════════════════

  /** Phase 1: build skeleton, fetch data, update in-place */
  async function initCard(name) {
    var cfg = CARDS[name];
    if (!cfg) return;
    if (_ready[name]) return; // already initialized

    var li = findCard(name);
    if (!li) return; // card not yet rendered by Homepage

    // Store stable reference
    _cardEls[name] = li;

    // Render skeleton
    li.innerHTML = cfg.skeleton();

    // Mark ready IMMEDIATELY — prevents retry race condition.
    // The card DOM reference is locked; data fills in asynchronously.
    _ready[name] = true;

    // Fetch initial data
    try {
      var data = await fetchJSON(cfg.api);
      cfg.update(li, data);      // ← update DOM first
      _lastData[name] = data;    // ← then cache for change detection
      markRefreshTime(li, true);
    } catch (err) {
      console.warn("[nas] initial fetch failed for " + name + ":", err.message);
      // LibreSpeed: show "No recent test" in card even on fetch failure
      if (name === "LibreSpeed") {
        cfg.update(li, { error: true });
        _lastData[name] = { error: true };
      }
      markRefreshTime(li, false);
    }
  }

  /** Phase 2: background refresh — never touches skeleton, only updates fields */
  async function refreshCard(name) {
    var cfg = CARDS[name];
    if (!cfg) return;
    if (!_ready[name]) return; // not yet initialized

    var li = _cardEls[name];
    if (!li || !document.body.contains(li)) return; // card removed from DOM

    try {
      var data = await fetchJSON(cfg.api);
      cfg.update(li, data);      // ← update DOM first
      _lastData[name] = data;    // ← then cache for change detection
      markRefreshTime(li, true);
    } catch (err) {
      // Keep existing data, just mark error
      console.warn("[nas] refresh failed for " + name + ":", err.message);
      markRefreshTime(li, false);
    }
  }

  /** Discover and initialize all cards */
  async function discoverAll() {
    var names = Object.keys(CARDS);
    var allReady = names.every(function (n) { return _ready[n]; });
    if (allReady) return;

    var tasks = names.map(function (n) { return initCard(n); });
    await Promise.allSettled(tasks);
  }

  /** Refresh all initialized cards */
  async function refreshAll() {
    var names = Object.keys(CARDS);
    var tasks = names.map(function (n) { return refreshCard(n); });
    await Promise.allSettled(tasks);
  }

  // ═══════════════════════════════════════════════════════
  //  BOOTSTRAP
  // ═══════════════════════════════════════════════════════

  function startPeriodicRefresh() {
    if (_interval) return;
    _interval = setInterval(refreshAll, REFRESH_MS);
  }

  function init() {
    // Try immediately
    discoverAll().then(function () {
      startPeriodicRefresh();
    });

    // Retry card discovery with increasing delays
    RETRY_DELAYS.forEach(function (ms) {
      setTimeout(function () {
        discoverAll().then(function () {
          // Check if all cards are ready, start refresh if so
          var allReady = Object.keys(CARDS).every(function (n) { return _ready[n]; });
          if (allReady) startPeriodicRefresh();
        });
      }, ms);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();