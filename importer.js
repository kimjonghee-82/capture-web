// 은행·카드 거래내역(xlsx/csv)을 읽어 가계부 행으로 바꾼다. 파일은 이 기기 안에서만 읽는다. (PC용의 importer.py와 같은 규칙)
import { categorize } from "./model.js";

const MAX_FILE = 20 * 1024 * 1024, MAX_UNZIPPED = 100 * 1024 * 1024;
// 앞에 있는 이름을 우선 사용한다. 비교할 때 공백과 괄호 안 내용은 무시한다.
const COLUMNS = {
  date: "거래일시 거래일자 거래일 이용일시 이용일자 이용일 승인일시 승인일자 결제일시 일시 일자 날짜",
  time: "거래시간 거래시각 이용시간 승인시간 시간",
  in: "입금액 입금금액 입금 맡기신금액",
  out: "출금액 출금금액 출금 찾으신금액",
  amount: "거래금액 이용금액 승인금액 결제금액 금액",
  merchant: "가맹점명 이용가맹점 가맹점 이용하신곳 적요 거래내용 내용 기재내용 거래처 받는분 보낸분",
  kind: "거래유형 거래구분 입출금구분 거래종류 구분",
  status: "취소여부 승인상태 거래상태 상태",
  memo: "메모 비고",
};
const CARD = ["이용금액", "승인금액", "가맹점명", "이용가맹점", "가맹점", "이용하신곳"];
const norm = s => s.replace(/\(.*?\)|\s/g, "");

// ---------- 파일 읽기 ----------
async function unzip(raw) {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), broken = () => new Error("엑셀 파일을 열 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요.");
  let end = raw.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const files = new Map(); let left = MAX_UNZIPPED;
  try {
    for (let i = 0, p = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw broken();
      const n = v.getUint16(p + 28, true);
      files.set(new TextDecoder().decode(raw.subarray(p + 46, p + 46 + n)), { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
  } catch { throw broken(); }
  const read = async name => {
    const f = files.get(name); if (!f) return null;
    let part;
    try { const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true); part = raw.subarray(s, s + f.size); } catch { throw broken(); }
    if (f.how === 0) return new TextDecoder().decode(part);
    let stream;
    try { stream = new DecompressionStream("deflate-raw"); } catch { throw new Error("이 브라우저는 엑셀 파일을 열 수 없습니다. 브라우저를 업데이트하거나 CSV로 저장해 올려 주세요."); }
    const reader = new Blob([part]).stream().pipeThrough(stream).getReader(), utf = new TextDecoder(); let text = "";
    for (;;) {
      let r; try { r = await reader.read(); } catch { throw broken(); }
      if (r.done) return text + utf.decode();
      if ((left -= r.value.length) < 0) { reader.cancel(); throw new Error("파일이 너무 큽니다. 기간을 나눠서 받아 주세요."); }
      text += utf.decode(r.value, { stream: true });
    }
  };
  return { names: [...files.keys()], read };
}
const xml = text => { const d = new DOMParser().parseFromString(text, "application/xml"); if (d.getElementsByTagName("parsererror").length) throw new Error("엑셀 파일을 읽을 수 없습니다."); return d; };
const joined = e => [...e.children].flatMap(c => c.localName === "t" ? [c] : c.localName === "r" ? [...c.children].filter(t => t.localName === "t") : []).map(t => t.textContent).join("");

async function* sheets(raw) {
  const z = await unzip(raw), strings = await z.read("xl/sharedStrings.xml"), shared = strings ? [...xml(strings).documentElement.children].map(joined) : [];
  const order = n => +/\d+/.exec(n)[0];
  for (const name of z.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => order(a) - order(b))) {
    yield [...xml(await z.read(name)).getElementsByTagNameNS("*", "row")].map(row => {
      const cells = [];
      for (const c of row.children) {
        const letters = /^[A-Z]{1,3}/.exec(c.getAttribute("r") || ""), i = letters ? [...letters[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
        const kid = n => [...c.children].find(k => k.localName === n), type = c.getAttribute("t");
        let v = type === "inlineStr" && kid("is") ? joined(kid("is")) : kid("v")?.textContent || "";
        if (type === "s" && v) v = shared[+v] ?? "";
        while (cells.length < i) cells.push("");
        cells[i] = v.trim();
      }
      return cells;
    });
  }
}
function csv(text) {
  const count = c => text.split(c).length, delim = count("\t") > count(",") ? "\t" : ",", rows = [[]];
  let cell = "", quoted = false;
  const push = () => { rows.at(-1).push(cell.trim()); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === delim) push();
    else if (c === "\n") { push(); rows.push([]); }
    else if (c !== "\r") cell += c;
  }
  push();
  return rows;
}
async function* tables(raw) {
  const head = [...raw.subarray(0, 4)].map(b => b.toString(16).padStart(2, "0")).join("");
  if (head === "d0cf11e0") throw new Error("비밀번호가 걸렸거나 옛 형식(.xls)인 파일입니다. Excel에서 연 뒤 비밀번호 없이 xlsx로 저장해 주세요.");
  if (head === "25504446") throw new Error("PDF는 읽을 수 없습니다. 거래내역을 엑셀 형식으로 받아 주세요.");
  if (head.startsWith("504b")) { yield* sheets(raw); return; }
  let text;
  for (const enc of ["utf-8", "euc-kr"]) try { text = new TextDecoder(enc, { fatal: true }).decode(raw); break; } catch { /* 다음 글자 형식으로 */ }
  if (text == null) throw new Error("파일의 글자를 읽을 수 없습니다. Excel에서 xlsx로 저장한 뒤 다시 시도해 주세요.");
  if (text.trimStart()[0] === "<") throw new Error("웹페이지 형식의 엑셀 파일입니다. Excel에서 열어 xlsx로 저장한 뒤 다시 시도해 주세요.");
  yield csv(text);
}

// ---------- 값 해석 ----------
const pad = n => String(n).padStart(2, "0"), clockOf = m => `${pad(+m[1])}:${m[2]}:${m[3] || "00"}`;
export function parseWhen(s, time = "") {
  let day, clock = "";
  if (/^\d{5}(\.\d+)?$/.test(s)) { // 엑셀 날짜 일련번호
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(+s * 86400) * 1000).toISOString();
    day = d.slice(0, 10); if (s.includes(".")) clock = d.slice(11, 19);
  } else {
    const m = /^(\d{4})\s*[-./년]?\s*(\d{1,2})\s*[-./월]?\s*(\d{1,2})/.exec(s) || /^(\d{2})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
    if (!m) return null;
    const y = +m[1] < 100 ? +m[1] + 2000 : +m[1], d = new Date(Date.UTC(y, m[2] - 1, +m[3]));
    if (d.getUTCMonth() !== m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    day = d.toISOString().slice(0, 10);
    const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s.slice(m[0].length)); if (t) clock = clockOf(t);
  }
  if (!clock && time) {
    const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time) || /^(\d{2})(\d{2})(\d{2})$/.exec(time);
    if (t) clock = clockOf(t); else if (/^0?\.\d+$/.test(time)) clock = new Date(Math.round(+time * 86400) * 1000).toISOString().slice(11, 19);
  }
  return [day, clock];
}
export function parseAmount(s) {
  s = s.replace(/[−△]/g, "-").replace(/[,\s원₩+]|KRW/g, "");
  if (/^\(.+\)$/.test(s)) s = "-" + s.slice(1, -1);
  return s && isFinite(s) ? Math.round(+s) : null;
}
function findHeader(table) {
  for (const [i, row] of table.slice(0, 60).entries()) {
    const names = Array.from(row, c => norm(c || "")), cols = {};
    for (const [key, list] of Object.entries(COLUMNS)) { const o = list.split(" ").find(o => names.includes(o)); if (o) cols[key] = names.indexOf(o); }
    if ("date" in cols && ("amount" in cols || "in" in cols || "out" in cols)) return { start: i, cols, names };
  }
}

