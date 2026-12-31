// 앱이 웹페이지를 연 뒤 한 번 실행한다. 페이지와 앱은 메시지 통로(port) 하나로만 이야기한다.
// 페이지에서 기대하는 것: #main 의 input.captures(캡처를 받을 수 있는 상태), [data-act=cancel](확인 화면),
// #dialog, window 의 drop 이벤트, a[download] 를 누르는 백업 저장.
(() => {
  if (window.__captureApp) return;
  const main = document.getElementById("main"), dialog = document.getElementById("dialog");
  const wait = ms => new Promise(ok => setTimeout(ok, ms));
  let port = null, waiting = 0, running = false, answer = null, asked = 0;
  const send = m => port?.postMessage(JSON.stringify(m));

  window.__captureApp = {
    /** 뒤로 가기. 페이지가 처리하면 true, 앱이 처리할 일이면 false */
    back() {
      if (dialog?.open) { dialog.close(); return true; }
      const cancel = main?.querySelector("[data-act=cancel]");
      if (!cancel) return false;
      setTimeout(() => cancel.click()); // 묻는 창이 뜰 수 있어 따로 실행한다
      return true;
    },
  };

  // ---------- 공유받은 캡처 ----------
  // 프로필이 열려 있고, 읽는 중이거나 저장한 종목을 고치는 중이 아닐 때만 넘긴다
  const ready = () => !dialog?.open && !!main?.querySelector("input.captures");
  const pull = (i, at) => new Promise(ok => {
    const id = ++asked;
    answer = m => { if (m.id === id) { answer = null; ok(m); } };
    send({ t: "pull", id, i, at });
  });
  async function file(i) {
    const parts = []; let at = 0, m;
    do {
      m = await pull(i, at);
      if (!m.data) return null; // 그사이 지웠다
      const part = Uint8Array.from(atob(m.data), c => c.charCodeAt(0));
      parts.push(part); at += part.length;
    } while (at < m.size);
    return new File(parts, `shared-${i + 1}`, { type: m.type });
  }
  async function hand() {
    if (running) return;
    running = true;
    try {
      while (waiting) {
        if (!ready()) { await wait(300); continue; }
        const n = waiting, box = new DataTransfer();
        let whole = true;
        for (let i = 0; i < n && whole; i++) { const f = await file(i); if (f) box.items.add(f); else whole = false; }
        if (!whole || !ready()) { await wait(300); continue; }
        waiting = 0;
        window.dispatchEvent(new DragEvent("drop", { dataTransfer: box, bubbles: true, cancelable: true }));
        send({ t: "taken", n });
      }
    } finally { running = false; }
  }

  // ---------- 백업 저장 ----------
  // WebView 는 blob 주소를 내려받지 못하므로 내용을 앱에 넘겨 시스템의 저장 창을 띄운다
  const blobs = new Map(), make = URL.createObjectURL, drop = URL.revokeObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function (b) { const u = make.call(URL, b); if (b instanceof Blob && b.type === "application/json") blobs.set(u, b); return u; };
  URL.revokeObjectURL = function (u) { blobs.delete(u); drop.call(URL, u); };
  HTMLAnchorElement.prototype.click = function () {
    const b = this.download && blobs.get(this.href);
    if (!b || !port) return click.call(this);
    b.text().then(text => send({ t: "save", name: this.download, text }));
  };

  addEventListener("message", e => {
    if (e.data !== "capture-app" || !e.ports[0]) return;
    e.stopImmediatePropagation();
    port = e.ports[0];
    port.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.t === "offer") { waiting = m.n; hand(); }
      if (m.t === "part") answer?.(m);
    };
    send({ t: "hello" });
  });
})();
