// 가계부와 자산 플래너 화면. 상태(S)와 고른 조건(ui)만 보고 HTML을 만든다.
import { $, bars, esc, fmt, legend, line, money, options, pct, signed, sum, tableView, tile, tone, width, won } from "./charts.js";
import { BROKERS, EXPENSE, INCOME, KINDS, TRANSFER } from "./model.js";

const PAGE = 20, START = { view: "planner", sub: "overview", month: null, q: "", cat: "", broker: "", year: null, pickMonth: 0, stock: null, stockYear: null, stockRows: PAGE }; // pickMonth 0 = 전체
export const ui = { ...START };
export const resetUi = () => Object.assign(ui, START);
export let S = null; // model.js 의 state()
export const setState = s => { S = s; if (s) { ui.month ??= s.today.slice(0, 7); ui.year ??= s.today.slice(0, 4); } };

export const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number), t = y * 12 + mo - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`; };
const monthName = m => `${m.slice(0, 4)}년 ${+m.slice(5)}월`, dayName = d => `${+d.slice(5, 7)}월 ${+d.slice(8)}일`;
export const picker = (label, cls = "primary") => `<label class="button file ${cls}">${label}<input type="file" class="captures" accept="image/*" multiple></label>`;

// ---------- 가계부 ----------
function monthTotals(m) {
  const r = S.ledger.filter(t => t.date.startsWith(m));
  return { income: sum(r.filter(t => INCOME.includes(t.category)), t => t.amount), expense: -sum(r.filter(t => EXPENSE.includes(t.category)), t => t.amount) };
}
export const catOptions = now => `<optgroup label="지출">${options(EXPENSE, now)}</optgroup><optgroup label="수입">${options(INCOME, now)}</optgroup><optgroup label="합계에서 제외">${options([[TRANSFER, "이체 (내 계좌끼리)"]], now)}</optgroup>`;

export function ledgerView() {
  if (!S.ledger.length) return `<section class="card empty"><h2>아직 거래내역이 없습니다</h2>
    <p>토스뱅크나 카드사에서 받은 엑셀·CSV 파일을 가져오거나 직접 적어 주세요.</p>
    <button class="primary" data-act="import">파일 가져오기</button><button data-act="add-ledger">직접 추가</button></section>`;
  const m = ui.month, now = monthTotals(m), prev = monthTotals(shiftMonth(m, -1)), list = S.ledger.filter(t => t.date.startsWith(m)), left = now.income - now.expense, partial = m >= S.today.slice(0, 7);
  const cats = EXPENSE.map(name => ({ name, value: -sum(list.filter(t => t.category === name), t => t.amount), budget: S.budgets[name] || 0 })).filter(c => c.value || c.budget).sort((a, b) => b.value - a.value);
  const top = Math.max(1, ...cats.map(c => Math.max(c.value, c.budget))), months = Array.from({ length: 6 }, (_, i) => shiftMonth(m, i - 5)), totals = months.map(monthTotals), unsorted = list.filter(t => t.category === "미분류").length;
  return `<div class="bar"><div class="group"><button data-act="month" data-n="-1" aria-label="이전 달">‹</button><h1 class="month">${monthName(m)}</h1>
      <button data-act="month" data-n="1" aria-label="다음 달" ${partial ? "disabled" : ""}>›</button></div>
    <div class="group"><button data-act="add-ledger">직접 추가</button><button class="primary" data-act="import">파일 가져오기</button></div></div>
  <section class="tiles">${tile("수입", won(now.income), `지난달 ${won(prev.income)}`)}${tile("지출", won(now.expense), `지난달 ${won(prev.expense)}`)}
    ${tile("남은 돈", won(left), partial ? "오늘까지 기준" : "수입 − 지출")}${tile("저축률", now.income > 0 ? fmt(left / now.income * 100) + "%" : "–", "남은 돈 ÷ 수입")}</section>
  <div class="two"><section class="card"><div class="bar"><h2>분류별 지출</h2>${cats.some(c => c.budget) ? '<span class="muted">세로선은 예산</span>' : ""}</div>
    ${cats.map(c => `<div class="cat"><span>${esc(c.name)}</span><div class="track" data-tip="${esc(`${c.name}\n지출 ${won(c.value)}${c.budget ? "\n예산 " + won(c.budget) : ""}`)}">
      <i style="width:${Math.max(0, c.value) / top * 100}%"></i>${c.budget ? `<u style="left:calc(${c.budget / top * 100}% - 2px)"></u>` : ""}</div>
      <span class="n">${won(c.value)}</span><button class="link" data-act="budget" data-cat="${esc(c.name)}">예산</button>
      ${c.budget && c.value > c.budget ? `<em class="over">⚠ 예산보다 ${won(c.value - c.budget)} 더 썼습니다</em>` : ""}</div>`).join("") || '<p class="empty">이 달의 지출이 없습니다.</p>'}</section>
  <section class="card"><div class="bar"><h2>최근 6개월</h2>${legend([["수입", "var(--s1)"], ["지출", "var(--s2)"]])}</div>
    ${bars(months.map(x => +x.slice(5) + "월"), [{ name: "수입", color: "var(--s1)", values: totals.map(t => t.income) }, { name: "지출", color: "var(--s2)", values: totals.map(t => t.expense) }], true)}</section></div>
  <section class="card"><div class="bar"><h2>거래내역</h2><div class="group">${unsorted ? `<button class="link" data-act="unsorted">미분류 ${unsorted}건 보기</button>` : ""}
      <select id="cat" aria-label="분류 필터"><option value="">모든 분류</option>${catOptions(ui.cat)}</select>
      <input id="q" type="search" placeholder="가맹점·메모 검색" aria-label="거래 검색" value="${esc(ui.q)}"></div></div><div id="rows">${ledgerRows()}</div></section>`;
}
export function ledgerRows() {
  const q = ui.q.toLowerCase(), r = S.ledger.filter(t => t.date.startsWith(ui.month) && (!ui.cat || t.category === ui.cat) && (!q || (t.merchant + t.memo).toLowerCase().includes(q)));
  if (!r.length) return '<p class="empty">조건에 맞는 거래가 없습니다.</p>';
  return `<div class="scroll"><table><tr><th>날짜</th><th>내용</th><th>분류</th><th class="n">금액</th><th class="wide"></th></tr>${r.map(t => `<tr>
    <td class="nw">${+t.date.slice(8)}일${t.time ? `<small>${esc(t.time.slice(0, 5))}</small>` : ""}</td><td>${esc(t.merchant)}${t.memo ? `<small>${esc(t.memo)}</small>` : ""}</td>
    <td><select data-row-cat="${t.id}" aria-label="${esc(t.merchant)} 분류">${catOptions(t.category)}</select></td>
    <td class="n">${t.amount > 0 ? "+" : ""}${won(t.amount)}<button class="link phone" data-act="edit-ledger" data-id="${t.id}">수정</button></td><td class="n wide"><button class="link" data-act="edit-ledger" data-id="${t.id}">수정</button></td></tr>`).join("")}</table></div>
    <p class="muted">${r.length}건</p>`;
}

// ---------- 자산 플래너 ----------
const SUBS = { overview: "전체 자산", trades: "매매일지", dividends: "배당", goal: "목표", data: "자료 관리" };
export const plannerView = me => `<nav class="sub" aria-label="자산 메뉴">${Object.entries(SUBS).map(([k, l]) => `<button data-act="sub" data-k="${k}" ${ui.sub === k ? 'aria-current="page"' : ""}>${l}</button>`).join("")}</nav>${{ overview, trades: tradesView, dividends: dividendsView, goal: goalView, data: () => dataView(me) }[ui.sub]()}`;

function overview() {
  if (ui.stock) return stockView();
  const p = S.portfolio;
  if (!p.holdings.length && !p.assets.length && !p.trades.length) return `<section class="card empty"><h2>보유 종목 화면을 캡처해 올려 주세요</h2>
    <p>토스증권의 <b>내 투자</b> 화면에 맞춰져 있습니다. 여러 장을 한 번에 골라도 되고, 겹친 종목은 한 번만 들어갑니다.</p>${picker("캡처 올리기")}
    <button data-act="add-asset">예금·대출 추가</button><button data-act="add-trade">매매 직접 기록</button>
    <p class="muted gapt">PC에서는 캡처를 끌어다 놓거나 Ctrl+V로 붙여 넣을 수 있습니다.</p></section>`;
  // 색은 순위가 아니라 항목에 고정된다: 증권사 1~3번과 회색(기타), 자산 종류 4~8번
  const COLORS = ["--s1", "--s2", "--s3", "--axis", "--s4", "--s5", "--s6", "--s7", "--s8"];
  const parts = [...BROKERS.map(b => ({ name: b + " 주식", value: sum(p.holdings.filter(h => h.broker === b), h => h.value) })), ...KINDS.slice(0, 5).map(k => ({ name: k, value: sum(p.assets.filter(a => a.kind === k), a => a.amount) }))]
    .map((x, i) => ({ ...x, color: `var(${COLORS[i]})`, dark: i === 4 || i === 3 })).filter(x => x.value > 0);
  const gross = p.stock + p.other, base = S.snapshots.filter(s => s.date < S.today.slice(0, 8) + "02" && s.date !== S.today).at(-1);
  const diff = base ? p.net - base.total : null, profit = sum(p.holdings, h => h.profit), cost = sum(p.holdings, h => h.cost_krw);
  return `<section class="card"><div class="bar"><span class="muted">순자산</span>${picker("캡처 올리기")}</div><p class="hero">${won(p.net)}</p>
      ${diff != null ? `<p><span class="${tone(diff)}">${diff > 0 ? "▲" : diff < 0 ? "▼" : ""} ${won(Math.abs(diff))}</span> <span class="muted">${dayName(base.date)} 대비</span></p>` : ""}
      ${S.snapshots.length > 1 ? line(S.snapshots.map(s => ({ at: Date.parse(s.date), label: s.date.slice(2).replaceAll("-", "."), value: s.total })), "순자산") : '<p class="muted">여는 날마다 순자산이 기록되어 추이 그래프가 만들어집니다.</p>'}</section>
  <section class="tiles">${tile("주식 평가액", won(p.stock))}${tile("주식 평가손익", signed(profit), cost ? pct(profit / cost * 100) : "", tone(profit))}${tile("현금·기타 자산", won(p.other))}${tile("대출·부채", won(p.debt))}</section>
  ${gross > 0 ? `<section class="card"><div class="bar"><h2>자산 구성</h2><span class="muted">부채를 빼기 전 ${won(gross)}</span></div>
    <div class="seg">${parts.map(x => { const s = x.value / gross * 100, tip = `${x.name}\n${won(x.value)} · ${fmt(s, 1)}%`, fits = s / 100 * width() > 48;
      return `<div tabindex="0" role="img" class="${fits ? "" : "slim"}" style="flex:${x.value} 1 0;background:${x.color}${x.dark ? ";color:#0b0b0b" : ""}" data-tip="${esc(tip)}" aria-label="${esc(tip)}">${fits ? fmt(s) + "%" : ""}</div>`; }).join("")}</div>
    ${legend(parts.map(x => [x.name, x.color]))}${tableView(["항목", "금액", "비중"], parts.map(x => [x.name, won(x.value), fmt(x.value / gross * 100, 1) + "%"]))}</section>` : ""}
  <section class="card"><div class="bar"><h2>보유 종목</h2><div class="group"><span class="muted">종목을 누르면 배당과 매매를 봅니다</span>${p.holdings.some(h => h.market === "US") ? `<button class="link" data-act="fx">환율 $1 = ${fmt(p.fx, 2)}원 (${esc(p.fx_source)})</button>` : ""}<button data-act="add-trade">매매 기록</button></div></div>
    ${p.holdings.length ? `<div class="scroll"><table><tr><th>종목</th><th class="n wide">수량</th><th class="n wide">평균단가</th><th class="n wide">현재가</th><th class="n">평가금액</th><th class="n">평가손익</th></tr>
    ${p.holdings.map((h, i) => `<tr class="open" data-act="stock" data-market="${h.market}" data-key="${esc(h.key)}"><td><button class="name" data-act="stock" data-market="${h.market}" data-key="${esc(h.key)}">${esc(h.name)} <span aria-hidden="true">›</span></button><small>${esc(h.broker)}<span class="phone"> · ${fmt(h.qty, 6)}주</span>${h.incomplete ? " · ⚠ 매수 기록 누락" : ""}${h.stale ? " · ⚠ 캡처 뒤 매매 있음" : ""}</small></td>
      <td class="n wide">${fmt(h.qty, 6)}</td><td class="n wide">${money(h.avg, h.market)}</td><td class="n wide">${h.auto ? money(h.price, h.market) : `<button class="link" data-act="price" data-i="${i}" title="현재가 수정">${money(h.price, h.market)}</button>`}<small>${esc(h.price_note)}</small></td>
      <td class="n">${won(h.value)}</td><td class="n"><span class="${tone(h.profit)}">${signed(h.profit)}</span><small>${pct(h.rate)}</small></td></tr>`).join("")}</table></div>` : '<p class="empty">보유 종목이 없습니다. 캡처를 올리거나 매매를 기록하면 계산됩니다.</p>'}</section>
  <section class="card"><div class="bar"><h2>현금·기타 자산과 부채</h2><button data-act="add-asset">자산 추가</button></div>
    ${p.assets.length ? `<div class="scroll"><table><tr><th>이름</th><th>종류</th><th class="n">금액</th><th></th></tr>${p.assets.map(a => `<tr><td>${esc(a.name)}</td><td class="nw">${esc(a.kind)}</td>
      <td class="n">${a.kind === KINDS.at(-1) ? "−" : ""}${won(a.amount)}</td><td class="n"><button class="link" data-act="edit-asset" data-id="${a.id}">수정</button></td></tr>`).join("")}</table></div>` : '<p class="empty">예금, 보증금, 대출 등을 추가하면 순자산에 들어갑니다.</p>'}</section>`;
}

