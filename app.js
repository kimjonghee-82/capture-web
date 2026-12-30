import { $, esc, fmt, options, signed, sum, won } from "./charts.js";
import { parseFile } from "./importer.js";
import { addImported, BROKERS, deleteRow, KINDS, markDuplicates, number, priceKey, recordNet, sample, saveRow, setSetting, state } from "./model.js";
import { applyHoldings, check, mergeRows, nameKey } from "./parse.js";
import { prepare, readCapture } from "./ocr.js";
import * as store from "./store.js";
import { catOptions, ledgerView, moreRows, openStock, picker, plannerView, refreshRows, resetUi, S, setState, shiftMonth, ui } from "./views.js";

const main = $("#main"), dialog = $("#dialog"), tip = $("#tip");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

let me = null;      // 열린 프로필 {id, name, key, data}. 샘플이면 {name, data, sample: true}이고 저장하지 않는다
let review = null;  // 확인 중인 캡처 {broker, rows, all, editing}
let busy = false;

let toastTimer;
function toast(text, label, action) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(text)}</span>${label ? `<button>${esc(label)}</button>` : ""}`; t.hidden = false;
  if (label) $("button", t).onclick = () => { t.hidden = true; action(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, label ? 9000 : 4500);
}

// ---------- 저장과 화면 ----------
let queue = Promise.resolve();
/** 자료를 고치고 저장한다. 저장하지 못하면 고치기 전으로 되돌린다. */
function change(work) {
  const owner = me, run = queue.then(async () => {
    if (me !== owner) throw new Error("프로필이 잠겨서 저장하지 못했습니다.");
    const before = structuredClone(owner.data);
    try { const r = work(owner.data); recordNet(owner.data, today()); if (!owner.sample) await store.save(owner); return r; }
    catch (e) { owner.data = before; throw e; }
  });
  queue = run.catch(() => {});
  return run;
}
const apply = async (work, message) => { try { await change(work); render(); if (message) toast(message); } catch (e) { toast(e.message); } };

function chrome() { // 위쪽 막대: 캡처를 확인하는 동안에는 화면을 옮기지 못하게 한다
  const open = me && !review && !busy;
  $("#nav").hidden = !open; $("#brand").hidden = !!open;
  document.querySelectorAll("[data-go]").forEach(b => b.dataset.go === ui.view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  $("#who").innerHTML = me ? `<span class="muted who">${esc(me.name)}</span>${open ? `<button data-act="lock">${me.sample ? "나가기" : "잠그기"}</button>` : ""}` : "";
  $("#notice").innerHTML = me?.sample ? '<span>샘플 화면입니다. 모든 금액과 주가는 지어낸 값이고, 고쳐도 저장되지 않습니다.</span>' : "";
}
function render() {
  if (!me) return;
  setState(state(me.data, today())); chrome();
  main.innerHTML = ui.view === "ledger" ? ledgerView() : plannerView(me);
  if (me.sample) main.querySelectorAll(".captures").forEach(x => x.closest("label").remove());
  else if (!$(".captures", main)) main.insertAdjacentHTML("beforeend", '<input type="file" class="captures" hidden>'); // 안드로이드 앱은 이 칸이 있을 때 공유받은 캡처를 넘긴다
}
async function enter(profile) {
  me = profile; resetUi(); review = null;
  if (!me.sample) try { await change(() => {}); } catch (e) { toast(e.message); } // 오늘 자 순자산을 남긴다
  render(); scrollTo(0, 0);
}
function home() { review = null; Object.assign(ui, { view: "planner", sub: "overview", stock: null, pickMonth: 0 }); render(); scrollTo(0, 0); }

// ---------- 프로필 ----------
async function gate() {
  me = review = null; setState(null); chrome();
  if (!window.crypto?.subtle) { main.innerHTML = '<p class="empty">https 주소로 열어야 쓸 수 있습니다.</p>'; return; }
  const list = await store.list();
  main.innerHTML = `<section class="narrow">
    <div><h1>${list.length ? "프로필을 고르세요" : "가계부와 자산을 한눈에"}</h1>
    <p class="muted">증권 앱의 보유 종목 화면을 캡처해 올리면 종목과 금액을 읽어 정리합니다. 배당, 매매일지, 가계부도 함께 볼 수 있습니다. 캡처와 자료는 이 기기 밖으로 나가지 않습니다.</p></div>
    ${list.map(p => `<button class="profile" data-act="unlock" data-id="${esc(p.id)}" data-name="${esc(p.name)}" data-pin="${p.pin ? 1 : ""}">${esc(p.name)}</button>`).join("")}
    <button class="${list.length ? "" : "primary"}" data-act="create">새 프로필 만들기</button>
    <label class="button file center">백업 파일 불러오기<input type="file" id="restore" accept=".json,application/json"></label>
    <button class="link" data-act="sample">샘플로 둘러보기</button></section>`;
}
const PASSWORD = { type: "password", full: 1 }, PIN = { ...PASSWORD, pin: 1 };
const newPin = label => [{ name: "password", label, auto: "new-password", ...PIN }, { name: "again", label: "4자리 암호 확인", auto: "new-password", ...PIN }];
const ACCOUNT = {
  create: () => openForm({
    title: "새 프로필", ok: "만들기", intro: '<p class="muted">암호로 자료를 잠급니다. <b>암호를 잊으면 누구도 되돌릴 수 없습니다.</b> 프로필 이름은 이 기기를 쓰는 사람에게 보입니다.</p>',
    fields: [{ name: "name", label: "이름", max: 40, full: 1 }, ...newPin("암호 (숫자 4자리)")],
    submit: async v => enter(await store.create(v.name, v.password, v.again)),
  }),
  unlock: d => openForm({ title: d.name, ok: "열기", fields: [{ name: "password", label: d.pin ? "암호 (숫자 4자리)" : "암호", auto: "current-password", ...(d.pin ? PIN : PASSWORD) }], submit: async v => enter(await store.unlock(d.id, v.password)),
    onChange: d.pin ? (v, form) => { if (v.password.length === 4) form.requestSubmit(); } : null }), // 네 자리를 누르면 바로 연다
  sample: () => enter({ name: "샘플", sample: true, data: sample(today()) }),
  delete: () => {
    if (me.sample) return mineOnly();
    openForm({
      title: "프로필 삭제", ok: "영구 삭제", intro: `<p class="muted">이 기기에서 <b>${esc(me.name)}</b>의 자료를 모두 지웁니다. 백업 파일이 없으면 되돌릴 수 없습니다. 계속하려면 프로필 이름을 입력하세요.</p>`,
      fields: [{ name: "name", label: "프로필 이름", full: 1 }], submit: async v => { if (v.name.trim() !== me.name) throw new Error("이름이 다릅니다."); await store.remove(me.id); await gate(); }, after: () => toast("프로필을 지웠습니다."),
    });
  },
  backup: () => me.sample ? mineOnly() : openForm({
    title: "암호화 백업 저장", ok: "백업 저장", intro: '<p class="muted">백업 파일은 기기 밖에 두는 파일이라 4자리보다 긴 암호로 따로 잠급니다. 불러올 때 필요하니 잊지 마세요.</p>',
    fields: [{ name: "password", label: "백업 암호 (8자 이상)", auto: "new-password", ...PASSWORD }, { name: "again", label: "백업 암호 확인", auto: "new-password", ...PASSWORD }],
    submit: async v => {
      await queue;
      const url = URL.createObjectURL(new Blob([await store.backup(me, v.password, v.again)], { type: "application/json" })), a = document.createElement("a");
      a.href = url; a.download = `캡처자산장-${me.name.replace(/[\\/:*?"<>|]/g, "_")}-${today()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, after: () => toast("암호화된 백업 파일을 저장했습니다."),
  }),
  pin: () => me.sample ? mineOnly() : openForm({
    title: "4자리 암호 바꾸기", intro: '<p class="muted">다음부터 이 프로필을 여는 암호입니다. 잊으면 되돌릴 수 없습니다.</p>', fields: newPin("새 암호 (숫자 4자리)"),
    submit: async v => { await queue; await store.changePin(me, v.password, v.again); render(); }, after: () => toast("암호를 바꿨습니다."),
  }),
};
const mineOnly = () => toast("샘플에서는 쓸 수 없습니다. ‘나가기’를 누르고 프로필을 만들어 주세요.");
async function restore(file) {
  const rec = store.readBackup(await file.text());
  if (await store.exists(rec.id) && !confirm(`이 기기에 있는 ‘${rec.name}’ 프로필을 백업 파일의 내용으로 바꿀까요? 지금 내용은 사라집니다.`)) return;
  openForm({
    title: `‘${rec.name}’ 불러오기`, ok: "불러오기", fields: [{ name: "file", label: "백업 파일의 암호", ...PASSWORD }, ...newPin("이 기기에서 쓸 암호 (숫자 4자리)")],
    submit: async v => { await store.restore(rec, v.file, v.password, v.again); await gate(); }, after: () => toast(`‘${rec.name}’ 프로필을 불러왔습니다.`),
  });
}

