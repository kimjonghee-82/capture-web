// 브라우저에서 tests/ 를 열면 실행된다. 종목과 금액은 모두 지어낸 값이다.
import { amounts, applyHoldings, buildRows, check, choose, mergeRows, nameLine, percents, quantities, totals } from "../parse.js";
import { readCapture } from "../ocr.js";
import * as store from "../store.js";
import { addImported, categorize, compute, deleteRow, empty, markDuplicates, migrate, overview, recordNet, sample, saveRow, setSetting, state } from "../model.js";
import { parseAmount, parseFile, parseWhen } from "../importer.js";

const same = (a, b, m = "") => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m} ${x} ≠ ${y}`); };
const fails = async (work, text) => { try { await work(); } catch (e) { if (e.message.includes(text)) return; throw e; } throw new Error(`‘${text}’ 오류가 나야 합니다`); };
const L = (text, y) => ({ text, bbox: { x0: 0, x1: 100, y0: y - 15, y1: y + 15 } });

const near = n => Math.round(n * 100) / 100, sum = (a, f) => a.reduce((t, x) => t + f(x), 0), bytes = s => new TextEncoder().encode(s);
const trade = (day, side, qty, price, more) => ({ id: day, date: `2026-01-0${day}`, broker: "토스증권", market: "KR", name: "가", symbol: "", side, qty, price, fee: 0, tax: 0, fx: 1, memo: "", ...more });
/** 시험용 압축 파일(엑셀은 압축 파일이다) */
async function zip(files) {
  const head = [], tail = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()), n = bytes(name);
    const h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(8, 8, true); h.setUint32(18, body.length, true); h.setUint16(26, n.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(10, 8, true); c.setUint32(20, body.length, true); c.setUint16(28, n.length, true); c.setUint32(42, at, true);
    head.push(h.buffer, n, body); tail.push(c.buffer, n); at += 30 + n.length + body.length;
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(10, tail.length / 2, true); e.setUint32(16, at, true);
  return new Uint8Array(await new Blob([...head, ...tail, e.buffer]).arrayBuffer());
}

/** 증권 앱의 보유 종목 화면과 비슷한 그림을 그린다. */
async function picture(list, dark) {
  const c = document.createElement("canvas"); c.width = 1080; c.height = 170 + list.length * 230;
  const g = c.getContext("2d"); g.fillStyle = dark ? "#17171c" : "#fff"; g.fillRect(0, 0, c.width, c.height);
  list.forEach(([names, qty, value, profit], i) => {
    let y = 220 + i * 230; const w = (t, x, size, color, align = "left") => { g.font = `${size > 44 ? 600 : 400} ${size}px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y); };
    g.fillStyle = "#f07000"; g.beginPath(); g.roundRect(60, y - 20, 80, 80, 24); g.fill();
    const pct = (Math.abs(profit) / (value - profit) * 100).toFixed(2), text = dark ? "#e4e4e5" : "#333";
    for (const n of names) { w(n, 175, 42, text); y += 60; }
    w(qty.toLocaleString("ko-KR") + "주", 175, 35, dark ? "#7e7e87" : "#999"); y -= 60 * names.length - 20;
    w(value.toLocaleString("ko-KR") + "원", 1015, 46, dark ? "#e4e4e5" : "#4a4a4a", "right"); y += 60;
    w(`${profit > 0 ? "+" : "-"}${Math.abs(profit).toLocaleString("ko-KR")}원 (${pct}%)`, 1015, 35, profit > 0 ? "#e04050" : "#3182f6", "right");
  });
  return new Promise(ok => c.toBlob(ok, "image/png"));
}