const years = (list, now) => { const y = [...new Set([S.today.slice(0, 4), ...list.map(t => t.date.slice(0, 4))])].sort().reverse(); return [y, y.includes(now) ? now : null]; };
function filters(list, add, label) {
  const [all, now] = years(list, ui.year); ui.year = now || all[0];
  return `<div class="bar"><div class="group"><select id="year" aria-label="연도">${options(all.map(y => [y, y + "년"]), ui.year)}</select>
    <select id="broker" aria-label="증권사"><option value="">모든 증권사</option>${options(BROKERS, ui.broker)}</select></div><button class="primary" data-act="${add}">${label}</button></div>`;
}
const scoped = list => list.filter(t => t.date.startsWith(ui.year) && (!ui.broker || t.broker === ui.broker));
const byMonth = (list, f) => Array.from({ length: 12 }, (_, i) => sum(list.filter(t => +t.date.slice(5, 7) === i + 1), f));
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1 + "월"), monthPick = () => ({ selected: ui.pickMonth, act: "pick-month" });
const inMonth = list => ui.pickMonth ? list.filter(x => +x.date.slice(5, 7) === ui.pickMonth) : list;
const pickNote = text => ui.pickMonth ? `<div class="group"><span>${ui.pickMonth}월 ${text}</span><button data-act="pick-month" data-m="0">전체 보기</button></div>` : '<span class="muted">막대나 월을 누르면 그 달만 봅니다</span>';
const pickLabel = () => ui.pickMonth ? `${ui.pickMonth}월 ` : "";
const MISSING = '<p class="muted">⚠ 매수 기록보다 많이 매도한 거래는 원가를 알 수 없어 손익에서 뺐습니다.</p>';

