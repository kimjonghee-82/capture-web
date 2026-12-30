import { applyHoldings, check, mergeRows, nameKey, totals } from "./parse.js";
import { prepare, readCapture } from "./ocr.js";
import * as store from "./store.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = (n, d = 6) => n.toLocaleString("ko-KR", { maximumFractionDigits: d });
const won = n => num(Math.round(n), 0) + "원";
const signed = n => (n > 0 ? "+" : "") + won(n);
const rate = r => r == null ? "" : ` (${r > 0 ? "+" : ""}${r.toFixed(2)}%)`;
const tone = n => n > 0 ? "up" : n < 0 ? "down" : "";
const BROKERS = ["토스증권", "키움증권", "LS증권", "기타"];
const main = $("#main"), dialog = $("#dialog");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

let me = null;      // 열린 프로필 {id, name, key, data}
let review = null;  // 확인 중인 캡처 {broker, rows, all, editing}
let busy = false;

let toastTimer;
function toast(text) {
  $("#toast").textContent = text; $("#toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("#toast").hidden = true; }, 4500);
}

// ---------- 프로필 ----------
async function gate() {
  me = review = null;
  $("#who").innerHTML = "";
  if (!window.crypto?.subtle) { main.innerHTML = '<p class="empty">https 주소로 열어야 쓸 수 있습니다.</p>'; return; }
  const list = await store.list();
  main.innerHTML = `<section class="narrow">
    <div><h1>${list.length ? "프로필을 고르세요" : "내 자산을 캡처로 기록하세요"}</h1>
    <p class="muted">증권 앱의 보유 종목 화면을 캡처해 올리면 종목과 금액을 읽어 정리합니다. 캡처와 자료는 이 기기 밖으로 나가지 않습니다.</p></div>
    ${list.map(p => `<button class="profile" data-act="unlock" data-id="${esc(p.id)}" data-name="${esc(p.name)}">${esc(p.name)}</button>`).join("")}
    <button class="${list.length ? "" : "primary"}" data-act="create">새 프로필 만들기</button>
    <label class="button file" style="text-align:center">백업 파일 불러오기<input type="file" id="restore" accept=".json,application/json"></label></section>`;
}

function ask({ title, note = "", fields, ok = "확인", work }) {
  dialog.innerHTML = `<form><h2>${esc(title)}</h2>${note ? `<p class="muted">${note}</p>` : ""}
    ${fields.map(f => `<label class="stackl">${esc(f.label)}<input name="${f.name}" type="${f.type || "text"}" ${f.max ? `maxlength="${f.max}"` : ""} autocomplete="${f.auto || "off"}" required></label>`).join("")}
    <p class="error" role="alert"></p><div class="bar"><button type="button" data-x>취소</button><button class="primary">${esc(ok)}</button></div></form>`;
  const form = $("form", dialog), go = $("button.primary", dialog);
  $("[data-x]", dialog).onclick = () => dialog.close();
  form.onsubmit = async e => {
    e.preventDefault(); go.disabled = true; $(".error", form).textContent = "";
    try { await work(Object.fromEntries(new FormData(form))); dialog.close(); }
    catch (err) { $(".error", form).textContent = err.message; go.disabled = false; }
  };
  dialog.showModal();
}

const askCreate = () => ask({
  title: "새 프로필", ok: "만들기", note: "암호로 자료를 잠급니다. <b>암호를 잊으면 누구도 되돌릴 수 없습니다.</b> 프로필 이름은 이 기기를 쓰는 사람에게 보입니다.",
  fields: [{ name: "name", label: "이름", max: 40 }, { name: "password", label: "암호 (8자 이상)", type: "password", auto: "new-password" }, { name: "again", label: "암호 확인", type: "password", auto: "new-password" }],
  work: async v => { me = await store.create(v.name, v.password, v.again); home(); },
});
const askUnlock = d => ask({
  title: d.name, ok: "열기", fields: [{ name: "password", label: "암호", type: "password", auto: "current-password" }],
  work: async v => { me = await store.unlock(d.id, v.password); home(); },
});
const askDelete = () => ask({
  title: "프로필 삭제", ok: "영구 삭제", note: `이 기기에서 <b>${esc(me.name)}</b>의 자료를 모두 지웁니다. 백업 파일이 없으면 되돌릴 수 없습니다. 계속하려면 프로필 이름을 입력하세요.`,
  fields: [{ name: "name", label: "프로필 이름" }],
  work: async v => { if (v.name.trim() !== me.name) throw new Error("이름이 다릅니다."); await store.remove(me.id); await gate(); toast("프로필을 지웠습니다."); },
});

async function restore(file) {
  const rec = store.readBackup(await file.text());
  if (await store.exists(rec.id) && !confirm(`이 기기에 있는 ‘${rec.name}’ 프로필을 백업 파일의 내용으로 바꿀까요? 지금 내용은 사라집니다.`)) return;
  await store.restore(rec);
  await gate(); toast(`‘${rec.name}’ 프로필을 불러왔습니다. 백업할 때 쓰던 암호로 여세요.`);
}
async function backup() {
  const url = URL.createObjectURL(new Blob([await store.backup(me.id)], { type: "application/json" })), a = document.createElement("a");
  a.href = url; a.download = `캡처자산장-${me.name.replace(/[\\/:*?"<>|]/g, "_")}-${today()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast("암호화된 백업 파일을 저장했습니다.");
}

// ---------- 보유 종목 ----------
const picker = (label, cls = "primary") => `<label class="button file ${cls}">${label}<input type="file" class="captures" accept="image/*" multiple></label>`;

function home() {
  review = null;
  $("#who").innerHTML = `<span class="muted">${esc(me.name)}</span><button data-act="lock">잠그기</button>`;
  const { holdings, snaps } = me.data, t = totals(holdings);
  if (!holdings.length) main.innerHTML = `<section class="card empty"><h2>보유 종목 화면을 캡처해 올려 주세요</h2>
      <p>토스증권의 <b>내 투자</b> 화면에 맞춰져 있습니다. 여러 장을 한 번에 골라도 되고, 겹친 종목은 한 번만 들어갑니다.</p>${picker("캡처 올리기")}
      <p class="muted" style="margin-top:12px">PC에서는 끌어다 놓거나 Ctrl+V로 붙여 넣을 수 있습니다.</p></section>${manage()}`;
  else {
    const top = holdings[0].value || 1, brokers = [...new Set(holdings.map(h => h.broker))];
    main.innerHTML = `<section class="card"><div class="bar"><span class="muted">주식 평가금액</span>${picker("캡처 올리기")}</div><p class="hero">${won(t.value)}</p>
        <p><span class="${tone(t.profit)}">${signed(t.profit)}${rate(t.rate)}</span> <span class="muted">매수금액 ${won(t.cost)}</span></p></section>
      ${snaps.length > 1 ? `<section class="card"><h2>평가금액 추이</h2>${line(snaps)}<details><summary>표로 보기</summary><table><tr><th>날짜</th><th class="n">평가금액</th><th class="n">평가손익</th></tr>${snaps.map(s => `<tr><td>${s.date}</td><td class="n">${won(s.value)}</td><td class="n">${signed(s.value - s.cost)}</td></tr>`).join("")}</table></details></section>` : ""}
      <section class="card"><div class="bar"><h2>보유 종목 ${holdings.length}개</h2><div class="group">${brokers.map(b => `<button class="link" data-act="edit" data-broker="${esc(b)}">${esc(b)} 고치기</button>`).join("")}</div></div>
      ${holdings.map(h => { const c = h.value - h.profit; return `<div class="hold"><b>${esc(h.name)}</b><b class="n">${won(h.value)}</b>
        <small>${num(h.qty)}주 · 평균 ${won(c / h.qty)} · ${esc(h.broker)} · ${h.updated.slice(5).replace("-", ".")} 기준</small><span class="n ${tone(h.profit)}">${signed(h.profit)}${rate(c > 0 ? h.profit / c * 100 : null)}</span>
        <div class="track" title="전체의 ${(h.value / t.value * 100).toFixed(1)}%"><i style="width:${h.value / top * 100}%"></i></div></div>`; }).join("")}</section>${manage()}`;
  }
}
const manage = () => `<section class="card"><h2>자료 관리</h2><p class="muted">자료는 이 브라우저에만 있습니다. 브라우저 데이터를 지우거나 기기를 바꾸면 사라지니 가끔 백업해 두세요. 다른 기기에서는 백업 파일을 불러오면 됩니다.</p>
  <div class="group" style="margin-top:10px"><button data-act="backup">암호화 백업 저장</button><button class="link" data-act="delete">프로필 삭제</button></div></section>`;

function line(snaps) {
  const w = Math.max(280, main.clientWidth - 66), H = 190, at = snaps.map(s => Date.parse(s.date)), v = snaps.map(s => s.value);
  let lo = Math.min(...v), hi = Math.max(...v); const gap = (hi - lo || hi || 1) * .15; lo = Math.max(0, lo - gap); hi += gap;
  const man = n => num(n / 1e4, 0) + "만", x = i => 62 + (w - 92) * (at[i] - at[0]) / (at.at(-1) - at[0]), y = n => 12 + (hi - n) / (hi - lo) * (H - 42);
  return `<svg viewBox="0 0 ${w} ${H}" role="img" aria-label="평가금액 추이">${[lo, (lo + hi) / 2, hi].map(t => `<line x1="62" x2="${w}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/><text x="54" y="${y(t) + 4}" text-anchor="end">${man(t)}</text>`).join("")}
    <path d="${v.map((n, i) => `${i ? "L" : "M"}${x(i)} ${y(n)}`).join("")}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>
    ${v.map((n, i) => `<g class="hit" tabindex="0" data-tip="${esc(`${snaps[i].date}\n${won(n)}`)}"><circle cx="${x(i)}" cy="${y(n)}" r="14" fill="transparent"/><circle class="${i === v.length - 1 ? "" : "cross"}" cx="${x(i)}" cy="${y(n)}" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/></g>`).join("")}
    <text x="62" y="${H - 6}">${snaps[0].date.slice(2).replaceAll("-", ".")}</text><text x="${w}" y="${H - 6}" text-anchor="end">${snaps.at(-1).date.slice(2).replaceAll("-", ".")}</text></svg>`;
}

// ---------- 캡처 읽기와 확인 ----------
async function capture(files) {
  files = [...files].filter(f => f.type.startsWith("image/"));
  if (!me || busy || !files.length) { if (me && !busy) toast("그림 파일을 골라 주세요."); return; }
  if (files.length > 20) { toast("한 번에 20장까지 올릴 수 있습니다."); return; }
  busy = true;
  const owner = me.id, before = review;
  const step = (text, n) => { main.innerHTML = `<section class="card narrow"><h2 role="status">${text}</h2><progress max="${files.length}" ${n == null ? "" : `value="${n}"`}></progress><p class="muted">캡처는 이 기기 안에서만 읽습니다.</p></section>`; };
  try {
    step("글자 인식을 준비하고 있습니다. 처음에는 9MB쯤 내려받습니다."); await prepare();
    let rows = [];
    for (const [i, f] of files.entries()) { step(`캡처를 읽고 있습니다 (${i + 1}/${files.length})`, i); rows.push(...await readCapture(f)); }
    if (me?.id !== owner) return;
    rows = mergeRows(rows).map(r => { const fixed = me.data.fixes[nameKey(r.name)]; return { ...r, raw: r.name, name: fixed || r.name, on: r.state !== "cut" }; });
    if (!rows.length) throw new Error("보유 종목을 찾지 못했습니다. 종목명, 수량, 평가금액이 함께 보이는 화면인지 확인해 주세요.");
    if (before && !before.editing) rows = mergeRows([...before.rows, ...rows]); // 확인 중에 더 올리면 이어 붙인다
    review = { broker: before?.broker || BROKERS[0], rows, all: before?.all || false };
    showReview();
  } catch (e) { if (me?.id === owner) { if (before) { review = before; showReview(); } else home(); toast(e.message); } }
  finally { busy = false; }
}

function edit(broker) {
  review = { broker, editing: true, all: true, rows: me.data.holdings.filter(h => h.broker === broker).map(h => ({ ...h, raw: h.name, on: true, state: "saved" })) };
  showReview();
}

const STATE = { ok: "✓ 수량과 금액이 서로 맞습니다. 종목명만 확인하세요", check: "⚠ 확인 필요: 숫자를 캡처와 비교해 주세요", cut: "⚠ 잘린 종목: 이어서 찍은 캡처를 더 올리거나 직접 채워 주세요", hand: "직접 고친 값입니다", saved: "" };
function showReview() {
  const { rows, broker, editing, all } = review, warn = rows.filter(r => r.state === "check" || r.state === "cut").length;
  main.innerHTML = `<section class="card"><div class="bar"><h1>${editing ? `${esc(broker)} 고치기` : "읽은 내용 확인"}</h1><button data-act="cancel">취소</button></div>
      ${editing ? '<p class="muted">체크를 끄면 그 종목은 지워집니다.</p>' : `<p>${rows.length}개 종목을 읽었습니다.${warn ? ` <b>${warn}개는 확인이 필요합니다.</b>` : ""}</p>
      <div class="group" style="margin-top:12px"><label class="check">증권사 <select id="broker">${BROKERS.map(b => `<option ${b === broker ? "selected" : ""}>${b}</option>`).join("")}</select></label>${picker("이어서 찍은 캡처 더하기", "")}</div>`}</section>
    ${rows.map((r, i) => `<section class="card row ${r.on ? "" : "off"}" data-i="${i}"><div class="bar" style="margin:0"><label class="check"><input type="checkbox" data-f="on" ${r.on ? "checked" : ""}> ${editing ? "남기기" : "저장하기"}</label><span class="state ${r.state === "check" || r.state === "cut" ? "bad" : ""}">${STATE[r.state]}</span></div>
      ${r.shot ? `<img src="${r.shot}" alt="원본 캡처 ${i + 1}">` : ""}
      <label class="stackl">종목명<input data-f="name" value="${esc(r.name)}"></label>
      <details ${r.state === "ok" ? "" : "open"}><summary>${r.state === "ok" ? `${num(r.qty)}주 · ${won(r.value)} · ${signed(r.profit)} 고치기` : "수량과 금액"}</summary><div class="fields">${[["qty", "수량"], ["value", "평가금액 (원)"], ["profit", "평가손익 (원)"]].map(([k, l]) => `<label>${l}<input data-f="${k}" inputmode="${k === "profit" ? "text" : "decimal"}" value="${r[k] == null ? "" : num(r[k])}"></label>`).join("")}</div></details></section>`).join("")}
    <section class="sticky">${editing ? "" : `<label class="check" style="margin-bottom:10px"><input type="checkbox" id="all" ${all ? "checked" : ""}> <span>이 증권사의 종목을 모두 찍었습니다<br><span class="muted">캡처에 없는 기존 종목은 지웁니다</span></span></label>`}
      <p class="error" role="alert"></p><div class="bar"><span id="sum"></span><button class="primary" data-act="save">저장</button></div></section>`;
  sum(); scrollTo(0, 0);
}
function sum() {
  const on = review.rows.filter(r => r.on);
  $("#sum").innerHTML = `<b>${on.length}개 · ${won(on.reduce((t, r) => t + (r.value || 0), 0))}</b>`;
}
const toNumber = s => { const t = s.replace(/[,\s원주]/g, "").replace("−", "-"); return t && !isNaN(t) ? +t : null; };

async function save() {
  const on = review.rows.filter(r => r.on), fail = t => { $(".sticky .error").textContent = t; };
  const bad = on.find(r => !r.name.trim() || !(r.qty > 0) || !(r.value >= 0) || r.value == null || r.profit == null || r.value - r.profit < 0);
  if (bad) return fail(`‘${bad.name || "이름 없는 종목"}’의 빈칸이나 숫자를 확인해 주세요.`);
  if (!on.length && !review.editing) return fail("저장할 종목을 하나 이상 골라 주세요.");
  const names = on.map(r => nameKey(r.name)), twice = on.find((r, i) => names.indexOf(nameKey(r.name)) !== i);
  if (twice) return fail(`‘${twice.name}’이 두 번 들어 있습니다. 하나는 체크를 꺼 주세요.`);
  const day = today(), old = me.data, fixes = { ...old.fixes };
  for (const r of on) if (r.raw && r.raw !== r.name.trim()) fixes[nameKey(r.raw)] = r.name.trim(); // 고친 이름은 다음부터 자동으로 적용한다
  const holdings = applyHoldings(old.holdings, review.broker, on, day, review.all);
  if (review.editing) for (const h of holdings) { const was = old.holdings.find(o => o.broker === h.broker && nameKey(o.name) === nameKey(h.name)); if (was && was.value === h.value && was.qty === h.qty && was.profit === h.profit) h.updated = was.updated; }
  const t = totals(holdings);
  me.data = { holdings, fixes, snaps: [...old.snaps.filter(s => s.date !== day), { date: day, value: t.value, cost: t.cost }].sort((a, b) => a.date < b.date ? -1 : 1) };
  try { await store.save(me); } catch (e) { me.data = old; return fail(e.message); }
  home(); scrollTo(0, 0); toast("저장했습니다.");
}

// ---------- 이벤트 ----------
const ACT = {
  create: askCreate, unlock: askUnlock, delete: askDelete, backup, lock: gate, save, edit: d => edit(d.broker),
  cancel: () => { if (review.editing || confirm("읽은 내용을 버릴까요?")) home(); },
};
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-act]");
  if (!b || busy) return;
  try { await ACT[b.dataset.act](b.dataset); } catch (err) { toast(err.message); }
});
document.addEventListener("change", async e => {
  const t = e.target;
  try {
    if (t.matches(".captures")) await capture(t.files);
    if (t.id === "restore" && t.files[0]) { const f = t.files[0]; t.value = ""; await restore(f); }
  } catch (err) { toast(err.message); }
  if (t.id === "broker") review.broker = t.value;
  if (t.id === "all") review.all = t.checked;
});
document.addEventListener("input", e => {
  const t = e.target, card = t.closest("[data-i]");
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
  sum();
});
document.addEventListener("paste", e => { if (me && !dialog.open && e.clipboardData.files.length) { e.preventDefault(); capture(e.clipboardData.files); } });
const hasFile = e => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragover", e => { if (hasFile(e)) { e.preventDefault(); $("#drop").hidden = !me; } });
addEventListener("dragleave", e => { if (!e.relatedTarget) $("#drop").hidden = true; });
addEventListener("drop", e => { if (hasFile(e)) { e.preventDefault(); $("#drop").hidden = true; capture(e.dataTransfer.files); } });

const tip = $("#tip");
function showTip(el) {
  tip.textContent = el.dataset.tip; tip.hidden = false;
  const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2)) + "px"; tip.style.top = Math.max(8, r.top - t.height - 6) + "px";
}
document.addEventListener("pointerover", e => { const el = e.target.closest?.("[data-tip]"); el ? showTip(el) : tip.hidden = true; });
document.addEventListener("focusin", e => { const el = e.target.closest?.("[data-tip]"); if (el) showTip(el); });

// 10분 동안 쓰지 않으면 잠근다(확인 중인 캡처가 있으면 기다린다)
let last = Date.now();
for (const n of ["pointerdown", "keydown"]) document.addEventListener(n, () => { last = Date.now(); });
const idle = () => { if (me && !review && !busy && Date.now() - last > 600_000) { dialog.close(); gate(); } };
setInterval(idle, 30_000); document.addEventListener("visibilitychange", idle);
addEventListener("beforeunload", e => { if (review || busy) e.preventDefault(); });

if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
gate().catch(e => { main.innerHTML = `<p class="empty">${esc(e.message)}</p>`; });