// ---------- 입력 창 ----------
function openForm({ title, fields, submit, remove, onChange, intro = "", ok = "저장", after }) {
  dialog.className = "";
  dialog.innerHTML = `<form><h2>${esc(title)}</h2>${intro}<div class="fields">${fields.map(f => `<label class="${f.full ? "full" : ""}" data-field="${f.name}"><span>${esc(f.label)}</span>
    ${f.options ? `<select name="${f.name}">${f.html || options(f.options, f.value)}</select>` : f.area ? `<textarea name="${f.name}" rows="3">${esc(f.value)}</textarea>`
      : `<input name="${f.name}" type="${f.type || "text"}" autocomplete="${f.auto || "off"}" ${f.num ? 'inputmode="decimal"' : f.pin ? 'inputmode="numeric" maxlength="4" pattern="[0-9]{4}" title="숫자 4자리"' : ""} ${f.max ? `maxlength="${f.max}"` : ""} ${f.list ? `list="${f.name}-list"` : ""} value="${esc(f.value)}" ${f.optional ? "" : "required"}>`}
    ${f.list ? `<datalist id="${f.name}-list">${f.list.map(v => `<option value="${esc(v)}">`).join("")}</datalist>` : ""}</label>`).join("")}</div>
    <p class="error" role="alert"></p><div class="bar">${remove ? '<button type="button" class="link" data-x="remove">삭제</button>' : "<span></span>"}
    <div class="group"><button type="button" data-x="close">취소</button><button class="primary">${esc(ok)}</button></div></div></form>`;
  const form = $("form", dialog), go = $("button.primary", form), data = () => Object.fromEntries(new FormData(form));
  const run = async work => {
    go.disabled = true; $(".error", form).textContent = "";
    try { await work(); if (form.isConnected) dialog.close(); after?.(); } catch (e) { $(".error", dialog).textContent = e.message; go.disabled = false; if (fields.length === 1 && fields[0].pin) { form.elements[0].value = ""; form.elements[0].focus(); } }
  };
  form.onsubmit = e => { e.preventDefault(); if (!go.disabled) run(() => submit(data())); };
  form.onclick = e => {
    const x = e.target.dataset.x;
    if (x === "close") dialog.close();
    if (x === "remove") {
      if (e.target.dataset.sure) run(remove);
      else { e.target.dataset.sure = 1; e.target.textContent = "정말 삭제할까요? 한 번 더 누르세요"; }
    }
  };
  if (onChange) { form.oninput = () => onChange(data(), form); onChange(data(), form); }
  dialog.showModal();
}
const saver = (table, id, map = x => x) => async v => { await change(d => saveRow(d, table, { ...map(v), id })); render(); };
const remover = (table, id) => id && (async () => { await change(d => deleteRow(d, table, id)); render(); });
const setter = keys => async v => { await change(d => { for (const k of keys) setSetting(d, k, v[k]); }); render(); };