function tradeTable(list, single) { // single: 한 종목만 볼 때는 종목 대신 증권사를, 날짜에는 연도를 보여 준다
  return `<div class="scroll"><table><tr><th>날짜</th><th>${single ? "증권사" : "종목"}</th><th class="wide">구분</th><th class="n">수량 × 단가</th><th class="n">실현손익</th><th class="wide">메모</th><th class="wide"></th></tr>${list.map(t => { const side = t.side === "BUY" ? "매수" : "매도"; return `<tr>
    <td class="nw">${single ? t.date.slice(2).replaceAll("-", ".") : `${+t.date.slice(5, 7)}.${+t.date.slice(8)}`}</td><td>${single ? esc(t.broker) : `${esc(t.name)}<small class="wide">${esc(t.broker)}</small>`}${t.memo ? `<small class="phone">${esc(t.memo)}</small>` : ""}</td><td class="nw wide">${side}</td>
    <td class="n"><small class="phone">${side} ${fmt(t.qty, 6)}주</small><span class="wide">${fmt(t.qty, 6)} × </span>${money(t.price, t.market)}</td><td class="n">${t.realized != null ? `<span class="${tone(t.realized)}">${signed(t.realized)}</span><small>${pct(t.realized_rate)}</small>` : t.incomplete ? "⚠ 원가 없음" : ""}<button class="link phone" data-act="edit-trade" data-id="${t.id}">수정</button></td>
    <td class="wide">${esc(t.memo)}</td><td class="n wide"><button class="link" data-act="edit-trade" data-id="${t.id}">수정</button></td></tr>`; }).join("")}</table></div>`;
}

