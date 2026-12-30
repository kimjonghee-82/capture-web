// 프로필 저장소: 자료는 프로필 암호로 암호화해(PBKDF2-SHA256 → AES-256-GCM) 이 브라우저에만 둔다.
// 암호는 저장하지 않으므로 잊으면 되돌릴 수 없다. 프로필 이름만 암호화하지 않는다.
const ITER = 600_000, MIN = 8, KIND = "capture-planner-profile";
let NAME = "capture-planner";
export const useDatabase = name => { NAME = name; }; // 테스트용

const enc = b => { let s = ""; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
const dec = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const empty = () => ({ holdings: [], snaps: [], fixes: {} });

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
  return { ...empty(), ...JSON.parse(new TextDecoder().decode(plain)) };
}

export const list = async () => (await idb("readonly", s => s.getAll())).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ko"));

export async function create(name, password, again) {
  name = name.trim();
  if (!name) throw new Error("프로필 이름을 넣어 주세요.");
  if (password.length < MIN) throw new Error(`암호는 ${MIN}자 이상으로 정해 주세요.`);
  if (password !== again) throw new Error("두 암호가 서로 다릅니다.");
  if ((await list()).some(p => p.name === name)) throw new Error("같은 이름의 프로필이 있습니다.");
  const salt = crypto.getRandomValues(new Uint8Array(16)), key = await derive(password, salt, ITER), data = empty();
  const rec = { id: crypto.randomUUID(), name, salt: enc(salt), iter: ITER, ...await seal(key, data) };
  await idb("readwrite", s => s.add(rec));
  navigator.storage?.persist?.().catch(() => {}); // 브라우저가 멋대로 지우지 않도록 부탁한다
  return { id: rec.id, name, key, data };
}

export async function unlock(id, password) {
  const rec = await idb("readonly", s => s.get(id));
  if (!rec) throw new Error("프로필을 찾지 못했습니다.");
  const key = await derive(password, dec(rec.salt), rec.iter);
  return { id, name: rec.name, key, data: await unseal(key, rec) };
}

export async function save(me) {
  const rec = await idb("readonly", s => s.get(me.id));
  if (!rec) throw new Error("프로필이 지워져서 저장하지 못했습니다.");
  const next = { ...rec, ...await seal(me.key, me.data) };
  await idb("readwrite", s => s.put(next));
}

export const remove = id => idb("readwrite", s => s.delete(id));

/** 백업 파일은 저장된 그대로(암호화된 채로) 내보낸다. */
export async function backup(id) {
  const rec = await idb("readonly", s => s.get(id));
  return JSON.stringify({ kind: KIND, v: 1, ...rec });
}

export function readBackup(text) {
  let r;
  try { r = JSON.parse(text); } catch { r = null; }
  const ok = r?.kind === KIND && r.v === 1 && ["id", "name", "salt", "iv", "data"].every(k => typeof r[k] === "string" && r[k]) && Number.isInteger(r.iter) && r.iter >= 100_000 && r.iter <= 5_000_000;
  if (!ok) throw new Error("이 프로그램의 백업 파일이 아닙니다.");
  return { id: r.id, name: r.name.slice(0, 40), salt: r.salt, iter: r.iter, iv: r.iv, data: r.data };
}
export const exists = async id => !!await idb("readonly", s => s.get(id));
export const restore = rec => idb("readwrite", s => s.put(rec));