const TESTS = {
  "금액: 쉼표를 숫자로 읽은 것을 고친다": () => { same(amounts("-5,4247720원 (20.47%)"), [5424720]); same(amounts("21079,450원"), [21079450]); same(amounts("-2.729100원"), [2729100]); same(amounts("없음"), []); },
  "금액: '원'을 숫자로 읽었을 수도 있다": () => same(amounts("+35230119 (38.56%)"), [35230119, 3523011]),
  "손익률과 수량": () => { same(percents("(38.569%)"), [38.56]); same(percents("(30.0%)"), [30]); same(quantities("2,373주"), [2373]); same(quantities("1.5주"), [1.5, 15]); same(quantities("미국주식"), []); },
  "검산": () => { same(check({ qty: 10, value: 1100000, profit: 100000, pct: 10 }), { pct: true, price: true }); same(check({ qty: 10, value: 1100000, profit: -100000, pct: 10 }).pct, false); same(check({ qty: 7, value: 1100000, profit: 100000, pct: 10 }).price, false); },
  "여러 번 읽은 값 중 맞는 조합을 고른다": () => { const r = choose({ qtys: [[10], [70]], values: [[1100000], [1100000], [7100000]], profits: [[1000009, 100000], [100000]], pcts: [[10]], sign: 0 }); same([r.qty, r.value, r.profit, r.sure], [10, 1100000, 100000, true]); },
  "서로 맞지 않으면 확실하다고 하지 않는다": () => same(choose({ qtys: [[10]], values: [[1100000], [1100000]], profits: [[300000], [300000]], pcts: [[10]], sign: 1 }).sure, false),
  "종목명": () => { same(nameLine(["0660", "TIGER"]), "TIGER"); same(nameLine(["T1GER"]), "TIGER"); same(nameLine(["HIER TOP10HHH", "반도체100210커버드콜액"]), "반도체TOP10커버드콜액"); same(nameLine(["미국시밸류체인", "D|=LI"]), "미국AI밸류체인"); for (const [a, b] of [["5\\하이닉스", "SK하이닉스"], ["[6전자", "LG전자"], ["<8금융", "KB금융"], ["10현대중공업", "HD현대중공업"], ["00500홀딩스", "POSCO홀딩스"], ["삼성전자우", "삼성전자우"]]) same(nameLine([a]), b); },
  "줄을 종목으로 묶고 잘린 종목을 알아본다": () => {
    const left = [L("내 투자", 60), L("TIGER", 250), L("가나다라", 305), L("마바사", 360), L("10주", 410), L("KODEX", 500), L("아자차카", 555)];
    const right = [L("1,100,000원", 310), L("+100,000원 (10.00%)", 365), L("500,000원", 540)];
    const rows = buildRows({ left: [left, left], right: [right, right], width: 1000, signAt: () => 1 });
    same(rows.map(r => [r.name, r.qty, r.value, r.profit, r.state]), [["TIGER 가나다라마바사", 10, 1100000, 100000, "ok"], ["KODEX 아자차카", null, 500000, null, "cut"]]);
  },
  "이어 찍은 캡처는 한 번만 넣는다": () => {
    const a = { name: "KODEX 가나", qty: null, value: 500, profit: null, state: "cut" }, b = { name: "KODEX 가나", qty: 5, value: 500, profit: 10, state: "ok" }, c = { name: "나", qty: 5, value: 500, profit: 10, state: "ok" };
    same(mergeRows([a, b, c]), [b]);
  },
  "저장할 때 다른 증권사와 빠진 종목을 지킨다": () => {
    const h = [{ broker: "A", name: "가", value: 1 }, { broker: "A", name: "나", value: 2 }, { broker: "B", name: "가", value: 3 }], rows = [{ name: "가 ", qty: 1, value: 9, profit: 0 }];
    same(applyHoldings(h, "A", rows, "d", false).map(x => x.broker + x.name + x.value), ["A가9", "B가3", "A나2"]);
    same(applyHoldings(h, "A", rows, "d", true).map(x => x.broker + x.name + x.value), ["A가9", "B가3"]);
    same(totals([{ value: 110, profit: 10 }]), { value: 110, profit: 10, cost: 100, rate: 10 });
  },
  "프로필: 암호 없이는 읽을 수 없고 백업으로 옮길 수 있다": async () => {
    store.useDatabase("capture-planner-test");
    for (const p of await store.list()) await store.remove(p.id);
    for (const p of ["123", "12345", "abcd", "12 4"]) await fails(() => store.create("가", p, p), "4자리"); await fails(() => store.create("가", "1234", "1235"), "다릅니다");
    const me = await store.create("가", "0123", "0123");
    await fails(() => store.create("가", "0123", "0123"), "같은 이름");
    me.data.holdings.push({ name: "비밀종목" }); await store.save(me);
    await fails(() => store.backup(me, "0123", "0123"), "8자"); const file = await store.backup(me, "long enough", "long enough"); if (file.includes("비밀종목")) throw new Error("백업에 원문이 있습니다");
    await store.changePin(me, "4567", "4567"); await store.save(me); await fails(() => store.unlock(me.id, "0123"), "맞지 않습니다"); same((await store.unlock(me.id, "4567")).pin, true);
    for (let i = 0; i < 5; i++) await fails(() => store.unlock(me.id, "9999"), "맞지 않습니다"); await fails(() => store.unlock(me.id, "4567"), "초 뒤에");
    await store.remove(me.id); same(await store.list(), []);
    await fails(async () => store.readBackup("{}"), "백업 파일이 아닙니다");
    await fails(() => store.restore(store.readBackup(file), "4567", "1111", "1111"), "맞지 않습니다"); await store.restore(store.readBackup(file), "long enough", "1111", "1111"); same((await store.unlock(me.id, "1111")).data.holdings, [{ name: "비밀종목" }]);
    await store.remove(me.id);
  },
  // ---------- 가계부와 자산 ----------
  "PC용 플래너와 같은 값을 계산한다": () => {
    const p = overview(sample("2026-12-30")); // 기대값은 PC용 프로그램이 같은 샘플로 계산한 값
    same(near(p.net), 46695491.2); same(near(sum(p.trades, t => t.realized || 0)), 472273.07); same(Math.round(sum(p.dividends, d => d.net_krw)), 261162);
    same(p.holdings.length, 5); same(p.debt, 4300000);
  },
  "이동평균 원가와 손익": () => {
    const { trades, positions } = compute([trade(1, "BUY", 10, 100, { fee: 10 }), trade(2, "BUY", 10, 200), trade(3, "SELL", 5, 300, { fee: 5, tax: 15 })]);
    same(near(trades[2].realized), 1480 - 3010 / 4); same([positions[0].qty, near(positions[0].cost_krw)], [15, 2257.5]);
  },
  "해외 주식은 살 때 환율로 원가를 센다": () => same(near(compute([trade(1, "BUY", 2, 100, { market: "US", fx: 1300 }), trade(2, "SELL", 2, 100, { market: "US", fx: 1400 })]).trades[1].realized), 20000),
  "가진 것보다 많이 팔면 손익을 추정하지 않는다": () => { const { trades, positions } = compute([trade(1, "BUY", 1, 100), trade(2, "SELL", 2, 200)]); same([trades[1].realized, trades[1].incomplete, positions[0].qty], [null, true, 0]); },
  "같은 종목을 캡처와 매매 기록에 넣어도 한 번만 센다": () => {
    const d = empty(); d.trades = [trade(1, "BUY", 10, 100), trade(1, "BUY", 5, 100, { id: 9, name: "나" })];
    same(overview(d).stock, 1500);
    d.holdings = [{ broker: "토스증권", name: "가 ", qty: 10, value: 1200, profit: 200, updated: "2026-01-02" }];
    same(overview(d).stock, 1700); same(overview(d).holdings.map(h => h.key), ["가", "나"]);
    d.covered = { "토스증권": "2026-01-02" }; same(overview(d).stock, 1200, "모두 찍은 뒤에는 캡처에 없는 종목을 세지 않는다");
    d.trades.push(trade(3, "BUY", 1, 100, { id: 10, name: "다" })); same(overview(d).stock, 1300, "캡처 뒤에 산 종목은 센다"); same(overview(d).holdings[0].stale, false);
    d.trades.push(trade(3, "SELL", 1, 100, { id: 11 })); same(overview(d).holdings[0].stale, true);
  },
  "첫 버전 자료를 이어 쓴다": () => {
    const old = { holdings: [{ broker: "토스증권", name: "가", qty: 1, value: 110, profit: 10, updated: "2026-01-01" }], snaps: [{ date: "2026-01-01", value: 110, cost: 100 }], fixes: { A: "가" } }, d = migrate(old);
    same([d.holdings, d.fixes, d.nets, d.ledger, "snaps" in d], [old.holdings, old.fixes, [{ date: "2026-01-01", total: 110 }], [], false]); same(migrate(d), d);
    same(recordNet(d, "2026-01-02"), true); same(recordNet(d, "2026-01-02"), false); same(d.nets.length, 2);
  },
  "직접 입력을 확인하고 저장한다": async () => {
    const d = empty(), row = { date: "2026-02-28", amount: "-12,300", merchant: "가게", category: "식비" };
    saveRow(d, "ledger", row); same([d.ledger[0].id, d.ledger[0].amount], [1, -12300]);
    saveRow(d, "ledger", { ...row, id: 1, amount: 5 }); same([d.ledger.length, d.ledger[0].amount], [1, 5]);
    await fails(() => saveRow(d, "ledger", { ...row, date: "2026-02-30" }), "날짜"); await fails(() => saveRow(d, "ledger", { ...row, amount: "abc" }), "숫자"); await fails(() => saveRow(d, "ledger", { ...row, amount: "0" }), "금액"); await fails(() => saveRow(d, "ledger", { ...row, category: "없음" }), "분류");
    await fails(() => saveRow(d, "trades", trade(1, "BUY", 0, 1)), "수량"); await fails(() => saveRow(d, "assets", { name: "가", kind: "예금·현금", amount: -1 }), "0 이상"); await fails(() => setSetting(d, "goal_rate", 101), "100%");
    deleteRow(d, "ledger", 1); same(d.ledger, []);
  },
  "자동 분류": () => { for (const [m, a, c] of [["쿠팡이츠 배달", -1, "식비"], ["쿠팡", -1, "생활·쇼핑"], ["KT 요금", -1, "주거·통신"], ["KTX매점", -1, "미분류"], ["GS25", -1, "카페·간식"], ["12월 급여", 1, "급여"], ["토스증권", 1, "이체"], ["홍길동", 1, "기타수입"]]) same(categorize(m, a), c, m); same(categorize("쿠팡", 5, {}, true), "생활·쇼핑"); same(categorize("쿠팡", -5, { "쿠팡": "식비" }), "식비"); },
  "거래내역 날짜와 금액": () => {
    same(["2026.01.05 09:03:11", "20260105", "26-1-5", "46027.5", "2026-13-01", "합계"].map(s => parseWhen(s)), [["2026-01-05", "09:03:11"], ["2026-01-05", ""], ["2026-01-05", ""], ["2026-01-05", "12:00:00"], null, null]);
    same(parseWhen("2026-01-05", "093000"), ["2026-01-05", "09:30:00"]); same(["1,000원", "-500", "(300)", "₩ 20", "", "가"].map(parseAmount), [1000, -500, -300, 20, null, null]);
  },
  "CSV: 통장과 카드": async () => {
    const a = await parseFile(bytes('안내문\n거래일시,적요,거래금액,메모\n2026-01-05 09:00,"가게, 본점","-1,000",\n2026-01-05 09:00,"가게, 본점","-1,000",\n2026-01-06,급여,3000000,\n합계,,1,\n'));
    same(a.items.map(i => [i.merchant, i.amount, i.category]), [["가게, 본점", -1000, "미분류"], ["가게, 본점", -1000, "미분류"], ["급여", 3000000, "급여"]]); same(a.skipped.length, 1);
    const b = await parseFile(bytes("이용일,가맹점명,이용금액,취소여부\n2026-01-05,스타벅스,5000,\n2026-01-06,이마트,9000,취소\n2026-01-07,이마트,-3000,\n")); same(b.items.map(i => i.amount), [-5000, 3000]); same(b.items[1].category, "식비"); same(b.skipped[0].reason, "취소된 결제");
    const c = await parseFile(bytes("날짜\t내용\t입금\t출금\n2026-01-05\t가\t100\t\n2026-01-05\t나\t\t70\n")); same(c.items.map(i => i.amount), [100, -70]);
    const d = await parseFile(bytes("날짜,구분,금액\n2026-01-05,출금,100\n2026-01-05,입금,50\n")); same(d.items.map(i => i.amount), [-100, 50]);
    if (!(await parseFile(bytes("날짜,내용,금액\n2026-01-05,가,100\n"))).warning) throw new Error("모두 +이면 알려야 합니다");
    same((await parseFile(new Uint8Array([0xB3, 0xAF, 0xC2, 0xA5, 0x2C, 0xB1, 0xDD, 0xBE, 0xD7, 0x0A, ...bytes("2026-01-05,-7\n")]))).items[0].amount, -7, "옛 한글 형식(CP949)");
    await fails(() => parseFile(bytes("<html>")), "웹페이지"); await fails(() => parseFile(bytes("%PDF-1.7")), "PDF"); await fails(() => parseFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), "비밀번호"); await fails(() => parseFile(bytes("가,나\n1,2\n")), "찾지 못했습니다"); await fails(() => parseFile(bytes("PK깨진 파일")), "엑셀");
  },
  "엑셀 파일을 읽고 두 번 가져와도 한 번만 넣는다": async () => {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', raw = await zip({
      "xl/sharedStrings.xml": `<sst ${ns}><si><t>거래일시</t></si><si><t>내용</t></si><si><t>거래금액</t></si><si><r><t>가</t></r><r><t>게</t></r><rPh><t>빼기</t></rPh></si></sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet ${ns}><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row><c r="A2"><v>46027.5</v></c><c r="B2" t="s"><v>3</v></c><c r="D2"><v>-1500</v></c></row></sheetData></worksheet>` });
    const { items } = await parseFile(raw), d = empty(); same([items[0].date, items[0].time, items[0].merchant, items[0].amount], ["2026-01-05", "12:00:00", "가게", -1500]);
    same([addImported(d, items), addImported(d, items), d.ledger.length, markDuplicates(d, items)[0].duplicate], [1, 0, 1, true]);
  },
  "거래 순서와 샘플": () => {
    const s = state(sample("2026-12-30"), "2026-12-30");
    if (s.ledger.length < 300 || s.ledger.some((t, i, a) => i && t.date > a[i - 1].date)) throw new Error("최근 거래가 위에 와야 합니다");
    same(s.ledger.some(t => t.date > "2026-12-30"), false); for (const d of ["2026-01-01", "2028-02-29"]) overview(sample(d));
  },
  "다른 창에서 고친 내용을 덮어쓰지 않는다": async () => {
    store.useDatabase("capture-planner-test"); const a = await store.create("두 창", "1234", "1234"), b = await store.unlock(a.id, "1234");
    a.data.assets.push({ id: 1 }); await store.save(a); await store.save(a); await fails(() => store.save(b), "다른 창"); same((await store.unlock(a.id, "1234")).data.assets, [{ id: 1 }]); await store.remove(a.id);
  },
};
const SHOT =[[["TIGER", "미국배당커버드콜"], 120, 1284000, -96000], [["대한항공"], 45, 1068750, 168750], [["KODEX", "코스닥150레버리지"], 1050, 9219000, 812000], [["삼성전자"], 33, 2458500, -310200], [["SK하이닉스"], 7, 1487500, 387100], [["RISE", "미국나스닥100"], 260, 4823000, 623000]];
for (const dark of [false, true]) TESTS[`그림 읽기 (${dark ? "어두운" : "밝은"} 화면)`] = async () => {
  const rows = await readCapture(await picture(SHOT, dark));
  same(rows.map(r => [r.qty, r.value, r.profit]), SHOT.map(([, ...n]) => n)); same(rows.map(r => r.name), SHOT.map(([n]) => n.join(" ")));
};

const out = [];
for (const [name, work] of Object.entries(TESTS)) { try { await work(); out.push("✓ " + name); } catch (e) { out.push(`✗ ${name}\n    ${e.message}`); } }
const bad = out.filter(x => x[0] === "✗").length;
document.getElementById("out").textContent = out.join("\n") + `\n\n${out.length}개 중 ${out.length - bad}개 통과`;
document.title = bad ? "실패" : "통과";
