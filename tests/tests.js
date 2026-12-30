// 브라우저에서 tests/ 를 열면 실행된다. 종목과 금액은 모두 지어낸 값이다.
import { amounts, applyHoldings, buildRows, check, choose, mergeRows, nameLine, percents, quantities, totals } from "../parse.js";
import { readCapture } from "../ocr.js";
import * as store from "../store.js";

const same = (a, b, m = "") => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m} ${x} ≠ ${y}`); };
const fails = async (work, text) => { try { await work(); } catch (e) { if (e.message.includes(text)) return; throw e; } throw new Error(`‘${text}’ 오류가 나야 합니다`); };
const L = (text, y) => ({ text, bbox: { x0: 0, x1: 100, y0: y - 15, y1: y + 15 } });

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
    await fails(() => store.create("가", "short", "short"), "8자"); await fails(() => store.create("가", "long enough", "long enougH"), "다릅니다");
    const me = await store.create("가", "long enough", "long enough");
    await fails(() => store.create("가", "long enough", "long enough"), "같은 이름");
    me.data.holdings.push({ name: "비밀종목" }); await store.save(me);
    const file = await store.backup(me.id); if (file.includes("비밀종목")) throw new Error("백업에 원문이 있습니다");
    await fails(() => store.unlock(me.id, "wrong password"), "맞지 않습니다");
    await store.remove(me.id); same(await store.list(), []);
    await fails(async () => store.readBackup("{}"), "백업 파일이 아닙니다");
    await store.restore(store.readBackup(file)); same((await store.unlock(me.id, "long enough")).data.holdings, [{ name: "비밀종목" }]);
    await store.remove(me.id);
  },
};
const SHOT = [[["TIGER", "미국배당커버드콜"], 120, 1284000, -96000], [["대한항공"], 45, 1068750, 168750], [["KODEX", "코스닥150레버리지"], 1050, 9219000, 812000], [["삼성전자"], 33, 2458500, -310200], [["SK하이닉스"], 7, 1487500, 387100], [["RISE", "미국나스닥100"], 260, 4823000, 623000]];
for (const dark of [false, true]) TESTS[`그림 읽기 (${dark ? "어두운" : "밝은"} 화면)`] = async () => {
  const rows = await readCapture(await picture(SHOT, dark));
  same(rows.map(r => [r.qty, r.value, r.profit]), SHOT.map(([, ...n]) => n)); same(rows.map(r => r.name), SHOT.map(([n]) => n.join(" ")));
};

const out = [];
for (const [name, work] of Object.entries(TESTS)) { try { await work(); out.push("✓ " + name); } catch (e) { out.push(`✗ ${name}\n    ${e.message}`); } }
const bad = out.filter(x => x[0] === "✗").length;
document.getElementById("out").textContent = out.join("\n") + `\n\n${out.length}개 중 ${out.length - bad}개 통과`;
document.title = bad ? "실패" : "통과";