function tradesView() {
  const head = filters(S.portfolio.trades, "add-trade", "매매 기록"), r = scoped(S.portfolio.trades), shown = inMonth(r);
  const sold = list => list.filter(t => t.realized != null), sells = sold(r), wins = sells.filter(t => t.realized > 0).length, total = sum(sells, t => t.realized);
  return `${head}<section class="tiles">${tile("실현손익", signed(total), "수수료·세금 반영", tone(total))}${tile("수익 매도 비율", sells.length ? fmt(wins / sells.length * 100) + "%" : "–", `매도 ${sells.length}건 중 ${wins}건`)}
    ${tile("매수 금액", won(sum(r.filter(t => t.side === "BUY"), t => t.amount_krw)))}${tile("매도 금액", won(sum(r.filter(t => t.side === "SELL"), t => t.amount_krw)))}</section>
  ${r.length ? `<section class="card"><div class="bar"><h2>월별 실현손익</h2>${pickNote(signed(sum(sold(shown), t => t.realized)))}</div>${legend([["이익", "var(--s8)"], ["손실", "var(--s1)"]])}
    ${bars(MONTHS, [{ name: "실현손익", color: v => v >= 0 ? "var(--s8)" : "var(--s1)", values: byMonth(sells, t => t.realized) }], false, monthPick())}</section>` : ""}
  <section class="card"><div class="bar"><h2>${pickLabel()}매매일지</h2>${shown.length ? `<span class="muted">${shown.length}건</span>` : ""}</div>${shown.some(t => t.incomplete) ? MISSING : ""}
    ${shown.length ? tradeTable(shown) : `<p class="empty">${ui.pickMonth ? ui.pickMonth + "월에는" : "이 조건의"} 매매 기록이 없습니다.</p>`}</section>`;
}

