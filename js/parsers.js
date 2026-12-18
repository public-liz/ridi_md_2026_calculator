/* 붙여넣은 API 응답(JSON) 또는 텍스트에서 작품 목록을 추출하는 파서.
 * API 형식이 확정되면 ADAPTERS에 전용 파서를 추가한다. 없으면 범용 파서로 처리. */
(function () {
  const KEYS = {
    id: ['b_id', 'bookId', 'book_id', 'bId', 'series_id', 'seriesId', 'id'],
    title: ['title', 'book_title', 'bookTitle', 'series_title', 'web_title', 'name'],
    author: ['author', 'authors', 'author_name', 'authorName', 'writer', 'author1'],
    price: ['sale_price', 'salePrice', 'selling_price', 'sellingPrice', 'final_price', 'discounted_price', 'buy_price', 'price'],
    episodes: ['episodes', 'episode_count', 'episodeCount', 'paid_episode_count', 'purchased_count', 'book_count', 'bookCount', 'total_count'],
    genre: ['genre', 'genre_name', 'category_name', 'categoryName', 'category', 'categories', 'parent_category_name']
  };

  // 전용 어댑터: (json, sourceKey) => books[] | null
  const ADAPTERS = [];

  // ---- 리디 GraphQL book 객체 (마크다운 참여작 탭 등) ----
  function isRidiBook(o) {
    return o && typeof o === 'object' && !Array.isArray(o) && 'priceInfo' in o && Array.isArray(o.categories) && 'title' in o;
  }
  function ridiBook(bk, labels) {
    const s = bk.series;
    const cats = bk.categories || [];
    const top = cats.find((c) => c.parentId === 0) || cats[cats.length - 1] || {};
    const sub = cats.filter((c) => c.parentId !== 0).sort((a, b) => (a.priority || 99) - (b.priority || 99))[0];
    const t = s && s.title ? s.title : bk.title && typeof bk.title === 'object' ? bk.title.main : bk.title;
    let price = null, episodes = null, mdOpt = null, allOpt = null;
    if (s) {
      const free = (s.freeEpisodeCountInfo && s.freeEpisodeCountInfo.purchase) || 0;
      const paid = Math.max(0, (s.totalEpisodeCount || 0) - free);
      const pi = s.priceInfo || {};
      const all = pi.purchaseAll || {};
      price = all.sellingPrice != null ? all.sellingPrice : all.fullPrice;
      if (price == null) {
        // 전체 구매가가 없는 응답(이벤트 대상작 목록 등): 회차당 가격 × 유료 회차로 추정
        const per1 = pi.purchase && (pi.purchase.maxPrice || pi.purchase.minPriceNonZero);
        if (per1) price = per1 * paid;
      }
      episodes = paid;
      allOpt = { price, episodes };
      // 할인 구간만 사는 경우: (정가-판매가) ÷ 회차당 할인액 = 할인 회차 수
      const per = pi.purchase && pi.purchase.maxPrice;
      const rate = all.maxDiscountRate;
      if (per && rate && all.fullPrice > all.sellingPrice) {
        const off = (per * rate) / 100;
        const n = Math.round((all.fullPrice - all.sellingPrice) / off);
        if (n > 0 && n < paid) mdOpt = { price: n * (per - off), episodes: n };
      }
    } else {
      const pp = bk.priceInfo && bk.priceInfo.purchase;
      price = pp ? pp.sellingPrice : null;
    }
    const lab = (labels || []).map((l) => l.name).filter(Boolean).join(', ');
    return {
      id: String((s && s.id) || bk.id),
      title: String(t || '').trim(),
      author: (bk.authors || []).filter((a) => a.role === 'AUTHOR' || !a.role).map((a) => a.name).join(', '),
      genre: top.name || '',
      subGenre: sub ? sub.name : '',
      price, episodes,
      unit: s ? s.unit : '권',
      md: labels ? true : null,
      mdLabel: lab,
      options: allOpt ? { all: allOpt, md: mdOpt } : null
    };
  }
  // 수집 스크립트(tools/collect-markdown.js) 결과 / 저장소 data 파일
  function fromCompact(c, md) {
    const b = {
      id: c.i, title: c.t, author: c.a || '', genre: c.g || '', subGenre: c.s || '', tab: c.tab || '',
      price: c.p != null ? c.p : null, episodes: c.e != null ? c.e : null, unit: c.u || '',
      md, mdLabel: c.l || '', options: null
    };
    if (c.e != null) b.options = { all: { price: b.price, episodes: c.e }, md: c.me ? { price: c.mp, episodes: c.me } : null };
    return b;
  }
  // 관심작품 응답(userInterestBook). 페이지 여러 개를 배열로 묶은 것도 받는다
  const stripEp = (t) => String(t || '').replace(/\s*(\d+\s*(화|권|부)|프롤로그|예고편)(\s*[:\-(].*)?$/, '').replace(/\s*\d+\s*(화|권|부)\s*$/, '').trim();
  ADAPTERS.push(function ridiInterest(json) {
    const pages = (Array.isArray(json) ? json : [json]).map((x) => x && x.data && x.data.userInterestBook).filter(Boolean);
    if (!pages.length) return null;
    return pages.flatMap((pg) => pg.items || []).map((it) => {
      const b = (it.bookShell && it.bookShell.book) || {};
      return { id: String(it.bookId), title: stripEp(b.title && b.title.main), rawTitle: (b.title && b.title.main) || '',
        author: (String(b.author || '') + String(b.author2 || '')).replace(/^,\s*/, ''), interest: true, md: null };
    });
  });
  ADAPTERS.push(function compactFile(json) {
    if (!json || json.format !== 'ridi-md-compact') return null;
    return (json.books || []).map((c) => fromCompact(c, json.list ? null : true));
  });
  ADAPTERS.push(function ridiGraphql(json) {
    const out = [];
    (function w(n, parent, d) {
      if (!n || typeof n !== 'object' || d > 10) return;
      if (isRidiBook(n)) { out.push(ridiBook(n, parent && parent.markdownLabels)); return; }
      if (Array.isArray(n)) n.forEach((x) => w(x, n, d + 1));
      else for (const k of Object.keys(n)) w(n[k], n, d + 1);
    })(json, null, 0);
    return out.length ? out : null;
  });

  function prim(v, depth) {
    if (v == null) return null;
    if (typeof v === 'string' || typeof v === 'number') return v;
    if (depth <= 0) return null;
    if (Array.isArray(v)) {
      const parts = v.map((x) => prim(x, depth - 1)).filter((x) => x != null && x !== '');
      return parts.length ? parts.join(', ') : null;
    }
    if (typeof v === 'object') {
      for (const k of ['main', 'name', 'title', 'value', 'text', 'price', 'sale_price']) {
        if (k in v) {
          const r = prim(v[k], depth - 1);
          if (r != null && r !== '') return r;
        }
      }
    }
    return null;
  }

  function pick(obj, keys, depth = 2) {
    for (const k of keys) {
      if (obj && k in obj) {
        const r = prim(obj[k], depth);
        if (r != null && r !== '') return r;
      }
    }
    return null;
  }

  function findPrice(obj, depth = 3, inPrice = false) {
    const direct = pick(obj, KEYS.price, 1);
    const n = toNum(direct);
    if (n != null) return n;
    if (depth <= 0 || !obj || typeof obj !== 'object') return null;
    for (const k of Object.keys(obj)) {
      if ((inPrice || /price/i.test(k)) && obj[k] && typeof obj[k] === 'object') {
        const r = findPrice(obj[k], depth - 1, true);
        if (r != null) return r;
      }
    }
    return null;
  }

  function toNum(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).replace(/[,원\s]/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }

  function detectMarkdown(obj) {
    try {
      const s = JSON.stringify(obj);
      if (/마크다운|markdown/i.test(s)) return true;
    } catch (e) { /* ignore */ }
    return null;
  }

  function toBook(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const title = pick(obj, KEYS.title);
    if (!title || typeof title !== 'string') return null;
    const id = pick(obj, KEYS.id, 1);
    return {
      id: id != null ? String(id) : null,
      title: title.trim(),
      author: (pick(obj, KEYS.author) || '').toString().trim(),
      genre: (pick(obj, KEYS.genre) || '').toString().trim(),
      price: findPrice(obj),
      episodes: toNum(pick(obj, KEYS.episodes, 1)),
      md: detectMarkdown(obj)
    };
  }

  function walk(node, out, depth) {
    if (depth > 12 || node == null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      const books = node.map(toBook).filter(Boolean);
      if (books.length && books.length >= node.length * 0.5) {
        out.push(...books);
        // 한 단계 아래(시리즈 안의 권 등)는 보지 않는다
        return;
      }
      node.forEach((x) => walk(x, out, depth + 1));
      return;
    }
    for (const k of Object.keys(node)) walk(node[k], out, depth + 1);
  }

  function parseText(text) {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const cols = line.split(/\t|\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
      if (!cols.length) continue;
      let price = null, genre = '', title = '';
      const rest = [];
      for (const c of cols) {
        const n = toNum(c);
        if (n != null && price == null) price = n; else rest.push(c);
      }
      title = rest.shift() || '';
      genre = rest.shift() || '';
      if (title) out.push({ id: null, title, author: '', genre, price, md: /마크다운/.test(line) ? true : null });
    }
    return out;
  }

  function dedupe(list) {
    const seen = new Map();
    for (const b of list) {
      const key = b.id ? 'id:' + b.id : 't:' + b.title;
      if (!seen.has(key)) seen.set(key, b);
      else {
        const a = seen.get(key);
        for (const k of Object.keys(b)) if ((a[k] == null || a[k] === '') && b[k] != null) a[k] = b[k];
      }
    }
    return [...seen.values()];
  }

  function parse(text, sourceKey) {
    text = (text || '').trim();
    if (!text) return { books: [], mode: 'empty' };
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not json */ }
    if (json != null) {
      for (const ad of ADAPTERS) {
        const r = ad(json, sourceKey);
        if (r) return { books: dedupe(r), mode: 'adapter' };
      }
      const out = [];
      walk(json, out, 0);
      return { books: dedupe(out), mode: 'json' };
    }
    return { books: dedupe(parseText(text)), mode: 'text' };
  }

  window.RidiParsers = { parse, ADAPTERS, toNum, fromCompact, stripEp };
})();