const ledgerForm = (t = {}) => openForm({
  title: t.id ? "거래 수정" : "거래 추가", remove: remover("ledger", t.id),
  submit: async v => {
    await saver("ledger", t.id, d => ({ ...d, amount: (d.dir === "in" ? 1 : -1) * Math.abs(number(d.amount, "금액")) }))(v);
    if (v.date <= S.today) { ui.month = v.date.slice(0, 7); render(); }
  },
  fields: [{ name: "dir", label: "구분", options: [["out", "나간 돈"], ["in", "들어온 돈"]], value: t.amount > 0 ? "in" : "out" }, { name: "date", label: "날짜", type: "date", value: t.date || S.today },
    { name: "merchant", label: "내용", value: t.merchant }, { name: "amount", label: "금액 (원)", num: 1, value: t.amount ? Math.abs(t.amount) : "" },
    { name: "category", label: "분류", options: [], html: catOptions(t.category || "식비") }, { name: "memo", label: "메모", value: t.memo, optional: 1 }],
});
const names = () => [...new Set([...S.portfolio.holdings, ...S.portfolio.trades, ...S.portfolio.dividends].map(x => x.name))];
const securityFields = t => [{ name: "date", label: "날짜", type: "date", value: t.date || S.today }, { name: "broker", label: "증권사", options: BROKERS, value: t.broker }, { name: "market", label: "시장", options: [["KR", "국내"], ["US", "미국"]], value: t.market },
  { name: "name", label: "종목명 (캡처와 같은 이름)", value: t.name, list: names() }, { name: "symbol", label: "종목코드 (없어도 됩니다)", value: t.symbol, optional: 1 }];