function stockView() {
  const p = S.portfolio, same = x => x.market === ui.stock.market && x.key === ui.stock.key;
  const held = p.holdings.filter(same), trades = p.trades.filter(same), divs = p.dividends.filter(same), name = (held[0] || trades[0] || divs[0])?.name || ui.stock.key, code = [...held, ...trades, ...divs].find(x => x.symbol)?.symbol;
  const value = sum(held, h => h.value), cost = sum(held, h => h.cost_krw), profit = value - cost, qty = sum(held, h => h.qty), sells = trades.filter(t => t.realized != null), realized = sum(sells, t => t.realized);
  const [all, now] = years(divs, ui.stockYear); ui.stockYear = now || divs[0]?.date.slice(0, 4) || all[0]; // 배당이 있는 최근 연도부터
  const yearDivs = divs.filter(d => d.date.startsWith(ui.stockYear)), shown = inMonth(yearDivs), left = trades.length - ui.stockRows;
  return `<div class="bar"><div class="group"><button data-act="cancel">‹ 전체 자산</button><h1 class="stock">${esc(name)}</h1>${code ? `<span class="muted">${esc(code)}</span>` : ""}</div></div>
  <section class="tiles">${tile("평가금액", won(value), qty ? `${fmt(qty, 6)}주 보유` : "보유하지 않음")}${tile("평가손익", signed(profit), cost ? pct(profit / cost * 100) : "", tone(profit))}
    ${tile("누적 실현손익", signed(realized), `매도 ${sells.length}건`, tone(realized))}${tile("누적 배당", won(sum(divs, d => d.net_krw)), `세후, ${divs.length}회`)}</section>
  ${held.length ? `<section class="card">${held.map(h => `<div class="bar"><span>${esc(h.broker)} · ${fmt(h.qty, 6)}주 · 평균 ${money(h.avg, h.market)} · 현재 ${money(h.price, h.market)} <span class="muted">${esc(h.price_note)}</span></span>
    ${h.auto ? `<button class="link" data-act="edit" data-broker="${esc(h.broker)}">캡처 값 고치기</button>` : `<button class="link" data-act="price" data-i="${p.holdings.indexOf(h)}">현재가 수정</button>`}</div>${h.stale ? '<p class="muted">⚠ 캡처한 뒤에 기록한 매매가 있습니다. 새로 캡처해 올리면 수량과 금액이 맞춰집니다.</p>' : ""}`).join("")}</section>` : ""}
  <section class="card"><div class="bar"><div class="group"><h2>월별 배당</h2>${divs.length ? `<select id="stock-year" aria-label="배당 연도">${options(all.map(y => [y, y + "년"]), ui.stockYear)}</select>` : ""}</div>
      <div class="group">${yearDivs.length ? pickNote(won(sum(shown, d => d.net_krw))) : ""}<button data-act="add-dividend" data-here="1">배당 기록</button></div></div>
    ${yearDivs.length ? `${bars(MONTHS, [{ name: "세후 배당", color: "var(--s1)", values: byMonth(yearDivs, d => d.net_krw) }], false, monthPick())}
      ${shown.length ? `<div class="scroll gapt"><table><tr><th>입금일</th><th class="wide">증권사</th><th class="n">세전</th><th class="n">세금</th><th class="n">세후 (원)</th><th></th></tr>${shown.map(d => `<tr><td class="nw">${d.date.slice(2).replaceAll("-", ".")}</td><td class="wide">${esc(d.broker)}</td>
        <td class="n">${money(d.amount, d.market)}</td><td class="n">${money(d.tax, d.market)}</td><td class="n">${won(d.net_krw)}</td><td class="n"><button class="link" data-act="edit-dividend" data-id="${d.id}">수정</button></td></tr>`).join("")}</table></div>` : `<p class="empty">${ui.pickMonth}월에 받은 배당이 없습니다.</p>`}`
      : `<p class="empty">${divs.length ? ui.stockYear + "년에 " : "이 종목에서 "}받은 배당이 없습니다.</p>`}</section>
  <section class="card"><div class="bar"><h2>세부 매매일지</h2><div class="group"><span class="muted">${trades.length > PAGE ? `${trades.length}건 중 ${Math.min(ui.stockRows, trades.length)}건` : `${trades.length}건`}</span><button data-act="add-trade" data-here="1">매매 기록</button></div></div>
    ${trades.some(t => t.incomplete) ? MISSING : ""}${trades.length ? tradeTable(trades.slice(0, ui.stockRows), true) : '<p class="empty">매매 기록이 없습니다.</p>'}
    ${left > 0 ? `<button class="more" data-act="stock-more">+ ${Math.min(PAGE, left)}건 더 보기</button>` : ""}</section>`;
}
export const moreRows = () => { ui.stockRows += PAGE; };
export const openStock = (market, key) => Object.assign(ui, { stock: { market, key }, stockYear: null, stockRows: PAGE, pickMonth: 0 });

