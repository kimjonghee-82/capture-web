// 프로필 자료의 모양과 계산. 화면이나 브라우저 기능을 쓰지 않는다. (PC용 내 자산 플래너와 같은 계산: 이동평균법, 수수료·세금 포함)
import { nameKey } from "./parse.js";

export const EXPENSE = ["식비", "카페·간식", "교통", "생활·쇼핑", "주거·통신", "의료·건강", "문화·여가", "교육", "경조·선물", "카드대금", "미분류"];
export const INCOME = ["급여", "이자·배당", "기타수입"];
export const TRANSFER = "이체"; // 내 계좌 사이의 이동: 수입·지출 합계에서 제외
export const BROKERS = ["토스증권", "키움증권", "LS증권", "기타"];
export const KINDS = ["예금·현금", "증권 예수금", "연금·보험", "부동산·보증금", "기타 자산", "대출·부채"];
const DEBT = "대출·부채", EPS = 1e-9;

// ---------- 자동 분류 ----------
// 위에서부터 먼저 맞는 분류가 적용된다. 겹치는 말(쿠팡이츠/쿠팡)은 구체적인 쪽을 위에 둔다.
const EXPENSE_WORDS = [
  ["식비", "배달의민족 우아한형제 요기요 쿠팡이츠 식당 김밥 국밥 치킨 피자 버거 맥도날드 롯데리아 이마트 홈플러스 롯데마트 하나로마트 마켓컬리 정육 반찬 분식"],
  ["카페·간식", "스타벅스 투썸 이디야 메가커피 메가엠지씨 컴포즈 빽다방 커피 카페 베이커리 파리바게뜨 뚜레쥬르 배스킨 GS25 CU 세븐일레븐 편의점"],
  ["교통", "택시 카카오T 카카오모빌리티 코레일 SRT 버스 지하철 티머니 주유 충전소 주차 하이패스 도로공사 쏘카"],
  ["주거·통신", "월세 관리비 전기 한국전력 도시가스 수도 SKT SK텔레콤 KT LG유플러스 알뜰폰 인터넷요금"],
  ["의료·건강", "병원 의원 약국 치과 한의원 헬스 필라테스 건강보험"],
  ["문화·여가", "넷플릭스 유튜브 YOUTUBE 디즈니 티빙 웨이브 멜론 CGV 메가박스 롯데시네마 호텔 야놀자 여기어때 항공"],
  ["교육", "교보문고 예스24 알라딘 학원 인프런 클래스 서점"],
  ["경조·선물", "축의 부의 선물하기 경조 꽃집"],
  ["카드대금", "카드대금 신한카드 삼성카드 현대카드 국민카드 롯데카드 하나카드 우리카드 BC카드 농협카드"],
  ["생활·쇼핑", "쿠팡 네이버페이 11번가 G마켓 옥션 무신사 올리브영 다이소 이케아 세탁 미용 헤어"],
].map(([c, w]) => [c, w.toUpperCase().split(" ")]);
const INCOME_WORDS = [["급여", ["급여", "월급", "상여", "성과금"]], ["이자·배당", ["이자", "배당"]]];
const TRANSFER_WORDS = ["토스증권", "키움증권", "LS증권", "엘에스증권", "내계좌", "세이프박스", "모으기", "적금"];

function hit(text, words) { // KT, CU 같은 짧은 영문은 앞뒤가 영문이 아닐 때만 인정한다
  for (const w of words) for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + 1)) {
    if (!/^[A-Z0-9]+$/.test(w) || (!/[A-Z0-9]/.test(text[i - 1] || "") && !/[A-Z]/.test(text[i + w.length] || ""))) return true;
  }
  return false;
}
/** amount는 들어온 돈이 +. card면 +도 수입이 아니라 결제 취소(환불)로 본다. */
export function categorize(merchant, amount, rules = {}, card = false) {
  if (Object.hasOwn(rules, merchant)) return rules[merchant];
  const t = merchant.replaceAll(" ", "").toUpperCase(), income = amount > 0 && !card;
  if (income) for (const [c, w] of INCOME_WORDS) if (hit(t, w)) return c;
  if (hit(t, TRANSFER_WORDS)) return TRANSFER;
  if (income) return "기타수입";
  return EXPENSE_WORDS.find(([, w]) => hit(t, w))?.[0] || "미분류";
}