const fxField = t => ({ name: "fx", label: "당시 환율 (원/달러)", num: 1, optional: 1, value: t.id && t.market === "US" ? t.fx : S.portfolio.fx });
const currency = labels => (d, form) => {
  $("[data-field=fx]", form).hidden = d.market !== "US";
  for (const [k, l] of Object.entries(labels)) $(`[data-field=${k}] span`, form).textContent = `${l} (${d.market === "US" ? "달러" : "원"})`;
};
const tradeForm = (t = {}) => openForm({
  title: t.id ? "매매 기록 수정" : "매매 기록", remove: remover("trades", t.id), submit: saver("trades", t.id), onChange: currency({ price: "단가", fee: "수수료", tax: "세금" }), intro: '<p class="muted">이미 한 매매를 적어 두는 곳입니다. 주문은 하지 않습니다.</p>',
  fields: [{ name: "side", label: "구분", options: [["BUY", "매수"], ["SELL", "매도"]], value: t.side }, ...securityFields(t), { name: "qty", label: "수량", num: 1, value: t.qty }, { name: "price", label: "단가", num: 1, value: t.price },
    { name: "fee", label: "수수료", num: 1, value: t.fee ?? 0, optional: 1 }, { name: "tax", label: "세금", num: 1, value: t.tax ?? 0, optional: 1 }, fxField(t), { name: "memo", label: "매매 이유와 복기", area: 1, full: 1, value: t.memo }],
});
const dividendForm = (t = {}) => openForm({
  title: t.id ? "배당 기록 수정" : "배당 기록", remove: remover("dividends", t.id), submit: saver("dividends", t.id), onChange: currency({ amount: "세전 배당금", tax: "세금" }),
  fields: [...securityFields(t), { name: "amount", label: "세전 배당금", num: 1, value: t.amount }, { name: "tax", label: "세금", num: 1, value: t.tax ?? 0, optional: 1 }, fxField(t)],
});
const assetForm = (t = {}) => openForm({
  title: t.id ? "자산 수정" : "자산 추가", remove: remover("assets", t.id), submit: saver("assets", t.id),
  fields: [{ name: "name", label: "이름", value: t.name }, { name: "kind", label: "종류", options: KINDS, value: t.kind }, { name: "amount", label: "금액 (원)", num: 1, value: t.amount, full: 1 }],
});
const here = d => { // 종목 상세에서 누르면 그 종목을 미리 채운다
  if (!d.here) return {};
  const p = S.portfolio, x = [...p.holdings, ...p.trades, ...p.dividends].find(x => x.market === ui.stock.market && x.key === ui.stock.key);
  return x ? { broker: x.broker, market: x.market, name: x.name, symbol: x.symbol } : {};
};

