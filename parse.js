// 글자 인식 결과(줄과 위치)를 보유 종목으로 바꾼다. 화면이나 브라우저 기능을 쓰지 않는 순수 계산만 둔다.
// 같은 그림을 여러 번 다르게 읽은 결과(pass)를 모아, 손익률과 현재가로 검산해 가장 그럴듯한 값을 고른다.

const BRANDS = ["TIGER", "KODEX", "RISE", "TIME", "ACE", "SOL", "PLUS", "HANARO", "KIWOOM", "KOSEF", "ARIRANG", "KBSTAR", "KINDEX", "TIMEFOLIO", "KoAct", "WON", "1Q", "FOCUS", "TREX", "UNICORN", "BNK", "MASTER", "VITA", "TRUSTON", "ITF", "HK", "DAISHIN343", "NAVER"];
// 한글 인식기가 자주 틀리는 표현
const WORDS = [[/^(?=(하이닉스|텔레콤|이노베이션|스퀘어|바이오팜|바이오사이언스)$)/, "SK"], [/시밸류체인/g, "AI밸류체인"], [/시반도체/g, "AI반도체"], [/타[게겟]일리/g, "타겟데일리"], [/타게데일리/g, "타겟데일리"], [/나스닥10O/g, "나스닥100"], [/커버드[골콤]/g, "커버드콜"], [/반도체10{1,2}[26]10/g, "반도체TOP10"]];