function dividendsView() {
  const head = filters(S.portfolio.dividends, "add-dividend", "배당 기록"), r = scoped(S.portfolio.dividends), total = sum(r, d => d.net_krw), shown = inMonth(r), label = pickLabel();
  const names = [...new Set(shown.map(d => d.key))].map(k => { const l = shown.filter(d => d.key === k); return { n: l[0].name, v: sum(l, d => d.net_krw), c: l.length }; }).sort((a, b) => b.v - a.v);
  const thisMonth = sum(S.portfolio.dividends.filter(d => d.date.startsWith(S.today.slice(0, 7)) && (!ui.broker || d.broker === ui.broker)), d => d.net_krw);
  return `${head}<section class="tiles">${tile("받은 배당", won(total), "세후, 원화 환산")}${tile("월평균", won(total / (ui.year === S.today.slice(0, 4) ? +S.today.slice(5, 7) : 12)))}
    ${tile("이번 달", won(thisMonth))}${tile("배당 종목", new Set(r.map(d => d.key)).size + "개")}</section>
  ${r.length ? `<section class="card"><div class="bar"><h2>월별 배당</h2>${pickNote(won(sum(shown, d => d.net_krw)))}</div>${bars(MONTHS, [{ name: "세후 배당", color: "var(--s1)", values: byMonth(r, d => d.net_krw) }], false, monthPick())}</section>
  ${shown.length ? `<section class="card"><div class="bar"><h2>${label}종목별 배당</h2></div><div class="scroll"><table><tr><th>종목</th><th class="n">횟수</th><th class="n">세후 합계</th></tr>${names.map(x => `<tr><td>${esc(x.n)}</td><td class="n">${x.c}회</td><td class="n">${won(x.v)}</td></tr>`).join("")}</table></div></section>
  <section class="card"><div class="bar"><h2>${label}배당 내역</h2></div><div class="scroll"><table><tr><th>입금일</th><th>종목</th><th class="n wide">세전</th><th class="n wide">세금</th><th class="n">세후 (원)</th><th></th></tr>${shown.map(d => `<tr>
    <td class="nw">${dayName(d.date)}</td><td>${esc(d.name)}<small>${esc(d.broker)}</small></td><td class="n wide">${money(d.amount, d.market)}</td><td class="n wide">${money(d.tax, d.market)}</td>
    <td class="n">${won(d.net_krw)}</td><td class="n"><button class="link" data-act="edit-dividend" data-id="${d.id}">수정</button></td></tr>`).join("")}</table></div></section>` : `<section class="card empty">${ui.pickMonth}월에 받은 배당이 없습니다.</section>`}` : '<section class="card empty">이 조건의 배당 기록이 없습니다.</section>'}`;
}