// ---------- 거래내역 파일 ----------
function importDialog(file) {
  if (me.sample) return mineOnly();
  dialog.className = "wide";
  dialog.innerHTML = `<h2>거래내역 가져오기</h2><p>토스뱅크·은행·카드사에서 받은 엑셀(xlsx) 또는 CSV 파일을 고르세요. 파일은 이 기기 안에서만 읽습니다.</p>
    <div class="group gapt"><label class="button file">파일 고르기<input type="file" id="file" accept=".xlsx,.csv,.txt,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><span id="filename" class="muted"></span>
    <label class="muted">금액 해석 <select id="sign">${options([["auto", "자동"], ["bank", "통장: +수입, −지출"], ["card", "카드: 모두 지출"]])}</select></label></div>
    <p class="error" role="alert"></p><div id="preview"></div><div class="bar"><span></span><div class="group"><button data-x="close">취소</button><button class="primary" id="commit" disabled>가져오기</button></div></div>`;
  const fail = t => { $(".error", dialog).textContent = t; }, commit = $("#commit");
  let turn = 0, items = [];
  const preview = async () => {
    if (!file) return;
    const mine = ++turn;
    commit.disabled = true; $("#preview").innerHTML = ""; $("#filename").textContent = file.name; fail("");
    try {
      const r = await parseFile(new Uint8Array(await file.arrayBuffer()), { rules: me.data.rules, sign: $("#sign").value });
      if (mine !== turn) return;
      items = r.items;
      const list = markDuplicates(me.data, items), fresh = list.filter(i => !i.duplicate).length;
      $("#preview").innerHTML = `<p class="gapt"><b>새 거래 ${fresh}건</b>${list.length - fresh ? `, 이미 있는 거래 ${list.length - fresh}건은 건너뜁니다` : ""}</p>${r.warning ? `<p>⚠ ${esc(r.warning)}</p>` : ""}
        <div class="preview"><table><tr><th>날짜</th><th>내용</th><th>분류</th><th class="n">금액</th></tr>${list.slice(0, 200).map(i => `<tr class="${i.duplicate ? "off" : ""}"><td class="nw">${i.date.slice(2).replaceAll("-", ".")}</td><td>${esc(i.merchant)}</td><td class="nw">${i.duplicate ? "이미 있음" : esc(i.category)}</td><td class="n">${signed(i.amount)}</td></tr>`).join("")}</table></div>
        ${list.length > 200 ? `<p class="muted">처음 200건만 보여 줍니다. 전체 ${list.length}건을 가져옵니다.</p>` : ""}
        ${r.skipped.length ? `<details><summary>읽지 않은 줄 ${r.skipped.length}개</summary>${r.skipped.slice(0, 50).map(s => `<p class="muted">${s.line}번째 줄 · ${esc(s.reason)} · ${esc(s.text)}</p>`).join("")}</details>` : ""}`;
      commit.disabled = !fresh;
    } catch (e) { if (mine === turn) fail(e.message); }
  };
  $("#file").onchange = e => { file = e.target.files[0]; preview(); };
  $("#sign").onchange = preview;
  $("[data-x=close]", dialog).onclick = () => dialog.close();
  commit.onclick = async () => {
    commit.disabled = true;
    try {
      const n = await change(d => addImported(d, items)), last = items.map(i => i.date).sort().at(-1).slice(0, 7), now = today().slice(0, 7);
      dialog.close(); Object.assign(ui, { view: "ledger", q: "", cat: "", month: last > now ? now : last });
      render(); scrollTo(0, 0); toast(`${n}건을 가져왔습니다.`);
    } catch (e) { fail(e.message); commit.disabled = false; }
  };
  if (!dialog.open) dialog.showModal();
  preview();
}

// ---------- 캡처 읽기와 확인 ----------
async function capture(files) {
  if (!me || busy) return;
  if (me.sample) return mineOnly();
  files = [...files].filter(f => f.type.startsWith("image/"));
  if (!files.length) { toast("그림 파일을 골라 주세요."); return; }
  if (files.length > 20) { toast("한 번에 20장까지 올릴 수 있습니다."); return; }
  busy = true; chrome();
  const owner = me.id, before = review; let failed = "";
  const step = (text, n) => { main.innerHTML = `<section class="card narrow"><h2 role="status">${text}</h2><progress max="${files.length}" ${n == null ? "" : `value="${n}"`}></progress><p class="muted">캡처는 이 기기 안에서만 읽습니다.</p></section>`; };
  try {
    step("글자 인식을 준비하고 있습니다. 처음에는 9MB쯤 내려받습니다."); await prepare();
    let rows = [];
    for (const [i, f] of files.entries()) { step(`캡처를 읽고 있습니다 (${i + 1}/${files.length})`, i); rows.push(...await readCapture(f)); }
    rows = mergeRows(rows).map(r => { const fixed = me.data.fixes[nameKey(r.name)]; return { ...r, raw: r.name, name: fixed || r.name, on: r.state !== "cut" }; });
    if (!rows.length) throw new Error("보유 종목을 찾지 못했습니다. 종목명, 수량, 평가금액이 함께 보이는 화면인지 확인해 주세요.");
    if (before && !before.editing) rows = mergeRows([...before.rows, ...rows]); // 확인 중에 더 올리면 이어 붙인다
    review = { broker: before?.broker || BROKERS[0], rows, all: before && !before.editing ? before.all : false };
  } catch (e) { failed = e.message; }
  busy = false;
  if (me?.id !== owner) return;
  review ? showReview() : render();
  if (failed) toast(failed);
}

function edit(broker) {
  review = { broker, editing: true, all: true, rows: me.data.holdings.filter(h => h.broker === broker).map(h => ({ ...h, raw: h.name, on: true, state: "saved" })) };
  showReview();
}