// 한글 앞의 영문 그룹명은 늘 같은 모양으로 잘못 읽힌다
const PREFIX = [[/^5[\\|<(]?(?=하이닉스|텔레콤|이노베이션|스퀘어|바이오|네트웍스|케미칼|증권|리츠|디앤디|아이이)/, "SK"], [/^5\\(?=[가-힣])/, "SK"], [/^\[6(?=[가-힣])/, "LG"], [/^\[5(?=[가-힣])/, "LS"], [/^<8(?=[가-힣])/, "KB"], [/^10(?=현대)/, "HD"], [/^00500(?=홀딩스|퓨처엠|인터)/, "POSCO"], [/^S-Q[il1]l$/, "S-Oil"]];

const digits = s => s.replace(/\D/g, "");
export const nameKey = s => s.replace(/\s/g, "").toUpperCase();

/** "5,4247720원" 같은 글에서 가능한 금액들을 뽑는다. */
export function amounts(text) {
  const m = /([\d][\d.,]*)\s*(원)?/.exec(text);
  if (!m) return [];
  const [head, ...rest] = m[1].split(/[.,]/).filter(Boolean);
  if (!head) return [];
  // 쉼표를 숫자로 읽으면 세 자리 묶음이 7자리가 된다 → 가운데 글자를 뺀다
  const fixed = [head, ...rest.map(g => g.length === 7 ? g.slice(0, 3) + g.slice(4) : g)].join("");
  const out = [+fixed];
  if (!m[2] && fixed.length > 1) out.push(+fixed.slice(0, -1)); // '원'을 숫자로 읽은 경우
  return [...new Set(out)];
}

export function percents(text) {
  const m = /\(\s*(\d{1,5})(?:[.,](\d{1,2}))?/.exec(text);
  return m ? [+(m[1] + "." + (m[2] || "0"))] : [];
}

const QTY = /^\D{0,2}?([\d][\d.,]*)\s*주\W*$/;
export function quantities(text) {
  const m = QTY.exec(text.trim());
  if (!m) return [];
  const raw = m[1].replace(/[.,]+$/, ""), out = [];
  if (/^\d{1,3}(,\d{3})*$/.test(raw) || /^\d+$/.test(raw)) out.push(+digits(raw));
  else {
    const at = raw.lastIndexOf(".");
    if (at > 0) out.push(+(digits(raw.slice(0, at)) + "." + digits(raw.slice(at)))); // 소수점 주식
    out.push(+digits(raw)); // 쉼표를 점으로 읽은 경우
  }
  return out.filter(n => n > 0);
}

/** 금액·손익·손익률·수량이 서로 맞는지 본다. */
export function check({ qty, value, profit, pct }) {
  const cost = value - profit;
  const rate = cost > 0 ? Math.abs(profit) / cost * 100 : NaN;
  return {
    pct: pct == null ? null : Math.abs(rate - pct) <= 0.0101,
    price: qty > 0 && value > 0 && Number.isInteger(value / qty), // 국내 주식 현재가는 원 단위로 떨어진다
  };
}

const uniq = lists => { // [[값…](한 번 읽은 결과), …] → [[값, 몇 번 나왔나], …]
  const n = new Map();
  for (const l of lists) for (const v of new Set(l)) n.set(v, (n.get(v) || 0) + 1);
  return [...n];
};

/** 여러 번 읽은 후보에서 검산이 맞는 조합을 고른다. sign: 글자 색으로 본 +1 / -1 / 0(모름) */
export function choose({ qtys, values, profits, pcts, sign }) {
  const Q = uniq(qtys), V = uniq(values), P = uniq(profits), R = uniq(pcts);
  if (!Q.length || !V.length || !P.length) return null;
  let best = null;
  for (const [qty, nq] of Q) for (const [value, nv] of V) for (const [abs, np] of P) for (const [pct, nr] of R.length ? R : [[null, 0]]) for (const s of sign ? [sign] : [1, -1]) {
    const row = { qty, value, profit: s * abs, pct }, c = check(row);
    const score = (c.pct ? 20 : 0) + (c.price ? 10 : 0) + nq + nv + np + nr;
    if (!best || score > best.score) best = { ...row, score, sure: !!c.pct && c.price && nv > 1 && np > 1 };
  }
  return best;
}

const hangul = s => (s.match(/[가-힣]/g) || []).length;
function near(a, b) { // 한 글자까지 다른 것을 같은 것으로 본다
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, miss = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++miss > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return miss + (a.length - i) + (b.length - j) <= 1;
}

/** 종목명 한 줄: 후보들 중 한글이 가장 많이 살아 있는 것을 고르고 영문을 보충한다. */
export function nameLine(texts) {
  const list = texts.map(t => PREFIX.reduce((x, [a, b]) => x.replace(a, b), t.trim())).map(t => t.replace(/[|_~`'"“”‘’=<>{}[\]\\]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  for (const t of list) { const u = nameKey(t), b = BRANDS.find(b => b.toUpperCase() === u); if (b) return b; }
  for (const t of list) { const u = nameKey(t), b = BRANDS.find(b => b.length > 3 && near(b.toUpperCase(), u)); if (b) return b; }
  let best = list.reduce((a, b) => hangul(b) > hangul(a) ? b : a, list[0] || "");
  if (hangul(best)) best = best.replace(/([가-힣]) (?=[가-힣])/g, "$1");
  const top = list.map(t => /TOP ?(\d{1,2})(?!\d)/.exec(t)).find(Boolean);
  if (top && !/TOP/.test(best)) best = best.replace(/\d{4,}/, "TOP" + top[1]);
  for (const [a, b] of WORDS) best = best.replace(a, b);
  return best;
}

const mid = b => (b.y0 + b.y1) / 2;
function clusters(passes, gap) { // 여러 번 읽은 줄을 높이가 같은 것끼리 묶는다
  const all = passes.flatMap((lines, pass) => lines.map(l => ({ ...l, pass, y: mid(l.bbox) }))).sort((a, b) => a.y - b.y);
  const out = [];
  for (const l of all) {
    const c = out.at(-1);
    if (c && l.y - c.y < gap) { c.items.push(l); c.y = c.items.reduce((t, x) => t + x.y, 0) / c.items.length; c.y0 = Math.min(c.y0, l.bbox.y0); c.y1 = Math.max(c.y1, l.bbox.y1); }
    else out.push({ y: l.y, y0: l.bbox.y0, y1: l.bbox.y1, items: [l] });
  }
  return out;
}

/**
 * left/right: 왼쪽(종목명·수량), 오른쪽(금액·손익)을 여러 번 읽은 결과. 줄 = {text, bbox:{x0,y0,x1,y1}}
 * signAt(y0, y1): 그 높이의 오른쪽 글자 색 → +1(빨강) / -1(파랑) / 0
 */
export function buildRows({ left, right, width, signAt = () => 0 }) {
  const L = clusters(left, width * .02), R = clusters(right, width * .02), rows = [];
  const texts = c => c.items.map(i => i.text), isQty = c => texts(c).some(t => QTY.test(t.trim()));
  let group = [];
  const flush = qty => {
    // 수량 바로 위에 붙어 있는 줄만 이 종목의 이름이다(제목·메뉴 글자는 멀리 떨어져 있다)
    const names = [];
    for (let i = group.length - 1, y = qty ? qty.y : group.at(-1)?.y; i >= 0 && y - group[i].y < width * .068; i--) { names.unshift(group[i]); y = group[i].y; }
    group = [];
    const parts = names.map(c => nameLine(texts(c))).filter(Boolean);
    if (!parts.length && !qty) return;
    const brand = BRANDS.includes(parts[0]) && parts.length > 1;
    const name = brand ? parts[0] + " " + parts.slice(1).join("") : parts.join("");
    const y0 = (names[0] || qty).y0, y1 = (qty || names.at(-1)).y1, pad = width * .012;
    const mine = R.filter(c => c.y > y0 - pad && c.y < y1 + pad);
    const pl = mine.filter(c => texts(c).some(t => /[(%]/.test(t))), val = mine.filter(c => !pl.includes(c) && texts(c).some(t => digits(t).length > 2));
    const got = qty && choose({
      qtys: texts(qty).map(quantities), values: val.slice(0, 1).flatMap(texts).map(amounts),
      profits: pl.slice(0, 1).flatMap(texts).map(amounts), pcts: pl.slice(0, 1).flatMap(texts).map(percents),
      sign: pl[0] ? signAt(pl[0].y0, pl[0].y1) : 0,
    });
    if (!got && !mine.length) return; // 금액이 없는 글자 묶음은 종목이 아니다
    rows.push({
      name, y0, y1, qty: got?.qty ?? (qty ? texts(qty).flatMap(quantities)[0] ?? null : null),
      value: got?.value ?? val.flatMap(texts).flatMap(amounts)[0] ?? null, profit: got?.profit ?? null, pct: got?.pct ?? null,
      state: !qty || !got ? "cut" : got.sure && name ? "ok" : "check",
    });
  };
  for (const c of L) isQty(c) ? flush(c) : group.push(c);
  flush(null);
  return rows;
}

/** 이어 찍은 캡처를 합친다. 같은 종목은 한 번만, 잘린 줄은 온전한 줄이 있으면 버린다. */
export function mergeRows(rows) {
  const rank = { ok: 2, check: 1, cut: 0 }, out = [];
  for (const r of rows) {
    const k = nameKey(r.name);
    const i = out.findIndex(o => nameKey(o.name) === k || (r.qty && r.qty === o.qty && r.value === o.value)
      || ((r.state === "cut" || o.state === "cut") && r.value && r.value === o.value));
    if (i < 0) { out.push(r); continue; }
    const o = out[i], keep = rank[r.state] > rank[o.state] ? r : o, other = keep === r ? o : r;
    // 위가 가려져 이름이 짧게 읽힌 경우 더 긴 이름을 쓴다
    out[i] = nameKey(other.name).length > nameKey(keep.name).length && other.state !== "cut" ? { ...keep, name: other.name } : keep;
  }
  return out;
}

export const totals = list => {
  const value = list.reduce((t, h) => t + h.value, 0), profit = list.reduce((t, h) => t + h.profit, 0), cost = value - profit;
  return { value, profit, cost, rate: cost > 0 ? profit / cost * 100 : null };
};

/** 확인을 마친 종목을 저장된 목록에 합친다. all이면 그 증권사에서 이번에 없는 종목을 지운다. */
export function applyHoldings(holdings, broker, rows, day, all) {
  const keys = new Set(rows.map(r => nameKey(r.name)));
  const rest = holdings.filter(h => h.broker !== broker || (!all && !keys.has(nameKey(h.name))));
  return [...rest, ...rows.map(r => ({ broker, name: r.name.trim(), qty: r.qty, value: r.value, profit: r.profit, updated: day }))]
    .sort((a, b) => b.value - a.value);
}