function goalView() {
  const goal = S.settings.goal_amount || 0, monthly = S.settings.goal_monthly || 0, rate = S.settings.goal_rate || 0, net = S.portfolio.net;
  if (!goal) return `<section class="card empty"><h2>목표 금액을 정해 보세요</h2><p>매달 모을 금액을 넣으면 언제 도달하는지 계산합니다.</p><button class="primary" data-act="goal">목표 정하기</button></section>`;
  const r = (1 + rate / 100) ** (1 / 12) - 1, path = [net];
  while (path.at(-1) < goal && path.length <= 600) path.push(path.at(-1) * (1 + r) + monthly);
  const n = path.length - 1, reached = path.at(-1) >= goal, start = S.today.slice(0, 7), step = Math.max(1, Math.ceil(n / 60));
  const points = path.map((value, i) => ({ value, i })).filter(p => p.i % step === 0 || p.i === n).map(p => ({ value: p.value, label: shiftMonth(start, p.i).slice(2).replace("-", ".") })), done = Math.max(0, Math.min(100, net / goal * 100));
  return `<section class="card"><div class="bar"><h2>목표 ${won(goal)}</h2><button data-act="goal">목표 수정</button></div>
    <p class="hero">${fmt(Math.floor(done))}%</p><div class="meter"><i style="width:${done}%"></i></div>
    <p>${net >= goal ? "목표에 도달했습니다." : `${won(goal - net)} 남았습니다. ` + (reached ? `<b>${monthName(shiftMonth(start, n))}</b>에 도달할 것으로 계산됩니다.` : "지금 조건으로는 50년 안에 도달하지 못합니다. 매달 모을 금액을 늘려 보세요.")}</p></section>
  ${n > 0 && reached ? `<section class="card"><div class="bar"><h2>예상 경로</h2><span class="muted">매달 ${won(monthly)}, 연 ${fmt(rate, 2)}% 가정</span></div>${line(points, "예상 순자산", goal)}
    <p class="muted">입력한 조건이 계속된다고 가정한 단순 계산이며, 실제 수익을 보장하지 않습니다.</p></section>` : ""}`;
}

function dataView(me) {
  const { holdings } = me.data, brokers = [...new Set(holdings.map(h => h.broker))];
  return `<section class="card"><div class="bar"><h2>캡처로 넣은 종목</h2>${picker("캡처 올리기")}</div>
      ${brokers.length ? brokers.map(b => { const l = holdings.filter(h => h.broker === b); return `<div class="bar"><span>${esc(b)} ${l.length}개 <span class="muted">${l.map(h => h.updated).sort().at(-1).replaceAll("-", ".")} 캡처</span></span><button class="link" data-act="edit" data-broker="${esc(b)}">고치기</button></div>`; }).join("") : '<p class="muted">아직 없습니다. 토스증권의 <b>내 투자</b> 화면에 맞춰져 있습니다.</p>'}
      <p class="muted gapt">지금은 보유 종목 화면만 읽습니다. 거래내역·배당·가계부 화면 캡처는 아직 읽지 못하니 직접 적거나 파일로 가져와 주세요.</p></section>
    <section class="card"><h2>백업과 암호</h2><p class="muted">자료는 이 브라우저에만 암호화되어 있습니다. 브라우저 데이터를 지우거나 기기를 바꾸면 사라지니 가끔 백업해 두세요. 다른 기기에서는 첫 화면의 ‘백업 파일 불러오기’로 이어 쓸 수 있습니다.</p>
      <div class="group gapt"><button data-act="backup">암호화 백업 저장</button><button data-act="pin">${me.pin === false ? "4자리 암호로 바꾸기" : "암호 바꾸기"}</button><button class="link" data-act="delete">프로필 삭제</button></div></section>`;
}
export const refreshRows = () => { $("#rows").innerHTML = ledgerRows(); };