const STATE = { ok: "✓ 수량과 금액이 서로 맞습니다. 종목명만 확인하세요", check: "⚠ 확인 필요: 숫자를 캡처와 비교해 주세요", cut: "⚠ 잘린 종목: 이어서 찍은 캡처를 더 올리거나 직접 채워 주세요", hand: "직접 고친 값입니다", saved: "" };
function showReview() {
  chrome(); $("#toast").hidden = true; // 아래쪽 저장 단추를 가리지 않게 한다
  const { rows, broker, editing, all } = review, warn = rows.filter(r => r.state === "check" || r.state === "cut").length;
  main.innerHTML = `<section class="card"><div class="bar"><h1>${editing ? `${esc(broker)} 고치기` : "읽은 내용 확인"}</h1><button data-act="cancel">취소</button></div>
      ${editing ? '<p class="muted">체크를 끄면 그 종목은 지워집니다.</p>' : `<p>${rows.length}개 종목을 읽었습니다.${warn ? ` <b>${warn}개는 확인이 필요합니다.</b>` : ""}</p>
      <div class="group gapt"><label class="check">증권사 <select id="review-broker">${options(BROKERS, broker)}</select></label>${picker("이어서 찍은 캡처 더하기", "")}</div>`}</section>
    ${rows.map((r, i) => `<section class="card row ${r.on ? "" : "off"}" data-i="${i}"><div class="bar"><label class="check"><input type="checkbox" data-f="on" ${r.on ? "checked" : ""}> ${editing ? "남기기" : "저장하기"}</label><span class="state ${r.state === "check" || r.state === "cut" ? "bad" : ""}">${STATE[r.state]}</span></div>
      ${r.shot ? `<img src="${r.shot}" alt="원본 캡처 ${i + 1}">` : ""}
      <label class="stackl">종목명<input data-f="name" value="${esc(r.name)}"></label>
      <details ${r.state === "ok" ? "" : "open"}><summary>${r.state === "ok" ? `${fmt(r.qty, 6)}주 · ${won(r.value)} · ${signed(r.profit)} 고치기` : "수량과 금액"}</summary><div class="trio">${[["qty", "수량"], ["value", "평가금액 (원)"], ["profit", "평가손익 (원)"]].map(([k, l]) => `<label class="stackl">${l}<input data-f="${k}" inputmode="${k === "profit" ? "text" : "decimal"}" value="${r[k] == null ? "" : fmt(r[k], 6)}"></label>`).join("")}</div></details></section>`).join("")}
    <section class="sticky">${editing ? "" : `<label class="check"><input type="checkbox" id="all" ${all ? "checked" : ""}> <span>이 증권사의 종목을 모두 찍었습니다<br><span class="muted">캡처에 없는 기존 종목은 지웁니다</span></span></label>`}
      <p class="error" role="alert"></p><div class="bar"><b id="sum"></b><button class="primary" data-act="save">저장</button></div></section>`;
  total(); scrollTo(0, 0);
}
const total = () => { const on = review.rows.filter(r => r.on); $("#sum").textContent = `${on.length}개 · ${won(sum(on, r => r.value || 0))}`; };
const toNumber = s => { const t = s.replace(/[,\s원주]/g, "").replace("−", "-"); return t && !isNaN(t) ? +t : null; };

async function save() {
  const { rows, broker, all, editing } = review, on = rows.filter(r => r.on), fail = t => { $(".sticky .error").textContent = t; };
  const bad = on.find(r => !r.name.trim() || !(r.qty > 0) || !(r.value >= 0) || r.value == null || r.profit == null || r.value - r.profit < 0);
  if (bad) return fail(`‘${bad.name || "이름 없는 종목"}’의 빈칸이나 숫자를 확인해 주세요.`);
  if (!on.length && !editing) return fail("저장할 종목을 하나 이상 골라 주세요.");
  const keys = on.map(r => nameKey(r.name)), twice = on.find((r, i) => keys.indexOf(nameKey(r.name)) !== i);
  if (twice) return fail(`‘${twice.name}’이 두 번 들어 있습니다. 하나는 체크를 꺼 주세요.`);
  const day = today();
  try {
    await change(d => {
      for (const r of on) if (r.raw && r.raw !== r.name.trim()) d.fixes[nameKey(r.raw)] = r.name.trim(); // 고친 이름은 다음부터 자동으로 적용한다
      const old = d.holdings;
      d.holdings = applyHoldings(old, broker, on, day, all);
      if (all && !editing) d.covered[broker] = day; // 이날까지의 국내 보유 종목은 캡처가 전부다
      if (editing) for (const h of d.holdings) { const was = old.find(o => o.broker === h.broker && nameKey(o.name) === nameKey(h.name)); if (was && was.value === h.value && was.qty === h.qty && was.profit === h.profit) h.updated = was.updated; }
    });
  } catch (e) { return fail(e.message); }
  home(); toast("저장했습니다.");
}

