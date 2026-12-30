// 프로필 저장소: 자료는 프로필 암호로 암호화해(PBKDF2-SHA256 → AES-256-GCM) 이 브라우저에만 둔다.
// 암호는 저장하지 않으므로 잊으면 되돌릴 수 없다. 프로필 이름만 암호화하지 않는다.
import { empty, migrate } from "./model.js";

const ITER = 600_000, MIN = 8, KIND = "capture-planner-profile";
let NAME = "capture-planner";
export const useDatabase = name => { NAME = name; }; // 테스트용

const enc = b => { let s = ""; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
const dec = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

function idb(mode, work) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open(NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("profiles", { keyPath: "id" });
    open.onerror = () => fail(new Error("이 브라우저에 저장할 수 없습니다. 시크릿 모드라면 일반 창에서 열어 주세요."));
    open.onsuccess = () => {
      const tx = open.result.transaction("profiles", mode), r = work(tx.objectStore("profiles"));
      tx.oncomplete = () => { open.result.close(); ok(r.result); };
      tx.onerror = tx.onabort = () => { open.result.close(); fail(new Error("저장하지 못했습니다. 기기의 저장 공간을 확인해 주세요.")); };
    };
  });
}

async function derive(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: enc(iv), data: enc(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(data)))) };
}
async function unseal(key, rec) {
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: dec(rec.iv) }, key, dec(rec.data)); } catch { throw new Error("암호가 맞지 않습니다."); }
  return migrate(JSON.parse(new TextDecoder().decode(plain)));
}

/** 새 소금으로 열쇠를 만들고 자료를 잠근다. */
async function lock(password, data) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), key = await derive(password, salt, ITER);
  return { key, box: { salt: enc(salt), iter: ITER, ...await seal(key, data) } };
}
function checkPin(pin, again) {
  if (!/^\d{4}$/.test(pin)) throw new Error("암호는 숫자 4자리로 정해 주세요.");
  if (pin !== again) throw new Error("두 암호가 서로 다릅니다.");
}
const CHANGED = "다른 창에서 이 프로필을 고쳤습니다. 잠그고 다시 열어 주세요.";

// pin: 숫자 4자리로 잠근 프로필. 첫 버전에서 만든 프로필에는 없고, 긴 암호로 연다
export const list = async () => (await idb("readonly", s => s.getAll())).map(({ id, name, pin }) => ({ id, name, pin: !!pin })).sort((a, b) => a.name.localeCompare(b.name, "ko"));

export async function create(name, pin, again) {
  name = name.trim();
  if (!name) throw new Error("프로필 이름을 넣어 주세요.");
  checkPin(pin, again);
  if ((await list()).some(p => p.name === name)) throw new Error("같은 이름의 프로필이 있습니다.");
  const data = empty(), { key, box } = await lock(pin, data), rec = { id: crypto.randomUUID(), name, pin: true, ...box };
  await idb("readwrite", s => s.add(rec));
  navigator.storage?.persist?.().catch(() => {}); // 브라우저가 멋대로 지우지 않도록 부탁한다
  return { id: rec.id, name, key, data, iv: rec.iv, pin: true };
}

const TRIES = 5, WAIT = 60_000; // 손으로 하나씩 눌러 보는 것을 늦춘다
export async function unlock(id, password) {
  const rec = await idb("readonly", s => s.get(id));
  if (!rec) throw new Error("프로필을 찾지 못했습니다.");
  const left = (rec.until || 0) - Date.now();
  if (left > 0 && left <= WAIT) throw new Error(`여러 번 틀렸습니다. ${Math.ceil(left / 1000)}초 뒤에 다시 해 주세요.`);
  const key = await derive(password, dec(rec.salt), rec.iter);
  let data;
  try { data = await unseal(key, rec); } catch (e) {
    const fails = (rec.fails || 0) + 1;
    await idb("readwrite", s => s.put({ ...rec, fails, until: fails >= TRIES ? Date.now() + WAIT : 0 }));
    throw e;
  }
  if (rec.fails) await idb("readwrite", s => s.put({ ...rec, fails: 0, until: 0 }));
  return { id, name: rec.name, key, data, iv: rec.iv, pin: !!rec.pin };
}

export async function changePin(me, pin, again) {
  checkPin(pin, again);
  const { key, box } = await lock(pin, me.data), rec = await idb("readonly", s => s.get(me.id));
  if (rec?.iv !== me.iv) throw new Error(CHANGED);
  await idb("readwrite", s => s.put({ ...rec, ...box, pin: true }));
  Object.assign(me, { key, iv: box.iv, pin: true });
}

export async function save(me) {
  const rec = await idb("readonly", s => s.get(me.id));
  if (!rec) throw new Error("프로필이 지워져서 저장하지 못했습니다.");
  if (rec.iv !== me.iv) throw new Error(CHANGED); // 나중에 저장한 창이 앞선 내용을 덮어쓰지 않게 한다
  const next = { ...rec, ...await seal(me.key, me.data) };
  await idb("readwrite", s => s.put(next));
  me.iv = next.iv;
}

export const remove = id => idb("readwrite", s => s.delete(id));

/** 백업 파일은 기기 밖으로 나가므로 4자리 대신 긴 암호로 따로 잠근다. */
export async function backup(me, password, again) {
  if (password.length < MIN) throw new Error(`백업 암호는 ${MIN}자 이상으로 정해 주세요.`);
  if (password !== again) throw new Error("두 암호가 서로 다릅니다.");
  const rec = await idb("readonly", s => s.get(me.id));
  if (rec?.iv !== me.iv) throw new Error(CHANGED);
  return JSON.stringify({ kind: KIND, v: 1, id: me.id, name: me.name, ...(await lock(password, me.data)).box });
}

export function readBackup(text) {
  let r;
  try { r = JSON.parse(text); } catch { r = null; }
  const ok = r?.kind === KIND && r.v === 1 && ["id", "name", "salt", "iv", "data"].every(k => typeof r[k] === "string" && r[k]) && Number.isInteger(r.iter) && r.iter >= 100_000 && r.iter <= 5_000_000;
  if (!ok) throw new Error("이 프로그램의 백업 파일이 아닙니다.");
  return { id: r.id, name: r.name.slice(0, 40), salt: r.salt, iter: r.iter, iv: r.iv, data: r.data };
}
export const exists = async id => !!await idb("readonly", s => s.get(id));
/** 백업 파일을 그 암호로 열어 이 기기에서 쓸 4자리로 다시 잠근다. */
export async function restore(rec, password, pin, again) {
  checkPin(pin, again);
  const data = await unseal(await derive(password, dec(rec.salt), rec.iter), rec), { box } = await lock(pin, data);
  await idb("readwrite", s => s.put({ id: rec.id, name: rec.name, pin: true, ...box }));
}
