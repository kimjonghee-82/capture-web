// 숫자 표기와 그래프. 자료를 받아 HTML 글자만 돌려준다.
export const $ = (s, el = document) => el.querySelector(s);
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const fmt = (n, d = 0) => (Math.abs(n) < .5 / 10 ** d ? 0 : n).toLocaleString("ko-KR", { maximumFractionDigits: d });
export const won = n => fmt(Math.round(n)) + "원";
export const signed = n => (n > 0 ? "+" : "") + won(n);
export const pct = n => n == null ? "–" : (n > 0 ? "+" : "") + fmt(n, 1) + "%";
export const tone = n => n > 0 ? "up" : n < 0 ? "down" : "";
export const money = (n, market) => market === "US" ? "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : won(n);
export const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const short = n => { const a = Math.abs(n); return a >= 1e8 ? fmt(n / 1e8, 1) + "억" : a >= 1e4 ? fmt(n / 1e4) + "만" : fmt(n); };

export const tile = (label, value, note = "", cls = "") => `<div class="tile"><span>${label}</span><b class="${cls}">${value}</b><span>${note}</span></div>`;
export const legend = items => `<div class="legend">${items.map(([n, c]) => `<span><i class="key" style="background:${c}"></i>${esc(n)}</span>`).join("")}</div>`;
export const options = (list, now) => list.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${v === now ? "selected" : ""}>${esc(l)}</option>`; }).join("");
export const tableView = (head, body) => `<details><summary>표로 보기</summary><div class="scroll"><table><tr>${head.map((h, i) => `<th class="${i ? "n" : ""}">${esc(h)}</th>`).join("")}</tr>
  ${body.map(r => `<tr>${r.map((c, i) => `<td class="${i ? "n" : "nw"}">${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div></details>`;

function niceTicks(lo, hi) {
  const raw = (hi - lo || 1) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw * .999), out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * .999; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
}
export const width = () => Math.max(280, Math.min(1118, document.documentElement.clientWidth - (document.documentElement.clientWidth > 760 ? 90 : 60)));
const frame = (W, ticks, y) => ticks.map(t => `<line x1="52" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--${t === 0 ? "axis" : "grid"})"/><text x="44" y="${y(t) + 4}" text-anchor="end">${short(t)}</text>`).join("");

// series: [{name, color, values}], color는 문자열 또는 (값)=>문자열
// pick: {selected: 1부터 센 번호(0=전체), act} 를 주면 막대를 눌러 고를 수 있다
export function bars(labels, series, half, pick) {
  const W = half ? Math.min(520, width()) : width(), H = 220, top = 10, bottom = 26;
  const all = series.flatMap(s => s.values), ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all, 1));
  const lo = ticks[0], hi = ticks.at(-1), y = v => top + (hi - v) / (hi - lo) * (H - top - bottom);
  const band = (W - 52) / labels.length, bw = Math.min(24, (band * .66 - 2 * (series.length - 1)) / series.length);
  const cols = labels.map((l, i) => {
    const x0 = 52 + band * i + (band - bw * series.length - 2 * (series.length - 1)) / 2, tip = [l, ...series.map(s => `${s.name} ${won(s.values[i])}`)].join("\n");
    const on = pick?.selected === i + 1, attrs = pick ? `role="button" aria-pressed="${on}" data-act="${pick.act}" data-m="${i + 1}"` : 'role="img"';
    return `<g class="hit ${pick ? "pick" : ""} ${on ? "on" : ""} ${pick?.selected && !on ? "dim" : ""}" tabindex="0" ${attrs} aria-label="${esc(tip)}" data-tip="${esc(tip)}">
      <rect class="zone" x="${52 + band * i}" y="${top}" width="${band}" height="${H - top}"/>
      ${series.map((s, k) => bar(x0 + k * (bw + 2), bw, y(0), y(s.values[i]), typeof s.color === "function" ? s.color(s.values[i]) : s.color)).join("")}
      <text x="${52 + band * (i + .5)}" y="${H - 6}" text-anchor="middle">${esc(band < 38 ? l.replace(/월$/, "") : l)}</text></g>`; // 좁으면 '월'을 빼서 겹치지 않게
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}">${frame(W, ticks, y)}${cols}</svg>` + tableView(["기간", ...series.map(s => s.name)], labels.map((l, i) => [l, ...series.map(s => won(s.values[i]))]));
}
function bar(x, w, base, end, color) {
  const h = Math.abs(end - base);
  if (h < .5) return "";
  const r = Math.min(4, h, w / 2), d = end < base ? 1 : -1; // 데이터 끝만 둥글게
  return `<path fill="${color}" d="M${x} ${base}V${end + d * r}Q${x} ${end} ${x + r} ${end}H${x + w - r}Q${x + w} ${end} ${x + w} ${end + d * r}V${base}Z"/>`;
}

export function line(points, name, target) {
  const W = width(), H = 230, top = 22, bottom = 26, vals = points.map(p => p.value);
  if (target) vals.push(target);
  const least = Math.min(...vals), most = Math.max(...vals), ticks = niceTicks(target ? Math.min(0, least) : least - Math.abs(least) * .03, most + Math.abs(most) * .01);
  const lo = ticks[0], hi = ticks.at(-1), y = v => top + (hi - v) / (hi - lo) * (H - top - bottom);
  const left = 64, right = W - 20, n = points.length, at = points.map((p, i) => p.at ?? i), x = i => n === 1 ? (left + right) / 2 : left + (right - left) * (at[i] - at[0]) / (at[n - 1] - at[0]);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i)} ${y(p.value)}`).join("");
  const shown = new Set(); // 오른쪽 끝부터 겹치지 않는 날짜만 표시
  for (let i = n - 1, edge = Infinity; i >= 0; i--) if (edge - x(i) >= (i === n - 2 ? 96 : 76)) { shown.add(i); edge = x(i); }
  const from = i => i ? (x(i - 1) + x(i)) / 2 : x(0) - 12, to = i => i < n - 1 ? (x(i) + x(i + 1)) / 2 : x(i) + 12;
  const hits = points.map((p, i) => {
    const tip = `${p.label}\n${name} ${won(p.value)}` + (target ? `\n목표 ${won(target)}` : "");
    return `<g class="hit" ${n <= 40 ? 'tabindex="0"' : ""} role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}">
      <rect x="${from(i)}" y="${top}" width="${to(i) - from(i)}" height="${H - top - bottom}" fill="transparent"/>
      <g class="cross"><line x1="${x(i)}" x2="${x(i)}" y1="${top}" y2="${H - bottom}" stroke="var(--axis)"/>
      <circle cx="${x(i)}" cy="${y(p.value)}" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/></g></g>
      ${shown.has(i) ? `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === n - 1 && n > 1 ? "end" : "middle"}">${esc(p.label)}</text>` : ""}`;
  }).join("");
  const last = points[n - 1];
  return `<svg viewBox="0 0 ${W} ${H}">${frame(W, ticks, y)}
    ${target ? `<line x1="52" x2="${W}" y1="${y(target)}" y2="${y(target)}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="6 4"/><text x="58" y="${y(target) - 6}">목표 ${short(target)}</text>` : ""}
    ${n > 1 ? `<path d="${path}L${x(n - 1)} ${H - bottom}L${x(0)} ${H - bottom}Z" fill="var(--s1)" opacity=".1"/>` : ""}
    <path d="${path}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(n - 1)}" cy="${y(last.value)}" r="4.5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>
    ${target ? "" : `<text class="end" x="${W - 12}" y="${y(last.value) - 12}" text-anchor="end">${short(last.value)}</text>`}${hits}</svg>`
    + tableView(["기간", name], points.map(p => [p.label, won(p.value)]));
}