// ---------- 이벤트 ----------
const find = (list, id) => list.find(x => x.id === +id), focus = s => $(s)?.focus({ preventScroll: true });
let backTo = 0;
const ACT = {
  ...ACCOUNT, lock: gate, save, edit: d => edit(d.broker), import: () => importDialog(),
  cancel: () => { // 안드로이드 앱의 뒤로 가기도 이 단추를 누른다
    if (review) { if (review.editing || confirm("읽은 내용을 버릴까요?")) { review = null; render(); scrollTo(0, 0); } return; }
    const { market, key } = ui.stock;
    ui.stock = null; ui.pickMonth = 0; render(); scrollTo(0, backTo);
    [...document.querySelectorAll("button[data-act=stock]")].find(b => b.dataset.market === market && b.dataset.key === key)?.focus({ preventScroll: true });
  },
  month: d => { ui.month = shiftMonth(ui.month, +d.n); render(); focus(`[data-act=month][data-n="${d.n}"]`); },
  sub: d => { Object.assign(ui, { sub: d.k, pickMonth: 0, stock: null }); render(); focus(`[data-act=sub][data-k=${d.k}]`); },
  "pick-month": d => { ui.pickMonth = ui.pickMonth === +d.m ? 0 : +d.m; tip.hidden = true; render(); focus(`[data-act="pick-month"][data-m="${d.m}"]`); },
  stock: d => { backTo = scrollY; openStock(d.market, d.key); render(); scrollTo(0, 0); focus("[data-act=cancel]"); },
  "stock-more": () => { moreRows(); render(); focus("[data-act=stock-more]"); },
  unsorted: () => { ui.cat = "미분류"; ui.q = ""; render(); },
  "add-ledger": () => ledgerForm(), "add-trade": d => tradeForm(here(d)), "add-dividend": d => dividendForm(here(d)), "add-asset": () => assetForm(),
  "edit-ledger": d => ledgerForm(find(S.ledger, d.id)), "edit-trade": d => tradeForm(find(S.portfolio.trades, d.id)), "edit-dividend": d => dividendForm(find(S.portfolio.dividends, d.id)), "edit-asset": d => assetForm(find(S.portfolio.assets, d.id)),
  budget: d => openForm({ title: `${d.cat} 월 예산`, fields: [{ name: "amount", label: "금액 (원), 0이면 예산 없음", num: 1, full: 1, value: S.budgets[d.cat] || "" }],
    submit: async v => { const n = Math.round(number(v.amount, "예산", { low: 0 })); await change(x => { if (n) x.budgets[d.cat] = n; else delete x.budgets[d.cat]; }); render(); } }),
  price: d => { const h = S.portfolio.holdings[d.i]; openForm({ title: `${h.name} 현재가`, fields: [{ name: "price", label: h.market === "US" ? "달러" : "원", num: 1, full: 1, value: h.price }],
    submit: async v => { const price = number(v.price, "현재가", { above: 0 }); await change(x => { x.prices[priceKey(h.market, h.name)] = { price, date: today() }; }); render(); } }); },
  fx: () => openForm({ title: "평가 환율", fields: [{ name: "usdkrw", label: "1달러 (원), 0이면 최근 거래 환율", num: 1, full: 1, value: S.portfolio.fx }], submit: setter(["usdkrw"]) }),
  goal: () => openForm({ title: "목표", submit: setter(["goal_amount", "goal_monthly", "goal_rate"]), fields: [{ name: "goal_amount", label: "목표 순자산 (원)", num: 1, full: 1, value: S.settings.goal_amount || "" },
    { name: "goal_monthly", label: "매달 모을 금액 (원)", num: 1, value: S.settings.goal_monthly || 0 }, { name: "goal_rate", label: "가정할 연 수익률 (%)", num: 1, value: S.settings.goal_rate || 0 }] }),
};
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-act],[data-go]");
  if (!b || busy) return;
  if (b.dataset.go) { ui.view = b.dataset.go; render(); scrollTo(0, 0); return; }
  try { await ACT[b.dataset.act](b.dataset); } catch (err) { toast(err.message); }
});
document.addEventListener("keydown", e => { // SVG 막대는 키보드로도 고를 수 있게 한다
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".pick")) { e.preventDefault(); ACT[e.target.dataset.act](e.target.dataset); }
});
document.addEventListener("change", async e => {
  const t = e.target;
  try {
    if (t.matches(".captures")) await capture(t.files);
    if (t.id === "restore" && t.files[0]) { const f = t.files[0]; t.value = ""; await restore(f); }
  } catch (err) { toast(err.message); }
  if (t.id === "review-broker") review.broker = t.value;
  if (t.id === "all") review.all = t.checked;
  if (t.id === "cat") { ui.cat = t.value; refreshRows(); }
  if (t.id === "year" || t.id === "broker") { ui[t.id] = t.value; ui.pickMonth = 0; render(); }
  if (t.id === "stock-year") { ui.stockYear = t.value; ui.pickMonth = 0; render(); }
  if (t.dataset.rowCat) {
    const { id, merchant } = find(S.ledger, t.dataset.rowCat), category = t.value;
    await apply(d => { find(d.ledger, id).category = category; });
    toast(`${category}(으)로 바꿨습니다.`, `‘${merchant}’ 모두 바꾸고 기억하기`, () => apply(d => { d.rules[merchant] = category; for (const x of d.ledger) if (x.merchant === merchant) x.category = category; }, "앞으로 가져오는 내역에도 적용됩니다."));
  }
});
document.addEventListener("input", e => {
  const t = e.target, card = t.closest("#main [data-i]");
  if (t.id === "q") { ui.q = t.value; refreshRows(); return; }
  if (!card || !review) return;
  const r = review.rows[card.dataset.i], f = t.dataset.f;
  if (f === "on") { r.on = t.checked; card.classList.toggle("off", !r.on); }
  else if (f === "name") r.name = t.value;
  else {
    r[f] = toNumber(t.value);
    if (!review.editing) { // 고친 숫자도 캡처의 손익률과 다시 맞춰 본다
      const c = check(r); r.state = r.pct == null ? "hand" : c.pct && c.price ? "ok" : "check";
      const s = $(".state", card); s.textContent = STATE[r.state]; s.classList.toggle("bad", r.state === "check");
    }
  }
  total();
});

