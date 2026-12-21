/* 포인트 계산 & 구매일 배치 최적화 */
(function () {
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

  function expandGenres(list, groups) {
    const out = new Set();
    for (const g of list || []) {
      if (groups && groups[g]) groups[g].forEach((x) => out.add(norm(x)));
      else out.add(norm(g));
    }
    return out;
  }

  /** events.json → 평탄화된 규칙 목록 */
  function flattenRules(cfg) {
    const rules = [];
    for (const ev of cfg.events || []) {
      if (ev.enabled === false) continue;
      for (const r of ev.rules || []) {
        if (r.enabled === false) continue;
        const t = r.target || {};
        const tiers = [...(r.tiers || [])].sort((a, b) => a.min - b.min);
        if (!tiers.length) continue;
        rules.push({
          eventId: ev.id,
          eventName: ev.name,
          confirmed: r.confirmed != null ? r.confirmed : ev.confirmed,
          id: r.id || ev.id + '-' + rules.length,
          label: r.label || '',
          start: r.start || cfg.period.start,
          end: r.end || r.start || cfg.period.end,
          aggregate: r.aggregate === 'day' ? 'day' : 'period',
          unit: r.unit === 'episodes' ? 'episodes' : 'amount',
          requires: r.requires || ev.requires || '',
          slot: r.slot || null,
          tiers,
          maxPoints: r.maxPoints || null,
          genres: expandGenres(t.genres, cfg.genreGroups),
          exGenres: expandGenres(t.excludeGenres, cfg.genreGroups),
          bookIds: (t.bookIds || []).map(String),
          list: t.list || '',
          markdownOnly: t.markdownOnly !== false,
          targetText: describeTarget(t) + (r.targetNote ? ` (${r.targetNote})` : '')
        });
      }
    }
    return rules;
  }

  function describeTarget(t) {
    if (t.list) return `${t.listName || '이벤트 대상 작품'}`;
    if (t.bookIds && t.bookIds.length) return `지정 작품 ${t.bookIds.length}종`;
    let s = t.genres && t.genres.length ? t.genres.join('·') : '전체 참여작';
    if (t.excludeGenres && t.excludeGenres.length) s += ` (제외: ${t.excludeGenres.join('·')})`;
    return s;
  }

  // 규칙이 세는 값: 금액(원) 또는 유료 회차 수(화)
  const valOf = (r, item) => Number(r.unit === 'episodes' ? item.episodes : item.price) || 0;

  function matchRule(r, item) {
    if (r.markdownOnly && item.md !== true) return false;
    if (r.list && !(item.inLists || []).includes(r.list)) return false;
    if (r.bookIds.length) return r.bookIds.includes(String(item.id));
    const g = norm(item.genre);
    if (r.genres.size && !r.genres.has(g)) return false;
    if (r.exGenres.size && r.exGenres.has(g)) return false;
    return true;
  }

  function tierOf(r, sum) {
    let idx = -1;
    for (let i = 0; i < r.tiers.length; i++) if (sum >= r.tiers[i].min) idx = i;
    let points = 0;
    if (idx >= 0) {
      const t = r.tiers[idx];
      points = t.points != null ? t.points : Math.floor((sum * (t.rate || 0)) / 100);
      if (r.maxPoints) points = Math.min(points, r.maxPoints);
    }
    return { idx, points };
  }

  const bucketOf = (r, d) => (!d || d < r.start || d > r.end ? null : r.aggregate === 'day' ? d : '*');

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * fixed: [{item, date}]  flex: [item]  days: 배치 가능한 날짜 배열
   * return { assign: [date], points }
   */
  function optimize(rules, fixed, flex, days, opts = {}) {
    const n = flex.length;
    if (!n || !days.length) return { assign: flex.map(() => null), points: 0 };
    const R = rules.length;
    const itemRules = flex.map((it) => rules.map((r, k) => (matchRule(r, it) ? k : -1)).filter((k) => k >= 0));
    const price = flex.map((it) => Number(it.price) || 0);
    const val = flex.map((it) => rules.map((r) => valOf(r, it)));

    const base = rules.map(() => new Map());
    for (const f of fixed) {
      rules.forEach((r, k) => {
        if (!matchRule(r, f.item)) return;
        const b = bucketOf(r, f.date);
        if (b != null) base[k].set(b, (base[k].get(b) || 0) + valOf(r, f.item));
      });
    }

    let sums, assign;
    const reset = () => {
      sums = base.map((m) => new Map(m));
      assign = new Array(n).fill(null);
    };
    const tp = (k, s) => tierOf(rules[k], s).points;
    const delta = (i, from, to) => {
      let d = 0;
      for (const k of itemRules[i]) {
        const r = rules[k];
        const a = bucketOf(r, from), b = bucketOf(r, to);
        if (a === b) continue;
        const p = val[i][k];
        if (a != null) { const s = sums[k].get(a) || 0; d += tp(k, s - p) - tp(k, s); }
        if (b != null) { const s = sums[k].get(b) || 0; d += tp(k, s + p) - tp(k, s); }
      }
      return d;
    };
    const move = (i, to) => {
      const from = assign[i];
      for (const k of itemRules[i]) {
        const r = rules[k];
        const a = bucketOf(r, from), b = bucketOf(r, to);
        if (a === b) continue;
        if (a != null) sums[k].set(a, (sums[k].get(a) || 0) - val[i][k]);
        if (b != null) sums[k].set(b, (sums[k].get(b) || 0) + val[i][k]);
      }
      assign[i] = to;
    };
    const total = () => {
      let t = 0;
      for (let k = 0; k < R; k++) for (const s of sums[k].values()) t += tp(k, s);
      return t;
    };

    const EPS = 1e-9;
    const climb = () => {
      for (let iter = 0; iter < 100; iter++) {
        let improved = false;
        // 단일 이동
        for (let i = 0; i < n; i++) {
          let best = EPS, bestD = null;
          for (const d of days) {
            if (d === assign[i]) continue;
            const g = delta(i, assign[i], d);
            if (g > best) { best = g; bestD = d; }
          }
          if (bestD) { move(i, bestD); improved = true; }
        }
        // 교환
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const ai = assign[i], aj = assign[j];
            if (ai === aj) continue;
            let g = delta(i, ai, aj); move(i, aj);
            g += delta(j, aj, ai);
            if (g > EPS) { move(j, ai); improved = true; } else move(i, ai);
          }
        }
        // 구간 채우기: 한 날짜의 다음 구간에 닿도록 다른 날 작품 여러 개를 한꺼번에 옮겨 보기
        for (let k = 0; k < R; k++) {
          const r = rules[k];
          if (r.aggregate !== 'day') continue;
          for (const d of days) {
            const bk = bucketOf(r, d);
            if (bk == null) continue;
            const cur = sums[k].get(bk) || 0;
            const nt = r.tiers.find((t) => t.min > cur);
            if (!nt) continue;
            const cand = [];
            for (let i = 0; i < n; i++) if (val[i][k] > 0 && bucketOf(r, assign[i]) !== bk) cand.push(i);
            if (cand.reduce((a, i) => a + val[i][k], 0) < nt.min - cur) continue;
            const before = total(), moved = [];
            cand.sort((x, y) => delta(y, assign[y], d) - delta(x, assign[x], d) || val[y][k] - val[x][k]);
            let s = cur;
            for (const i of cand) { if (s >= nt.min) break; moved.push([i, assign[i]]); move(i, d); s += val[i][k]; }
            if (total() > before + EPS) improved = true;
            else for (let q = moved.length - 1; q >= 0; q--) move(moved[q][0], moved[q][1]);
          }
        }
        // 날짜 통째로 합치기
        for (const a of days) {
          const grp = []; for (let i = 0; i < n; i++) if (assign[i] === a) grp.push(i);
          if (!grp.length) continue;
          for (const b of days) {
            if (a === b) continue;
            let g = 0;
            for (const i of grp) { g += delta(i, a, b); move(i, b); }
            if (g > EPS) { improved = true; break; }
            for (const i of grp) move(i, a);
          }
        }
        if (!improved) break;
      }
    };

    const order = [...flex.keys()].sort((a, b) => price[b] - price[a]);
    let best = null, bestPts = -1;
    const consider = () => {
      const p = total();
      if (p > bestPts + EPS) { bestPts = p; best = assign.slice(); }
    };

    // 1) 그리디 초기해
    reset();
    for (const i of order) {
      let bg = -Infinity, bd = days[0];
      for (const d of days) { const g = delta(i, null, d); if (g > bg + EPS) { bg = g; bd = d; } }
      move(i, bd);
    }
    climb(); consider();

    // 2) 랜덤 재시작
    const rand = rng(opts.seed || 12345);
    const deadline = Date.now() + (opts.timeMs || 600);
    for (let t = 0; t < (opts.restarts || 200) && Date.now() < deadline; t++) {
      reset();
      if (t % 2 && best) {
        // 반복 국소 탐색: 지금까지 최선 배치에서 몇 작품만 흔든 뒤 다시 오르기
        // (여러 작품을 한꺼번에 옮겨야 다음 구간에 닿는 경우를 찾기 위함)
        best.forEach((d, i) => move(i, d));
        const kick = 2 + Math.floor(rand() * Math.min(6, n));
        for (let q = 0; q < kick; q++) move(Math.floor(rand() * n), days[Math.floor(rand() * days.length)]);
      } else {
        const nd = 1 + Math.floor(rand() * days.length);
        const sub = days.slice().sort(() => rand() - 0.5).slice(0, nd);
        for (let i = 0; i < n; i++) move(i, sub[Math.floor(rand() * sub.length)]);
      }
      climb(); consider();
    }
    return { assign: best, points: bestPts };
  }

  /** 배치 결과를 규칙별/버킷별로 평가 */
  function evaluate(rules, purchases, period, baseDate) {
    // purchases: [{item, date, fixed}]
    const out = [];
    for (const r of rules) {
      const matched = purchases.filter((p) => matchRule(r, p.item) && bucketOf(r, p.date) != null);
      const buckets = [];
      const keys = [];
      if (r.aggregate === 'day') {
        for (const d of dateRange(maxD(r.start, period.start), minD(r.end, period.end))) keys.push(d);
      } else keys.push('*');
      for (const key of keys) {
        const ps = matched.filter((p) => bucketOf(r, p.date) === key);
        const sum = ps.reduce((a, p) => a + valOf(r, p.item), 0);
        const t = tierOf(r, sum);
        const next = r.tiers[t.idx + 1];
        const lastDay = key === '*' ? r.end : key;
        const actionable = lastDay >= baseDate;
        buckets.push({
          key,
          label: key === '*' ? `${md(r.start)}~${md(r.end)}` : md(key),
          sum,
          tierIdx: t.idx,
          points: t.points,
          purchases: ps,
          next: next ? { gap: next.min - sum, min: next.min, add: tierOf(r, next.min).points - t.points } : null,
          actionable,
          availFrom: key === '*' ? maxD(r.start, baseDate) : key
        });
      }
      out.push({ rule: r, buckets, points: buckets.reduce((a, b) => a + b.points, 0) });
    }
    return out;
  }

  // ---- 날짜 유틸 (YYYY-MM-DD 문자열) ----
  function dateRange(a, b) {
    const res = [];
    if (!a || !b || a > b) return res;
    const d = new Date(a + 'T00:00:00Z');
    const e = new Date(b + 'T00:00:00Z');
    while (d <= e) { res.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    return res;
  }
  const maxD = (a, b) => (a > b ? a : b);
  const minD = (a, b) => (a < b ? a : b);
  function md(d) {
    const [, m, dd] = d.split('-');
    const w = '일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()];
    return `${+m}/${+dd}(${w})`;
  }

  window.RidiCalc = { flattenRules, matchRule, valOf, tierOf, optimize, evaluate, dateRange, maxD, minD, md, norm };
})();
