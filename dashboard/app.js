// Token Launch Radar dashboard: renders window.RADAR (written by main.ts as
// data.js beside this page's output folder). No network, no framework.

(function () {
  var data = window.RADAR;
  var rowsEl = document.getElementById('rows');
  var detailEl = document.getElementById('detail');
  var state = { verdict: 'all', category: '', chain: '', sort: 'implied', search: '' };

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // Header accounting: the whole snapshot, accounted for.
  var s = data.summary;
  var stats = [
    [s.protocols, 'protocols in the snapshot'],
    [s.ranked, 'ranked on this board'],
    [s.watchlist_covered + '/' + s.watchlist, 'watchlist covered'],
    [s.live, 'already record a token'],
    [s.excluded, 'excluded, with reasons below'],
  ];
  document.getElementById('accounting').innerHTML = stats
    .map(function (x) { return '<div class="stat"><b>' + x[0] + '</b><span>' + x[1] + '</span></div>'; })
    .join('');
  document.getElementById('asof').textContent = data.as_of;
  document.getElementById('live-note').textContent =
    'The other ' + s.live + ' protocols in the snapshot already record a token. ' +
    'They are not ranked here — the ones with a market cap on file are the comparables ' +
    'the category multiples are calibrated from.';
  document.getElementById('excluded-note').textContent =
    s.excluded + ' protocols record no token but are not launch candidates — a wrapped or staked product of a token that already trades, a later version of an existing line, an excluded category, or an exchange house product. Each is named with its reason:';
  document.getElementById('excluded-list').innerHTML = s.excluded_reasons
    .map(function (x) { return '<div><b>' + esc(x.name) + '</b> — ' + esc(x.reason) + '</div>'; })
    .join('');

  // Filter option lists, from the data itself.
  var cats = {}, chains = {};
  data.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  var catSel = document.getElementById('category');
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
  });
  var chainSel = document.getElementById('chain');
  Object.keys(chains).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o);
  });

  // Verdict chips carry their row counts, so the shape of the board is
  // visible before a single click.
  var verdictCounts = { all: data.rows.length, farm: 0, watch: 0, skip: 0 };
  data.rows.forEach(function (r) { verdictCounts[r.model.verdict]++; });
  document.querySelectorAll('.chip').forEach(function (chip) {
    var v = chip.getAttribute('data-verdict');
    chip.textContent = chip.textContent + ' (' + verdictCounts[v] + ')';
  });

  // The range bar sits on a log scale: values span three orders of
  // magnitude, and on a linear scale every bar but the leader's vanishes.
  var maxHigh = Math.max.apply(null, data.rows.map(function (r) { return r.model.value_high_usd; }));
  var minLow = Math.min.apply(null, data.rows.map(function (r) { return Math.max(1, r.model.value_low_usd); }));
  var logLo = Math.log10(minLow), logHi = Math.log10(maxHigh);
  function logPct(v) {
    return ((Math.log10(Math.max(1, v)) - logLo) / (logHi - logLo)) * 100;
  }

  function visible() {
    var out = data.rows.filter(function (r) {
      if (state.verdict !== 'all' && r.model.verdict !== state.verdict) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.search) {
        var q = state.search.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      odds: function (r) { return r.model.launch_odds; },
      tvl: function (r) { return r.tvl_usd; },
      raw: function (r) { return r.model.raw_value_usd; },
    }[state.sort];
    out.sort(function (a, b) { return key(b) - key(a); });
    return out;
  }

  function render() {
    var list = visible();
    document.getElementById('count').textContent = list.length + ' of ' + data.rows.length + ' rows';
    rowsEl.innerHTML = list.map(function (r) {
      var m = r.model;
      var left = Math.max(0, logPct(m.value_low_usd));
      var width = Math.max(1.5, logPct(m.value_high_usd) - logPct(m.value_low_usd));
      var chg = r.change_7d === null ? '—'
        : '<span class="' + (r.change_7d >= 0 ? 'up' : 'down') + '">' + (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%</span>';
      var wl = data.summary && window.RADAR.watchlist_set && window.RADAR.watchlist_set[r.slug] ? '<span class="wl">watchlist</span>' : '';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' + wl + '<br><span class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num">' + Math.round(m.launch_odds * 100) + '%</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong><span class="conf">raw ' + money(m.raw_value_usd) + ' · confidence ' + m.confidence + '</span></td>' +
        '<td><span class="range">' + money(m.value_low_usd) + ' – ' + money(m.value_high_usd) + '</span><div class="bar"><i style="left:' + left + '%;width:' + width + '%"></i></div></td>' +
        '<td><span class="verdict ' + m.verdict + '">' + (m.verdict === 'farm' ? 'FARM NOW' : m.verdict.toUpperCase()) + '</span></td>' +
        '<td class="num">$' + m.farm_cost_usd + '<span class="conf">' + m.farm_hours_week + ' h/wk</span></td>' +
        '</tr>';
    }).join('');
    Array.prototype.forEach.call(rowsEl.querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
  }

  // One sentence that says why the row earned its verdict, in the model's
  // own thresholds — the reader should not have to reverse-engineer the chip.
  function verdictWhy(r) {
    var m = r.model;
    var pct = Math.round(m.launch_odds * 100) + '%';
    if (m.verdict === 'farm') {
      return 'Why FARM NOW: the expected value clears the $25M farm line and launch odds of ' + pct +
        ' clear the 35% line — on this model the position pays for its weekly hours.';
    }
    if (m.verdict === 'watch') {
      if (m.launch_odds < 0.35) {
        return 'Why WATCH, not farm: the expected value is there, but launch odds of ' + pct +
          ' sit under the 35% farm line — keep an eye on it, do not spend weekly hours on it yet.';
      }
      return 'Why WATCH, not farm: launch odds of ' + pct + ' are strong, but the expected value of ' +
        money(r.implied_value_usd) + ' sits under the $25M farm line — a small position at most, until the value story improves.';
    }
    return 'Why SKIP: expected value under $5M with launch odds of ' + pct +
      ' — on this model the same hours earn more on a higher-ranked row.';
  }

  function showDetail(slug) {
    var r = null;
    data.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var m = r.model;
    var cells = [
      [money(r.implied_value_usd), 'expected launch value (rank key)'],
      [money(m.raw_value_usd), 'raw value before odds'],
      [Math.round(m.launch_odds * 100) + '%', 'launch odds (age cohort x category)'],
      [m.multiple.toFixed(3) + 'x', m.comps === 0 ? 'market-wide market-cap/TVL multiple (no comparables in this category)' : 'category market-cap/TVL multiple (' + m.comps + (m.comps === 1 ? ' comparable' : ' comparables') + ')'],
      ['x' + m.growth_factor.toFixed(2), '7d TVL momentum tilt (' + (r.change_7d === null ? 'no 7d change reported' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '% in 7 days') + ')'],
      [money(m.value_low_usd) + ' – ' + money(m.value_high_usd), 'P25–P75 value range'],
      [money(r.tvl_usd), 'TVL, ' + (r.age_days === null ? 'age unknown' : r.age_days + ' days tracked')],
      ['$' + m.farm_cost_usd + ' · ' + m.farm_hours_week + ' h/wk', 'suggested farm budget'],
      [m.confidence, 'confidence (comparables & spread)'],
    ];
    detailEl.innerHTML =
      '<button class="close" id="detail-close">Close</button>' +
      '<h2>' + esc(r.name) + ' <span class="verdict ' + m.verdict + '">' + (m.verdict === 'farm' ? 'FARM NOW' : m.verdict.toUpperCase()) + '</span></h2>' +
      '<p class="sub">Rank #' + r.rank + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      ' · records no token in the snapshot (that is DefiLlama\'s record, not proof it has none)</p>' +
      '<div class="grid">' + cells.map(function (c) { return '<div class="cell"><b>' + c[0] + '</b><span>' + c[1] + '</span></div>'; }).join('') + '</div>' +
      '<p class="why">' + esc(verdictWhy(r)) + '</p>' +
      '<h3>Farm plan</h3><ol>' + r.farm_steps.map(function (s2) { return '<li>' + esc(s2) + '</li>'; }).join('') + '</ol>';
    detailEl.hidden = false;
    document.getElementById('detail-close').addEventListener('click', function () { detailEl.hidden = true; });
    detailEl.scrollIntoView({ block: 'start' });
  }

  document.querySelectorAll('.chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      document.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('active'); });
      chip.classList.add('active');
      state.verdict = chip.getAttribute('data-verdict');
      render();
    });
  });
  catSel.addEventListener('change', function () { state.category = catSel.value; render(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; render(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
  document.getElementById('search').addEventListener('input', function (e) { state.search = e.target.value; render(); });

  render();
})();