/** 끌어다 놓거나 붙여 넣은 파일: 그림이면 캡처, 아니면 거래내역 */
function take(files) {
  if (!me || busy || dialog.open || !files.length) return;
  const table = [...files].find(f => !f.type.startsWith("image/"));
  table && !review && files.length === 1 ? importDialog(table) : capture(files);
}
document.addEventListener("paste", e => { if (me && !dialog.open && e.clipboardData.files.length) { e.preventDefault(); take(e.clipboardData.files); } });
const hasFile = e => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragover", e => { if (hasFile(e)) { e.preventDefault(); $("#drop").hidden = !me; } });
addEventListener("dragleave", e => { if (!e.relatedTarget) $("#drop").hidden = true; });
addEventListener("drop", e => { if (hasFile(e)) { e.preventDefault(); $("#drop").hidden = true; take(e.dataTransfer.files); } });

function showTip(el, x, y) {
  tip.textContent = el.dataset.tip; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 14)) + "px"; tip.style.top = (y - r.height - 12 < 8 ? y + 18 : y - r.height - 12) + "px";
}
const tipAt = e => { const el = e.target.closest?.("[data-tip]"); el ? showTip(el, e.clientX, e.clientY) : tip.hidden = true; };
document.addEventListener("pointermove", tipAt); document.addEventListener("pointerdown", tipAt);
document.addEventListener("focusin", e => { const el = e.target.closest("[data-tip]"); if (el?.matches(":focus-visible")) { const r = el.getBoundingClientRect(); showTip(el, r.left + r.width / 2, r.top + 20); } });
document.addEventListener("focusout", () => { tip.hidden = true; });
addEventListener("scroll", () => { tip.hidden = true; }, { passive: true });
let resizeTimer, lastWidth = innerWidth;
addEventListener("resize", () => { if (innerWidth === lastWidth) return; lastWidth = innerWidth; clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (me && !review && !busy) render(); }, 150); });

// 10분 동안 쓰지 않으면 잠근다(확인 중인 캡처가 있으면 기다린다)
let last = Date.now();
for (const n of ["pointerdown", "keydown"]) document.addEventListener(n, () => { last = Date.now(); });
const idle = () => { if (me && !me.sample && !review && !busy && Date.now() - last > 600_000) { dialog.close(); gate(); } };
setInterval(idle, 30_000); document.addEventListener("visibilitychange", idle);
addEventListener("beforeunload", e => { if (review || busy) e.preventDefault(); });

if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
gate().catch(e => { main.innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