// ---------- 자료 ----------
// holdings: 캡처로 읽은 보유 종목, covered: 증권사별로 '모두 찍었다'고 저장한 날, nets: 날짜별 순자산
export const empty = () => ({ v: 2, seq: 0, holdings: [], covered: {}, fixes: {}, ledger: [], rules: {}, budgets: {}, trades: [], dividends: [], prices: {}, assets: [], nets: [], settings: {} });

/** 첫 버전(보유 종목만 있던 때)의 자료도 그대로 이어 쓴다. */
export function migrate(old) {
  const d = { ...empty(), ...old };
  if (!old.v) { d.v = 2; d.nets = (old.snaps || []).map(s => ({ date: s.date, total: s.value })); delete d.snaps; }
  return d;
}

// ---------- 입력값 검증 ----------
const text = (v, label, required = true, limit = 200) => {
  v = String(v ?? "").trim();
  if (required && !v) throw new Error(`${label}을(를) 입력해 주세요.`);
  return v.slice(0, limit);
};
const day = v => { const t = new Date(v + "T00:00:00Z"); if (!/^\d{4}-\d\d-\d\d$/.test(v) || isNaN(t) || t.toISOString().slice(0, 10) !== v) throw new Error("날짜를 확인해 주세요."); return v; };
export const number = (v, label, { low, above } = {}) => {
  const s = String(v ?? "").replace(/[,\s]/g, "") || "0", n = /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : NaN;
  if (isNaN(n)) throw new Error(`${label}은(는) 숫자로 입력해 주세요.`);
  if (Math.abs(n) > 1e13) throw new Error(`${label} 값을 확인해 주세요.`);
  if (low != null && n < low) throw new Error(`${label}은(는) ${low} 이상이어야 합니다.`);
  if (above != null && n <= above) throw new Error(`${label}은(는) ${above}보다 커야 합니다.`);
  return n;
};
const choice = (v, list, label) => { if (!list.includes(v)) throw new Error(`${label}을(를) 선택해 주세요.`); return v; };
const security = d => {
  const market = choice(d.market, ["KR", "US"], "시장");
  return { date: day(d.date), broker: choice(d.broker, BROKERS, "증권사"), market, name: text(d.name, "종목명"), symbol: text(d.symbol, "종목코드", false, 20).toUpperCase(), fx: market === "KR" ? 1 : number(d.fx, "환율", { above: 0 }) };
};
const CLEAN = {
  ledger: d => {
    const amount = Math.round(number(d.amount, "금액"));
    if (!amount) throw new Error("금액을 입력해 주세요.");
    return { date: day(d.date), amount, merchant: text(d.merchant, "내용"), category: choice(d.category, [...EXPENSE, ...INCOME, TRANSFER], "분류"), memo: text(d.memo, "메모", false, 1000) };
  },
  trades: d => ({ ...security(d), side: choice(d.side, ["BUY", "SELL"], "매매 구분"), qty: number(d.qty, "수량", { above: 0 }), price: number(d.price, "단가", { above: 0 }), fee: number(d.fee, "수수료", { low: 0 }), tax: number(d.tax, "세금", { low: 0 }), memo: text(d.memo, "메모", false, 1000) }),
  dividends: d => ({ ...security(d), amount: number(d.amount, "세전 배당금", { above: 0 }), tax: number(d.tax, "세금", { low: 0 }) }),
  assets: d => ({ name: text(d.name, "이름"), kind: choice(d.kind, KINDS, "종류"), amount: Math.round(number(d.amount, "금액", { low: 0 })) }),
};
export function saveRow(data, table, d) {
  const v = CLEAN[table](d);
  if (!d.id) { data[table].push({ id: ++data.seq, ...v }); return; }
  const old = data[table].find(x => x.id === d.id);
  if (!old) throw new Error("이미 삭제된 항목입니다.");
  Object.assign(old, v);
}
export const deleteRow = (data, table, id) => { data[table] = data[table].filter(x => x.id !== id); };
export const priceKey = (market, name) => market + "|" + nameKey(name);
export function setSetting(data, key, value) {
  const n = number(value, "값", { low: 0 });
  if (key === "goal_rate" && n > 100) throw new Error("연 수익률은 100% 이하로 입력해 주세요.");
  if (key === "usdkrw" && !n) delete data.settings.usdkrw; else data.settings[key] = n; // 0이면 자동 환율로 돌아간다
}

