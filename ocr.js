// 캡처를 이 브라우저 안에서 읽는다(Tesseract, Apache-2.0). 그림은 어디로도 보내지 않는다.
// 인식 프로그램은 버전을 고정해 jsDelivr에서 받고, SHA-256이 다르면 브라우저가 실행하지 않는다.
import { buildRows } from "./parse.js";

const CDN = "https://cdn.jsdelivr.net/npm/";
const CODE = {
  main: ["tesseract.js@6.0.1/dist/tesseract.min.js", "EP/3hIQGd1nEMCigKnLXbQuQ6xcwK7I7WKnsVBC8kos="],
  worker: ["tesseract.js@6.0.1/dist/worker.min.js", "OGRVmQQyOcDrbbCKZQSpLc3CkiAFNfPpM5zXfERDuEI="],
  core: ["tesseract.js-core@6.0.0/tesseract-core-simd-lstm.wasm.js", "nXxD+yBtyfSEdSKLRr81+Ij6nmJZ2i5n1adcdwSfLcc="],
};
const LANG = {
  kor: "sha256-eMISdqsUybtzTYO+EFXZ/lRppOfpd8Ua04W+VzfmESY=",
  eng: "sha256-RbTLNGckrBd08cNvQvGCuIe82yjr5j5v/5CsQfP8/5E=",
};
const W = 1000; // 모든 캡처를 이 너비로 맞춰서 읽는다
const LEFT = [.15, .60], RIGHT = [.60, .965]; // 토스증권 '내 투자' 화면의 두 칸

const blob = text => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
async function code([path, hash]) {
  let r;
  try { r = await fetch(CDN + path, { integrity: "sha256-" + hash }); } catch { /* 아래에서 알린다 */ }
  if (!r?.ok) throw new Error("글자 인식 프로그램을 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.");
  return blob(await r.arrayBuffer());
}

let ready;
export function prepare() {
  ready ??= start().catch(e => { ready = null; throw e; });
  return ready;
}
async function start() {
  const [main, worker, core] = await Promise.all([code(CODE.main), code(CODE.worker), code(CODE.core)]);
  await new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = main; s.onload = ok; s.onerror = () => fail(new Error("글자 인식 프로그램을 실행하지 못했습니다."));
    document.head.append(s);
  });
  // 언어 자료도 해시를 확인하도록 작업자 안의 fetch를 감싼다
  const wrap = blob(`const f=self.fetch.bind(self),H=${JSON.stringify(LANG)};
    self.fetch=(u,o)=>{const m=/\\/(kor|eng)\\.traineddata\\.gz$/.exec(u);return m?f("${CDN}@tesseract.js-data/"+m[1]+"@1.0.0/4.0.0_best_int/"+m[1]+".traineddata.gz",{...o,integrity:H[m[1]]}):f(u,o)};
    importScripts("${worker}");`);
  const make = lang => new Promise((ok, fail) => {
    // 실패하면 라이브러리가 응답하지 않는 경우가 있어 시간 제한을 둔다
    const stop = () => fail(new Error("한글 인식 자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."));
    setTimeout(stop, 90_000);
    window.Tesseract.createWorker(lang, 1, { workerPath: wrap, workerBlobURL: false, corePath: core + "#.js", langPath: "https://lang.invalid", cacheMethod: "none", errorHandler: stop })
      .then(async w => { await w.setParameters({ tessedit_pageseg_mode: "6" }); ok(w); }, stop);
  });
  const [kor, both] = await Promise.all([make("kor"), make(["kor", "eng"])]);
  return { kor, both };
}

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.round(w); c.height = Math.round(h);
  return c;
}
const ctx = c => c.getContext("2d", { willReadFrequently: true });

/** 연한 회색 글자까지 진하게 만든다. 어두운 화면은 뒤집는다. */
function ink(src, [a, b], scale, inverted) {
  const x = src.width * a, w = src.width * (b - a), c = canvas(w * scale, src.height * scale), g = ctx(c);
  g.imageSmoothingQuality = "high";
  g.drawImage(src, x, 0, w, src.height, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = inverted ? 255 - Math.max(p[i], p[i + 1], p[i + 2]) : Math.min(p[i], p[i + 1], p[i + 2]);
    p[i] = p[i + 1] = p[i + 2] = v >= 235 ? 255 : Math.max(0, (v - 150) * 1.8);
  }
  g.putImageData(d, 0, 0);
  return c;
}

async function read(worker, src, part, scale, inverted) {
  const { data } = await worker.recognize(ink(src, part, scale, inverted), {}, { blocks: true, text: false });
  const u = v => v / scale;
  return (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines)
    .map(l => ({ text: l.text.trim(), bbox: { x0: u(l.bbox.x0), y0: u(l.bbox.y0), x1: u(l.bbox.x1), y1: u(l.bbox.y1) } })).filter(l => l.text);
}

export async function readCapture(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error("그림 파일을 열지 못했습니다. PNG나 JPG 캡처를 골라 주세요."); }
  if (bmp.height / bmp.width > 12) throw new Error("너무 긴 캡처입니다. 화면 몇 장으로 나눠서 올려 주세요.");
  const src = canvas(W, bmp.height * W / bmp.width), g = ctx(src);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, src.width, src.height);
  const px = g.getImageData(0, 0, src.width, src.height).data, at = (x, y) => (y * src.width + x) * 4;
  let sum = 0, n = 0;
  for (let y = 5; y < src.height; y += 40) for (const x of [4, W - 5]) { const i = at(x, y); sum += px[i] + px[i + 1] + px[i + 2]; n += 3; }
  const inverted = sum / n < 110;

  const { kor, both } = await prepare();
  const [k, b] = await Promise.all([
    (async () => [await read(kor, src, LEFT, 1, inverted), await read(kor, src, RIGHT, 1, inverted), await read(kor, src, RIGHT, 1.5, inverted)])(),
    (async () => [await read(both, src, LEFT, 1, inverted), await read(both, src, LEFT, 1.5, inverted), await read(both, src, RIGHT, 1.25, inverted)])(),
  ]);
  const signAt = (y0, y1) => { // 국내 증권 화면: 빨강 = 이익, 파랑 = 손실
    let red = 0, blue = 0;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(src.height, y1); y++) for (let x = Math.floor(W * RIGHT[0]); x < W * RIGHT[1]; x++) {
      const i = at(x, y), d = px[i] - px[i + 2];
      if (d > 60) red++; else if (d < -60) blue++;
    }
    return red > blue * 3 && red > 30 ? 1 : blue > red * 3 && blue > 30 ? -1 : 0;
  };
  const rows = buildRows({ left: [b[0], b[1], k[0]], right: [k[1], k[2], b[2]], width: W, signAt });
  for (const r of rows) { // 확인 화면에 나란히 보여 줄 원본 조각
    const y = Math.max(0, r.y0 - 14), h = Math.min(src.height, r.y1 + 14) - y, c = canvas(W * .6, h * .6);
    c.getContext("2d").drawImage(src, 0, y, W, h, 0, 0, c.width, c.height);
    r.shot = c.toDataURL("image/jpeg", .8);
    delete r.y0; delete r.y1;
  }
  return rows;
}