/** sign: auto | bank(+수입 −지출) | card(금액은 모두 지출, −는 취소) */
export async function parseFile(raw, { rules, sign = "auto" } = {}) {
  if (raw.length > MAX_FILE) throw new Error("20MB 이하 파일만 가져올 수 있습니다.");
  let table, found;
  for await (table of tables(raw)) if (found = findHeader(table)) break;
  if (!found) throw new Error("거래일과 금액 열을 찾지 못했습니다. 첫 줄에 ‘거래일시’, ‘거래금액’ 같은 제목이 있는지 확인해 주세요.");
  const { start, cols, names } = found, split = "in" in cols || "out" in cols, items = [], skipped = [];
  for (const [n, row] of table.entries()) {
    if (n <= start || !row.some(Boolean)) continue;
    const cell = k => row[cols[k]] || "", when = parseWhen(cell("date"), cell("time"));
    const amount = split ? (parseAmount(cell("in")) || 0) - Math.abs(parseAmount(cell("out")) || 0) : parseAmount(cell("amount"));
    if (!when || !amount) { skipped.push({ line: n + 1, reason: "날짜나 금액이 없음", text: row.filter(Boolean).join(" / ").slice(0, 80) }); continue; }
    const merchant = cell("merchant") || cell("kind") || "내용 없음";
    if (amount > 0 && cell("status").includes("취소") && !cell("status").includes("미취소")) { skipped.push({ line: n + 1, reason: "취소된 결제", text: `${merchant} ${amount.toLocaleString("ko-KR")}원` }); continue; }
    items.push({ date: when[0], time: when[1], amount, merchant: merchant.slice(0, 200), memo: cell("memo").slice(0, 1000), kind: cell("kind") });
  }
  let warning = "", card = false;
  if (!split) {
    const minus = items.some(i => i.amount < 0);
    if (sign === "card" || (sign === "auto" && CARD.some(c => names.includes(c)))) { card = true; for (const i of items) i.amount = -i.amount; }
    else if (sign === "auto" && !minus && items.some(i => /입금|출금/.test(i.kind))) { for (const i of items) if (!i.kind.includes("입금")) i.amount = -i.amount; } // 부호 없이 글자로만 구분하는 형식
    else if (sign === "auto" && !minus && items.length) warning = "금액이 모두 + 라서 전부 수입으로 읽었습니다. 카드 내역이라면 금액 해석을 ‘카드’로 바꿔 주세요.";
  }
  const seen = new Map(); // 같은 날 같은 가게에서 같은 금액을 두 번 쓴 경우도 살리려고 파일 안 순번을 붙인다
  for (const i of items) {
    const base = [i.date, i.time, i.amount, i.merchant].join("|"), nth = (seen.get(base) || 0) + 1;
    seen.set(base, nth); i.key = base + "|" + nth;
    i.category = categorize(i.merchant, i.amount, rules, card); delete i.kind;
  }
  return { items, skipped, warning };
}