// ---------- 거래내역 파일 ----------
export const markDuplicates = (data, items) => { const have = new Set(data.ledger.map(t => t.key)); return items.map(i => ({ ...i, duplicate: have.has(i.key) })); };
export function addImported(data, items) {
  const fresh = markDuplicates(data, items).filter(i => !i.duplicate);
  for (const { duplicate, ...i } of fresh) data.ledger.push({ id: ++data.seq, ...i });
  return fresh.length;
}

// ---------- 보유 종목과 순자산 ----------
const byDate = (a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id;

/** 거래를 날짜순으로 되짚는다. 매도에는 realized(원)와 realized_rate(%)를 붙인다. */
export function compute(list) {
  const pos = new Map(), trades = [...list].sort(byDate).map(t => ({ ...t, key: nameKey(t.name), realized: null, realized_rate: null }));
  for (const t of trades) {
    const k = [t.broker, t.market, t.key].join("|");
    if (!pos.has(k)) pos.set(k, { broker: t.broker, market: t.market, key: t.key, qty: 0, cost: 0, cost_krw: 0, incomplete: false });
    const p = pos.get(k), gross = t.qty * t.price;
    Object.assign(p, { name: t.name, symbol: t.symbol || p.symbol || "", last_price: t.price, last_date: t.date });
    t.amount_krw = gross * t.fx;
    if (t.side === "BUY") {
      const paid = gross + t.fee + t.tax;
      p.qty += t.qty; p.cost += paid; p.cost_krw += paid * t.fx;
    } else if (t.qty > p.qty + EPS) { // 매수 기록이 빠져 원가를 알 수 없다. 추정하지 않고 표시만 한다.
      Object.assign(p, { qty: 0, cost: 0, cost_krw: 0, incomplete: true }); t.incomplete = true;
    } else {
      const part = t.qty / p.qty, basis = p.cost_krw * part;
      t.realized = (gross - t.fee - t.tax) * t.fx - basis;
      t.realized_rate = basis ? t.realized / basis * 100 : null;
      p.qty -= t.qty; p.cost -= p.cost * part; p.cost_krw -= basis;
      if (p.qty < EPS) Object.assign(p, { qty: 0, cost: 0, cost_krw: 0 });
    }
  }
  return { trades, positions: [...pos.values()] };
}

export function usdkrw(data) {
  if (data.settings.usdkrw) return [data.settings.usdkrw, "직접 입력"];
  const last = data.trades.filter(t => t.market === "US").sort(byDate).at(-1);
  return last ? [last.fx, "최근 거래 환율"] : [1400, "임시값"];
}
const total = (list, f) => list.reduce((t, x) => t + f(x), 0);
const short = d => d.slice(5).replace("-", ".");

export function overview(data) {
  const [fx, fx_source] = usdkrw(data), { trades, positions } = compute(data.trades), id = h => h.broker + "|" + h.key;
  // 캡처한 종목은 증권사 화면의 값을 그대로 쓴다(매매 기록으로 계산한 값보다 우선)
  const shots = data.holdings.map(h => {
    const key = nameKey(h.name), cost = h.value - h.profit, mine = trades.filter(t => t.broker === h.broker && t.market === "KR" && t.key === key);
    return { broker: h.broker, market: "KR", key, name: h.name, symbol: mine.find(t => t.symbol)?.symbol || "", qty: h.qty, avg: cost / h.qty, price: h.value / h.qty, value: h.value, cost_krw: cost, auto: true,
      price_note: short(h.updated) + " 캡처", stale: mine.some(t => t.date > h.updated) };
  });
  const seen = new Set(shots.map(id));
  const counted = positions.filter(p => p.qty > EPS && !(p.market === "KR" && seen.has(id(p))) && !(p.market === "KR" && data.covered[p.broker] >= p.last_date)).map(p => {
    const q = data.prices[priceKey(p.market, p.name)], price = q ? q.price : p.last_price;
    return { ...p, price, price_note: q ? short(q.date) + " 입력" : "최근 거래가", avg: p.cost / p.qty, value: p.qty * price * (p.market === "US" ? fx : 1) };
  });
  const holdings = [...shots, ...counted].map(h => ({ ...h, profit: h.value - h.cost_krw, rate: h.cost_krw ? (h.value - h.cost_krw) / h.cost_krw * 100 : 0 })).sort((a, b) => b.value - a.value);
  const stock = total(holdings, h => h.value), other = total(data.assets.filter(a => a.kind !== DEBT), a => a.amount), debt = total(data.assets.filter(a => a.kind === DEBT), a => a.amount);
  return { holdings, trades: trades.reverse(), dividends: data.dividends.map(d => ({ ...d, key: nameKey(d.name), net_krw: (d.amount - d.tax) * d.fx })).sort((a, b) => byDate(b, a)),
    assets: data.assets, fx, fx_source, stock, other, debt, net: stock + other - debt };
}

/** 오늘 자 순자산을 남긴다. 바뀐 것이 있으면 true. */
export function recordNet(data, today) {
  const p = overview(data);
  if (!p.holdings.length && !data.assets.length && !data.nets.length) return false;
  const now = data.nets.find(n => n.date === today), net = Math.round(p.net);
  if (now?.total === net) return false;
  data.nets = [...data.nets.filter(n => n.date !== today), { date: today, total: net }].sort((a, b) => a.date < b.date ? -1 : 1);
  return true;
}

/** 화면이 쓰는 모양으로 바꾼다. */
export const state = (data, today) => ({
  today, ledger: [...data.ledger].sort((a, b) => a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.time || "") !== (b.time || "") ? ((a.time || "") < (b.time || "") ? 1 : -1) : b.id - a.id),
  budgets: data.budgets, settings: data.settings, snapshots: data.nets, portfolio: overview(data),
});

// ---------- 샘플 ----------
export function sample(today) { // 둘러보기용 가상 자료. 가격과 금액은 모두 지어낸 값이다.
  const data = empty(), at = Date.parse(today + "T00:00:00Z"), iso = t => new Date(t).toISOString().slice(0, 10), ago = n => iso(at - n * 864e5);
  let seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, range = (lo, hi, step) => lo + Math.floor(rnd() * ((hi - lo) / step)) * step;
  const [Y, M] = today.split("-").map(Number), spend = (date, merchant, amount, time) => { if (date <= today) data.ledger.push({ id: ++data.seq, date, time, amount, merchant, category: categorize(merchant, amount), memo: "" }); };
  const daily = [["스타벅스", 4500, 9800, .35], ["배달의민족", 16000, 34000, .22], ["GS25 편의점", 2500, 9000, .3], ["이마트", 32000, 96000, .12], ["카카오T 택시", 6500, 19000, .13], ["쿠팡", 12000, 68000, .14], ["동네식당", 9000, 14000, .5], ["올리브영", 14000, 42000, .05], ["CGV", 15000, 32000, .04], ["우리동네약국", 4000, 16000, .04], ["교보문고", 14000, 36000, .04]];
  for (let back = 5; back >= 0; back--) {
    const first = Date.UTC(Y, M - 1 - back, 1), end = Date.UTC(Y, M - back, 1), on = n => iso(first + (n - 1) * 864e5);
    for (const [n, name, amount] of [[1, "월세", -550000], [5, "티머니 교통카드", -62000], [10, "SK텔레콤", -59000], [12, "넷플릭스", -17000], [15, "관리비", -range(98000, 146000, 1000)], [18, "급여", 3450000], [19, "토스증권 입금", -700000], [25, "토스뱅크 이자", range(8000, 14000, 10)]]) spend(on(n), name, amount, "09:00");
    for (let d = first; d < end; d += 864e5) for (const [name, lo, hi, p] of daily) if (rnd() < p) spend(iso(d), name, -range(lo, hi, 100), `${String(range(8, 23, 1)).padStart(2, "0")}:${String(range(0, 60, 1)).padStart(2, "0")}`);
  }
  data.budgets = { "식비": 900000, "카페·간식": 180000, "교통": 180000, "생활·쇼핑": 250000, "주거·통신": 750000, "문화·여가": 100000 };
  for (const [n, broker, market, symbol, name, side, qty, price, fee, tax, fx, memo] of [
    [340, "키움증권", "KR", "005930", "삼성전자", "BUY", 60, 61200, 550, 0, 1, "분할 매수 1차"], [320, "토스증권", "US", "AAPL", "애플", "BUY", 12, 192.4, 2.3, 0, 1378, "장기 보유 목적"],
    [300, "토스증권", "US", "SCHD", "SCHD", "BUY", 90, 26.1, 2.3, 0, 1382, "배당 포트폴리오"], [270, "LS증권", "KR", "105560", "KB금융", "BUY", 30, 78500, 350, 0, 1, "배당 확대 기대"],
    [230, "키움증권", "KR", "035420", "NAVER", "BUY", 15, 188000, 420, 0, 1, ""], [190, "키움증권", "KR", "005930", "삼성전자", "BUY", 40, 66800, 400, 0, 1, "분할 매수 2차"],
    [150, "키움증권", "KR", "035420", "NAVER", "SELL", 15, 173500, 390, 3900, 1, "손절 기준 도달. 진입 근거가 약했음"], [120, "토스증권", "US", "MSFT", "마이크로소프트", "BUY", 5, 418, 2.1, 0, 1391, ""],
    [75, "토스증권", "US", "AAPL", "애플", "SELL", 4, 231.5, .9, .1, 1402, "비중 조절"], [40, "키움증권", "KR", "005930", "삼성전자", "SELL", 30, 74300, 330, 3340, 1, "목표가 도달, 일부 익절"],
    [12, "LS증권", "KR", "105560", "KB금융", "SELL", 10, 92400, 140, 1390, 1, "일부 수익 실현"], [6, "토스증권", "US", "SCHD", "SCHD", "BUY", 20, 27.8, .6, 0, 1410, "월 적립"],
  ]) data.trades.push({ id: ++data.seq, date: ago(n), broker, market, symbol, name, side, qty, price, fee, tax, fx, memo });
  const div = (n, broker, market, symbol, name, amount, tax, fx) => data.dividends.push({ id: ++data.seq, date: ago(n), broker, market, symbol, name, amount, tax, fx });
  for (const [n, a, t] of [[285, 22.5, 3.38], [195, 23.4, 3.51], [105, 23.4, 3.51], [14, 24.3, 3.65]]) div(n, "토스증권", "US", "SCHD", "SCHD", a, t, 1395);
  for (const n of [230, 140, 50]) div(n, "토스증권", "US", "AAPL", "애플", 3, .45, 1390);
  for (const [n, q] of [[250, 60], [160, 100], [70, 100]]) div(n, "키움증권", "KR", "005930", "삼성전자", q * 361, Math.round(q * 361 * .154), 1);
  for (const n of [210, 120, 30]) div(n, "LS증권", "KR", "105560", "KB금융", 23700, 3650, 1);
  for (const [m, name, price] of [["KR", "삼성전자", 75200], ["KR", "KB금융", 93800], ["US", "애플", 236.8], ["US", "SCHD", 28.1], ["US", "마이크로소프트", 441.2]]) data.prices[priceKey(m, name)] = { price, date: today };
  for (const [name, kind, amount] of [["토스뱅크 통장", "예금·현금", 6240000], ["정기예금", "예금·현금", 10000000], ["토스증권 예수금", "증권 예수금", 830000], ["키움증권 예수금", "증권 예수금", 1460000], ["연금저축", "연금·보험", 5200000], ["월세 보증금", "부동산·보증금", 10000000], ["학자금 대출", DEBT, 4300000]]) data.assets.push({ id: ++data.seq, name, kind, amount });
  data.settings = { usdkrw: 1408, goal_amount: 1e8, goal_monthly: 1e6, goal_rate: 4 };
  const net = overview(data).net;
  for (let back = 11; back > 0; back--) data.nets.push({ date: iso(Date.UTC(Y, M - back, 1)), total: Math.round(net * (1 - back * .021 + (rnd() - .5) * .016)) });
  data.nets = data.nets.filter(n => n.date < today);
  recordNet(data, today);
  return data;
}
