(() => {
  const DEFAULT_MODE = "handi";

  // 공용 저장: 저장소의 auth.json 에 GitHub 토큰이 '수정 비밀번호로 암호화된 채' 들어 있다.
  // 비밀번호를 맞게 치면 토큰이 풀리고, 그 토큰으로 저장소에 바로 커밋한다.
  // 비밀번호 자체는 어디에도 저장하지 않는다. (바꾸기: node tools/make_auth.mjs <새 비밀번호>)
  const GITHUB_BRANCH = "main";
  const DEFAULT_REPO = "jdlaboratory/golfbum";
  const DATA_PATH = "data.js";
  const AUTH_PATH = "auth.json";
  const STORE_KEY = "golfbum-edits-v1";
  const SYNC_KEY = "golfbum-synced-v1";
  const KEY_SS = "golfbum-key"; // sessionStorage: 비밀번호에서 만든 키 (탭을 닫으면 사라짐)
  const TOKEN_SS = "golfbum-token"; // sessionStorage: 풀어낸 공용 토큰
  const CLAUDE_SS = "golfbum-claude"; // sessionStorage: 풀어낸 Claude API 키
  const CLAUDE_MODEL = "claude-opus-5-5";
  const LOCK_KEY = "golfbum-pw-lock"; // localStorage: 비밀번호 오류 횟수와 잠금 시각
  const MAX_TRIES = 3;
  const LOCK_MS = 30 * 60 * 1000;
  const SYNC_GRACE_MS = 15 * 60 * 1000;
  ["golfbum-gh-token", "golfbum-gh-repo"].forEach((k) => localStorage.removeItem(k)); // 예전 기기별 토큰 방식

  // 폰에서 올리는 사진 크기 (tools/make_web_images.py 와 같은 기준)
  const PHOTO_EDGE = 2000;
  const THUMB = 600;

  const DOW = ["일", "월", "화", "수", "목", "금", "토"];
  const $ = (id) => document.getElementById(id);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const signed = (n, digits = 0) => (n > 0 ? "+" : n < 0 ? "−" : digits ? "" : "E") + (n === 0 && !digits ? "" : Math.abs(n).toFixed(digits));
  const nameOf = (nick) => MEMBERS[nick] || nick;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  // 방금 폰에서 올린 사진은 사이트에 배포되기 전까지 기기 안의 사본으로 보여준다
  const localSrc = {};
  function img(g, file, thumb) {
    const name = thumb ? g.thumb || "thumb.jpg" : file.replace(/\.[^.]+$/, ".jpg");
    return localSrc[`${g.folder}/${name}`] || `games/${g.folder}/web/${encodeURIComponent(name)}`;
  }

  // ── 데이터: data.js 위에 이 기기에서 바꾼 내용(edits)을 덮어쓴다 ──
  // edits[folder] = 게임 객체 (새 게임 포함) 또는 { folder, deleted: true }
  const readStore = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
  const edits = readStore(STORE_KEY);
  const synced = readStore(SYNC_KEY); // folder → 공용 저장에 성공한 시각
  const saveEdits = () => {
    localStorage.setItem(STORE_KEY, JSON.stringify(edits));
    localStorage.setItem(SYNC_KEY, JSON.stringify(synced));
  };
  const original = (folder) => GAMES.find((g) => g.folder === folder);
  const applied = (f) => (edits[f].deleted ? !original(f) : same(edits[f], original(f)));
  const pendingFolders = () => Object.keys(edits).filter((f) => !synced[f]);

  // 사이트에 이미 반영됐거나, 공용 저장 후 충분히 지난 변경은 이 기기의 사본을 지운다
  for (const f of Object.keys(edits)) {
    if (applied(f) || (synced[f] && Date.now() - synced[f] > SYNC_GRACE_MS)) {
      delete edits[f];
      delete synced[f];
    }
  }
  saveEdits();

  function allGames() {
    const map = new Map(GAMES.map((g) => [g.folder, g]));
    for (const [f, g] of Object.entries(edits)) g.deleted ? map.delete(f) : map.set(f, g);
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }
  const findGame = (folder) => allGames().find((g) => g.folder === folder);

  // ── 순위 계산 ──
  function rank(rows, key) {
    const sorted = [...rows].sort((a, b) => a[key] - b[key]);
    for (const r of sorted) {
      const pos = sorted.findIndex((x) => x[key] === r[key]) + 1;
      const tied = sorted.filter((x) => x[key] === r[key]).length > 1;
      r[key + "Rank"] = pos;
      r[key + "RankText"] = (tied ? "T" : "") + pos; // 같은 값은 공동 순위(T2)
    }
  }

  function compute(g) {
    const par = sum(g.par);
    const rows = g.players.map((p) => {
      const total = p.scores ? sum(p.scores) : p.total; // 총타만 입력한 선수는 scores가 null
      const hasHandi = p.handi != null || p.gHandi != null;
      const handi = p.handi ?? p.gHandi ?? 0;
      return {
        ...p,
        name: nameOf(p.nick),
        total,
        toPar: total - par,
        handiUsed: handi,
        hasHandi,
        manual: p.handi != null,
        net: Math.round((total - par - handi) * 10) / 10, // 부동소수 오차 제거
      };
    });
    rank(rows, "total");
    rank(rows, "net");
    return rows;
  }

  // ── 카드 ──
  function scoreCell(s, par) {
    const d = s - par;
    const cls = d <= -2 ? "eagle" : d === -1 ? "birdie" : d === 1 ? "bogey" : d >= 2 ? "double" : "";
    return `<span class="s ${cls}">${s}</span>`;
  }

  function holesTable(g, rows) {
    rows = rows.filter((r) => r.scores);
    if (!rows.length) return "";
    const out = (a) => sum(a.slice(0, 9));
    const inn = (a) => sum(a.slice(9));
    const head = [...Array(18)].map((_, i) => `<th class="${i === 9 ? "gap" : ""}">${i + 1}</th>`);
    head.splice(9, 0, "<th>OUT</th>");
    const parCells = g.par.map((p, i) => `<td class="${i === 9 ? "gap" : ""}">${p}</td>`);
    parCells.splice(9, 0, `<td class="sum">${out(g.par)}</td>`);
    const body = rows
      .map((r) => {
        const cells = r.scores.map((s, i) => `<td class="${i === 9 ? "gap" : ""}">${scoreCell(s, g.par[i])}</td>`);
        cells.splice(9, 0, `<td class="sum">${out(r.scores)}</td>`);
        return `<tr><td class="who">${esc(r.name)}</td>${cells.join("")}<td class="sum">${inn(r.scores)}</td><td class="sum">${r.total}</td></tr>`;
      })
      .join("");
    return `<section class="holes-sec"><p class="holes-h">홀별 스코어</p>
      <div class="holes-wrap"><table class="holes">
        <thead><tr><th class="who">HOLE</th>${head.join("")}<th>IN</th><th>계</th></tr></thead>
        <tbody>
          <tr class="par"><td class="who">PAR</td>${parCells.join("")}<td class="sum">${inn(g.par)}</td><td class="sum">${sum(g.par)}</td></tr>
          ${body}
        </tbody>
      </table></div>
      <div class="legend">
        <span><span class="s birdie">3</span>버디</span>
        <span><span class="s eagle">2</span>이글 이상</span>
        <span><span class="s bogey">5</span>보기</span>
        <span><span class="s double">6</span>더블보기 이상</span>
      </div></section>`;
  }

  const modes = {}; // 게임(folder)별 순위 기준

  function gameCard(g) {
    const mode = modes[g.folder] || g.rank || DEFAULT_MODE;
    const handiMode = mode === "handi";
    const key = handiMode ? "net" : "total";
    const rows = compute(g).sort((a, b) => a[key] - b[key] || a.total - b.total);
    const [y, m, d] = g.date.split("-").map(Number);
    const dow = DOW[new Date(y, m - 1, d).getDay()];
    const played = new Set(g.players.map((p) => p.nick));
    const absent = Object.entries(MEMBERS).filter(([nick]) => !played.has(nick)).map(([, name]) => name);
    const photoOffset = g.photo ? 1 : 0;

    const body = rows
      .map((r) => `<tr class="${r[key + "Rank"] === 1 ? "first" : ""}">
          <td class="rk">${r[key + "RankText"]}</td>
          <td class="l"><span class="name">${esc(r.name)}</span><span class="nick">${esc(r.nick)}</span></td>
          <td><span class="${handiMode ? "" : "key"}">${r.total}</span><span class="topar">${signed(r.toPar)}</span></td>
          <td class="dim">${r.hasHandi ? signed(r.handiUsed, 1) : "–"}${r.manual ? '<span class="manual">수동</span>' : ""}</td>
          <td class="${handiMode ? "key" : ""} ${r.net < 0 ? "good" : r.net > 0 ? "bad" : ""}">${signed(r.net, 1)}</td>
        </tr>`)
      .join("");

    const chips = g.scorecards
      .map((_, i) => `<button type="button" class="chip" data-act="photo" data-idx="${i + photoOffset}">스코어카드 ${g.scorecards.length > 1 ? i + 1 : ""}</button>`)
      .join("");

    const status = !edits[g.folder] ? ""
      : synced[g.folder] ? '<p class="note"><b class="ok">공용 저장됨</b> · 다른 사람 화면에는 1~2분 안에 반영됩니다</p>'
      : '<p class="note"><b>이 기기에서만 수정됨</b> · 다른 사람 화면에는 아직 반영되지 않았습니다</p>';

    return `<article class="game" data-folder="${esc(g.folder)}">
      <div class="date">
        <div class="yr">${y}</div>
        <div class="md">${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}<small>${dow}</small></div>
        <dl class="meta">
          <dt>코스</dt><dd class="course">${esc(g.course) || "–"}</dd>
          <dt>장소</dt><dd>${esc(g.venue) || "–"}</dd>
          <dt>참가</dt><dd>${g.players.length}명</dd>
        </dl>
      </div>
      ${g.photo
        ? `<button type="button" class="thumb" data-act="photo" data-idx="0" aria-label="${g.date} 단체사진 크게 보기">
            <img src="${img(g, g.photo, true)}" alt="${g.date} 단체사진" loading="lazy"></button>`
        : '<div class="thumb empty">사진 없음</div>'}
      <div class="board">
        <div class="seg" role="group" aria-label="순위 기준">
          <button type="button" data-act="mode" data-mode="handi" aria-pressed="${handiMode}">핸디 적용 순위</button>
          <button type="button" data-act="mode" data-mode="score" aria-pressed="${!handiMode}">점수 순위</button>
        </div>
        <table class="rank-table">
          <thead><tr><th class="rk">순위</th><th class="l">선수</th><th>타수</th><th>핸디</th><th>핸디 대비</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
        ${holesTable(g, rows)}
        <div class="card-foot">${chips}<button type="button" class="chip edit" data-act="edit">수정</button></div>
        ${absent.length ? `<p class="note">불참 · ${absent.map(esc).join(", ")}</p>` : ""}
        ${status}
      </div>
    </article>`;
  }

  // ── 렌더 ──
  const root = $("games");

  function render() {
    const games = allGames();
    root.innerHTML = games.length
      ? games.map(gameCard).join("")
      : '<p class="empty-list">아직 기록이 없습니다. 위의 ‘기록하기’로 첫 게임을 올려 주세요.</p>';

    const n = pendingFolders().length;
    const note = $("local-note");
    note.hidden = !n;
    note.innerHTML = n
      ? `이 기기에만 저장된 변경 ${n}건 · 공용 토큰이 등록된 뒤 다시 저장하면 모두에게 반영됩니다. (또는 <button type="button" class="link" id="export">data.js 내려받기</button>)`
      : "";
  }

  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const folder = t.closest(".game").dataset.folder;
    if (t.dataset.act === "mode") {
      modes[folder] = t.dataset.mode;
      render();
    } else if (t.dataset.act === "photo") {
      openLightbox(findGame(folder), Number(t.dataset.idx));
    } else if (t.dataset.act === "edit") {
      unlockThen(() => openEditor(folder));
    }
  });
  $("record").addEventListener("click", () => unlockThen(() => openEditor(null)));

  // ── 라이트박스 ──
  const lb = $("lightbox");
  const lbImg = lb.querySelector("img");
  const lbCap = lb.querySelector(".lb-cap");
  let gallery = [];
  let at = 0;

  function show(i) {
    at = (i + gallery.length) % gallery.length;
    lbImg.src = gallery[at].src;
    lbImg.alt = gallery[at].cap;
    lbCap.textContent = `${gallery[at].cap} (${at + 1}/${gallery.length})`;
  }
  function openLightbox(g, idx) {
    gallery = [
      ...(g.photo ? [{ src: img(g, g.photo), cap: `${g.date} · 단체사진` }] : []),
      ...g.scorecards.map((f, i) => ({ src: img(g, f), cap: `${g.date} · 스코어카드 ${i + 1}` })),
    ];
    if (!gallery.length) return;
    show(idx);
    lb.showModal();
  }
  lb.querySelector(".lb-prev").addEventListener("click", () => show(at - 1));
  lb.querySelector(".lb-next").addEventListener("click", () => show(at + 1));
  lb.querySelector(".lb-close").addEventListener("click", () => lb.close());
  lb.addEventListener("click", (e) => { if (e.target === lb || e.target === lbImg) lb.close(); });
  lb.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") show(at - 1);
    if (e.key === "ArrowRight") show(at + 1);
  });
  let touchX = null;
  lb.addEventListener("touchstart", (e) => (touchX = e.touches[0].clientX), { passive: true });
  lb.addEventListener("touchend", (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1));
  });

  document.querySelectorAll("dialog [data-close]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close())
  );

  // ── 암호화: 비밀번호 → PBKDF2 → AES-GCM 키 ──
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (u8) => btoa(Array.from(u8, (b) => String.fromCharCode(b)).join(""));
  const loadAuth = async () => {
    const r = await fetch(`${AUTH_PATH}?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error("auth.json을 불러오지 못했습니다.");
    return r.json();
  };
  async function deriveRaw(password, auth) {
    const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromB64(auth.salt), iterations: auth.iter, hash: "SHA-256" }, base, 256));
  }
  const aesKey = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const decryptText = async (key, box) =>
    dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(box.iv) }, key, fromB64(box.ct)));
  async function encryptText(key, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text)));
    return { iv: toB64(iv), ct: toB64(ct) };
  }
  const sessionKey = () => aesKey(fromB64(sessionStorage.getItem(KEY_SS)));

  // ── 비밀번호 ──
  const pw = $("pw");
  let afterUnlock = null;
  const isUnlocked = () => !!sessionStorage.getItem(KEY_SS);

  // 비밀번호를 MAX_TRIES번 틀리면 이 브라우저에서 LOCK_MS 동안 잠근다.
  // (정적 사이트라 서버가 없어 IP 차단은 할 수 없다. 기기·브라우저 단위 잠금이다.)
  const lockState = () => {
    try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || { fails: 0, until: 0 }; } catch { return { fails: 0, until: 0 }; }
  };
  const lockedFor = () => Math.max(0, lockState().until - Date.now());
  const lockMsg = () => `비밀번호를 ${MAX_TRIES}번 틀려 잠겼습니다. ${Math.ceil(lockedFor() / 60000)}분 뒤에 다시 시도해 주세요.`;
  function showLock() {
    const locked = lockedFor() > 0;
    $("pw-input").disabled = locked;
    pw.querySelector('[type="submit"]').disabled = locked;
    if (locked) $("pw-err").textContent = lockMsg();
    return locked;
  }

  function unlockThen(fn) {
    if (isUnlocked()) return fn();
    afterUnlock = fn;
    $("pw-input").value = "";
    $("pw-err").textContent = "";
    pw.showModal();
    if (!showLock()) $("pw-input").focus();
  }
  $("pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (showLock()) return;
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    btn.textContent = "확인 중…";
    try {
      const auth = await loadAuth();
      const raw = await deriveRaw($("pw-input").value, auth);
      const key = await aesKey(raw);
      try {
        await decryptText(key, auth.check);
      } catch {
        const s = lockState();
        s.fails = (lockedFor() > 0 ? s.fails : s.until ? 0 : s.fails) + 1;
        s.until = 0;
        if (s.fails >= MAX_TRIES) s.until = Date.now() + LOCK_MS;
        localStorage.setItem(LOCK_KEY, JSON.stringify(s));
        $("pw-err").textContent = s.until ? lockMsg() : `비밀번호가 맞지 않습니다. (${MAX_TRIES - s.fails}번 남음)`;
        $("pw-input").select();
        return;
      }
      localStorage.removeItem(LOCK_KEY);
      sessionStorage.setItem(KEY_SS, toB64(raw));
      if (auth.token) sessionStorage.setItem(TOKEN_SS, await decryptText(key, auth.token));
      else sessionStorage.removeItem(TOKEN_SS);
      if (auth.claude) sessionStorage.setItem(CLAUDE_SS, await decryptText(key, auth.claude));
      else sessionStorage.removeItem(CLAUDE_SS);
      pw.close();
      afterUnlock?.();
    } catch (err) {
      $("pw-err").textContent = err instanceof TypeError ? "인터넷 연결을 확인해 주세요." : err.message;
    } finally {
      btn.textContent = "확인";
      btn.disabled = false;
      showLock();
    }
  });

  // ── GitHub ──
  function detectRepo() {
    const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
    if (!m) return "";
    return `${m[1]}/${location.pathname.split("/")[1] || m[1] + ".github.io"}`;
  }
  const gh = {
    get token() { return sessionStorage.getItem(TOKEN_SS) || ""; },
    repo: detectRepo() || DEFAULT_REPO,
  };
  const ghHeaders = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" });
  function ghError(status) {
    const e = new Error(
      status === 401 ? "공용 토큰이 만료되었거나 올바르지 않습니다. ‘공용 저장 설정’에서 새 토큰을 등록해 주세요."
      : status === 403 ? "이 토큰에는 저장소에 쓸 권한이 없습니다. (Contents: Read and write 필요)"
      : status === 404 ? "저장소나 data.js를 찾지 못했습니다. 저장소 이름과 토큰 권한을 확인해 주세요."
      : `GitHub 오류 (${status})`
    );
    e.status = status;
    return e;
  }
  async function api(path, { raw, headers, ...opt } = {}) {
    const r = await fetch(`https://api.github.com/repos/${gh.repo}${path}`, {
      ...opt,
      cache: "no-store",
      headers: { ...ghHeaders(gh.token), ...(opt.body ? { "Content-Type": "application/json" } : {}), ...headers },
    });
    if (!r.ok) throw ghError(r.status);
    return raw ? r.text() : r.json();
  }

  function buildDataJs(members, games) {
    const compact = (json) => json.replace(/\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]/g, (_, a) => `[${a.replace(/\s+/g, " ")}]`);
    return (
      "/* 골프범 정기 게임 기록 (페이지의 '기록하기 / 수정' 기능으로 저장된 파일)\n" +
      " * course: 코스 / venue: 장소(실제로 모인 곳)\n" +
      " * gHandi: 스코어카드의 G핸디 / handi: 수동 핸디(없으면 null)\n" +
      " * scores: 홀별 타수 (총타만 입력했으면 null 이고 total 에 총타)\n" +
      " * rank: 처음 보여줄 순위 (\"score\" = 점수 순위, 없으면 핸디 적용 순위)\n" +
      " * 핸디 대비 = (타수 - 파) - 핸디\n */\n\n" +
      "// 닉네임 → 실명\nconst MEMBERS = " + JSON.stringify(members, null, 2) + ";\n\n" +
      "const GAMES = " + compact(JSON.stringify(games, null, 2)) + ";\n"
    );
  }

  // 사진 파일과 data.js를 한 커밋으로 올린다.
  // data.js는 저장소의 최신본을 읽어 바뀐 게임만 바꿔 넣는다 (다른 사람이 그 사이 고친 게임은 유지).
  // og: 문자열이면 index.html 의 og:image 주소를 og.jpg?v=<og> 로 바꿔, 카톡 등이 새 이미지로 받아 가게 한다.
  async function commitToRepo(message, changes, images = [], og = null) {
    const blobs = [];
    for (const im of images) {
      const b = await api("/git/blobs", { method: "POST", body: JSON.stringify({ content: im.base64, encoding: "base64" }) });
      blobs.push({ path: im.path, mode: "100644", type: "blob", sha: b.sha });
    }
    for (let attempt = 0; ; attempt++) {
      const head = (await api(`/git/ref/heads/${GITHUB_BRANCH}`)).object.sha;
      const baseTree = (await api(`/git/commits/${head}`)).tree.sha;
      const src = await api(`/contents/${DATA_PATH}?ref=${head}`, { raw: true, headers: { Accept: "application/vnd.github.raw" } });
      const remote = new Function(src + "\nreturn { MEMBERS, GAMES };")();
      const games = remote.GAMES.filter((g) => !changes[g.folder]?.deleted).map((g) => changes[g.folder] || g);
      for (const [f, g] of Object.entries(changes)) if (!g.deleted && !games.some((x) => x.folder === f)) games.push(g);
      games.sort((a, b) => b.date.localeCompare(a.date));
      const files = [{ path: DATA_PATH, mode: "100644", type: "blob", content: buildDataJs(remote.MEMBERS, games) }];
      if (og) {
        const html = await api(`/contents/index.html?ref=${head}`, { raw: true, headers: { Accept: "application/vnd.github.raw" } });
        const next = html.replace(/(og\.jpg)(\?v=[^"]*)?"/g, `$1?v=${og}"`);
        if (next !== html) files.push({ path: "index.html", mode: "100644", type: "blob", content: next });
      }
      const tree = await api("/git/trees", {
        method: "POST",
        body: JSON.stringify({ base_tree: baseTree, tree: [...files, ...blobs] }),
      });
      const commit = await api("/git/commits", { method: "POST", body: JSON.stringify({ message, tree: tree.sha, parents: [head] }) });
      try {
        await api(`/git/refs/heads/${GITHUB_BRANCH}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
        return;
      } catch (e) {
        if (e.status !== 422 || attempt >= 2) throw e; // 그 사이 누가 먼저 저장함 → 최신본으로 다시
      }
    }
  }

  // 이 기기에만 있는 변경까지 함께 올린다
  async function pushChanges(message, extra = {}, images = [], og = null) {
    const changes = {};
    for (const f of pendingFolders()) changes[f] = edits[f];
    Object.assign(changes, extra);
    await commitToRepo(message, changes, images, og);
    const now = Date.now();
    for (const [f, g] of Object.entries(changes)) {
      edits[f] = g;
      synced[f] = now;
    }
    saveEdits();
  }

  const netError = (err) => (err instanceof TypeError ? "GitHub에 연결하지 못했습니다. 네트워크를 확인해 주세요." : err.message);

  // ── 사진 처리: 폰 사진을 웹용 크기로 줄인다 ──
  async function loadImage(file) {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.src = url;
    try { await im.decode(); } catch { throw new Error(`사진을 읽지 못했습니다: ${file.name}`); }
    return { im, url };
  }
  function toJpeg(im, w, h, sx = 0, sy = 0, sw = im.naturalWidth, sh = im.naturalHeight) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
    return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
  }
  async function webVersion(file, edge = PHOTO_EDGE) {
    const { im, url } = await loadImage(file);
    const w = im.naturalWidth, h = im.naturalHeight;
    const k = Math.min(1, edge / Math.max(w, h));
    const blob = await toJpeg(im, Math.round(w * k), Math.round(h * k));
    URL.revokeObjectURL(url);
    return blob;
  }
  async function squareThumb(file) {
    const { im, url } = await loadImage(file);
    const w = im.naturalWidth, h = im.naturalHeight, s = Math.min(w, h);
    const blob = await toJpeg(im, THUMB, THUMB, (w - s) / 2, Math.max(0, Math.min(h - s, (h - s) * 0.55)), s, s);
    URL.revokeObjectURL(url);
    return blob;
  }
  // 공유 미리보기 이미지(og.jpg, 1200x630). tools/make_og_image.py 와 같은 모양:
  // 왼쪽 초록 패널에 제목, 오른쪽에 단체사진(사람들이 있는 가운데 아래쪽).
  async function ogImage(file) {
    const W = 1200, H = 630, PANEL = 470, GREEN = "rgb(29,75,53)", CREAM = "rgb(244,241,228)", SUB = "rgb(178,199,185)";
    const { im, url } = await loadImage(file);
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = GREEN;
    ctx.fillRect(0, 0, W, H);
    const w = im.naturalWidth, h = im.naturalHeight, aspect = (W - PANEL) / H;
    const sw = Math.min(w, h * aspect), sh = sw / aspect;
    ctx.drawImage(im, (w - sw) * 0.5, (h - sh) * 0.62, sw, sh, PANEL, 0, W - PANEL, H);
    URL.revokeObjectURL(url);

    const font = (px) => `800 ${px}px "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
    const x = 64;
    ctx.textBaseline = "top";
    ctx.fillStyle = CREAM;
    ctx.fillRect(x, 150, 6, 250);
    ctx.fillStyle = SUB;
    ctx.font = font(26);
    ctx.fillText("G O L F B U M", x + 30, 150);
    ctx.fillStyle = CREAM;
    ctx.font = font(78);
    ctx.fillText("정기 게임", x + 30, 205);
    ctx.fillText("기록", x + 30, 305);
    ctx.fillStyle = SUB;
    ctx.font = font(24);
    ctx.fillText("날짜별 스코어 · 핸디 적용 순위", x + 30, 500);
    return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.88));
  }

  const toBase64 = (blob) =>
    new Promise((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1]);
      r.onerror = () => fail(r.error);
      r.readAsDataURL(blob);
    });

  // ── 기록하기 / 수정 창 ──
  const editor = $("editor");
  const body = $("ed-body");
  let ed = null; // { folder, base, photo: File|null, cards: [{name}|{file, url}] }

  const val = (box, f) => box.querySelector(`[data-f="${f}"]`)?.value.trim() ?? "";
  const holeInputs = (prefix, values, label) =>
    [0, 9].map((from) => `
      <p class="hole-cap">${from ? "후반 10–18" : "전반 1–9"}</p>
      <div class="hole-grid">${[...Array(9)].map((_, k) => {
        const i = from + k;
        return `<label>${i + 1}<input data-f="${prefix}" data-i="${i}" type="number" inputmode="numeric" enterkeyhint="next" min="1" max="20" value="${values?.[i] ?? ""}" aria-label="${esc(label)} ${i + 1}번 홀"></label>`;
      }).join("")}</div>`).join("");

  function playerBlock(nick, p, selected, open) {
    const entry = p && !p.scores && p.total != null ? "total" : "holes";
    return `
      <details class="ed-player" data-nick="${esc(nick)}" data-entry="${entry}" ${selected ? "" : "hidden"} ${open ? "open" : ""}>
        <summary>${esc(nameOf(nick))} <span class="nick">${esc(nick)}</span><span class="tot"></span></summary>
        <div class="in">
          <div class="two">
            <label class="f">G핸디<input data-f="g" type="number" step="0.1" value="${p?.gHandi ?? ""}" placeholder="없으면 비움"></label>
            <label class="f">수동 핸디<input data-f="h" type="number" step="0.1" value="${p?.handi ?? ""}" placeholder="G핸디 대신 사용"></label>
          </div>
          <div class="seg small" role="group" aria-label="타수 입력 방식">
            <button type="button" data-entry="holes" aria-pressed="${entry === "holes"}">홀별 입력</button>
            <button type="button" data-entry="total" aria-pressed="${entry === "total"}">총타만 입력</button>
          </div>
          <div data-pane="holes" ${entry === "holes" ? "" : "hidden"}>${holeInputs("s", p?.scores, nameOf(nick))}</div>
          <div data-pane="total" ${entry === "total" ? "" : "hidden"}>
            <label class="f">총타<input data-f="total" type="number" inputmode="numeric" min="18" max="200" value="${p?.scores ? "" : p?.total ?? ""}"></label>
          </div>
        </div>
      </details>`;
  }

  const pickChip = (nick, on) =>
    `<button type="button" class="pick" data-pick="${esc(nick)}" aria-pressed="${on}">${esc(nameOf(nick))}</button>`;

  // ── 설정 창: 공용 비밀값 등록 ──
  const settings = $("settings");
  const claudeKey = () => sessionStorage.getItem(CLAUDE_SS) || "";
  function renderSettings() {
    const item = (on, okText, offText) => `<span class="state ${on ? "on" : ""}">${on ? okText : offText}</span>`;
    $("set-body").innerHTML = `
      <section class="set-sec">
        <p class="ed-h">공용 저장 ${item(!!gh.token, "등록됨", "미등록")}</p>
        <p class="hint">처음 한 번만 GitHub 토큰을 등록하면, 그다음부터는 누구나 비밀번호만으로 기록을 올리고 고칠 수 있습니다. 토큰은 비밀번호로 암호화되어 저장소에 보관됩니다.</p>
        <label class="f">GitHub 토큰 (${esc(gh.repo)} · Contents 읽기/쓰기)<input id="gh-token" type="password" autocomplete="off" placeholder="${gh.token ? "등록됨 · 바꾸려면 새 토큰 입력" : "github_pat_…"}"></label>
        <div class="actions left"><button type="button" class="btn" data-gh="token">${gh.token ? "토큰 바꾸기" : "토큰 등록"}</button></div>
      </section>
      <section class="set-sec">
        <p class="ed-h">스코어카드 자동 입력 ${item(!!claudeKey(), "등록됨", "미등록")}</p>
        <p class="hint">Claude API 키를 등록하면 스코어카드 사진에서 타수를 읽어 자동으로 채웁니다. 키는 console.anthropic.com 에서 만들 수 있습니다.</p>
        <label class="f">Claude API 키<input id="gh-claude" type="password" autocomplete="off" placeholder="${claudeKey() ? "등록됨 · 바꾸려면 새 키 입력" : "sk-ant-…"}"></label>
        <div class="actions left"><button type="button" class="btn" data-gh="claude">${claudeKey() ? "키 바꾸기" : "키 등록"}</button></div>
      </section>
      <p class="err" id="gh-msg" role="status"></p>`;
  }
  function openSettings() {
    renderSettings();
    settings.showModal();
  }
  $("settings-open").addEventListener("click", () => unlockThen(openSettings));
  $("set-body").addEventListener("click", (e) => {
    if (e.target.dataset.gh) ghAction(e.target);
  });
  // 편집 중에 설정이 필요하면 설정 창을 위에 띄운다
  const needSetting = (text) => {
    $("ed-err").textContent = text;
    openSettings();
  };

  function renderCards() {
    const thumbs = ed.cards.map((c, i) => `
      <span class="card-thumb">
        <img src="${c.file ? c.url : img(ed.base, c.name)}" alt="스코어카드 ${i + 1}">
        <button type="button" data-card-del="${i}" aria-label="스코어카드 ${i + 1} 빼기">×</button>
      </span>`).join("");
    $("ed-cards").innerHTML = thumbs || '<span class="hint">아직 없음</span>';
  }
  function renderPhoto() {
    const src = ed.photo ? ed.photoUrl : ed.base?.photo ? img(ed.base, ed.base.photo, true) : "";
    $("ed-photo").innerHTML = src ? `<img src="${src}" alt="단체사진 미리보기">` : '<span class="hint">사진 없음</span>';
  }

  function openEditor(folder) {
    const g = folder ? findGame(folder) : null;
    const latest = allGames()[0];
    ed = { folder, base: g, photo: null, photoUrl: "", cards: g ? g.scorecards.map((name) => ({ name })) : [] };
    const players = g ? g.players : [];
    // 선택 버튼은 멤버 순서, 선수 입력칸은 기존 선수 순서를 지킨다 (그래야 손대지 않은 게임이 '수정됨'이 되지 않는다)
    const nicks = [...Object.keys(MEMBERS), ...players.map((p) => p.nick).filter((n) => !(n in MEMBERS))];
    const blockOrder = [...players.map((p) => p.nick), ...nicks.filter((n) => !players.some((p) => p.nick === n))];
    const playerOf = (n) => players.find((p) => p.nick === n);

    $("ed-title").textContent = g ? "게임 수정" : "새 게임 기록";
    $("ed-err").textContent = "";
    $("ed-reset").hidden = !g || !edits[folder] || !!synced[folder];
    $("ed-delete").hidden = !g;
    body.innerHTML = `
      <label class="f">날짜<input data-f="date" type="date" required value="${esc(g ? g.date : today())}"></label>
      <div class="two">
        <label class="f">코스<input data-f="course" type="text" value="${esc(g ? g.course : latest?.course)}" placeholder="스크린이면 가상 코스"></label>
        <label class="f">장소<input data-f="venue" type="text" value="${esc(g ? g.venue : latest?.venue)}" placeholder="모인 곳"></label>
      </div>
      <p class="ed-h">처음 보여줄 순위</p>
      <div class="seg small" role="group" aria-label="처음 보여줄 순위" id="ed-rank">
        <button type="button" data-rank="handi" aria-pressed="${(g?.rank || DEFAULT_MODE) === "handi"}">핸디 적용 순위</button>
        <button type="button" data-rank="score" aria-pressed="${(g?.rank || DEFAULT_MODE) === "score"}">점수 순위</button>
      </div>

      <p class="ed-h">사진</p>
      <div class="photo-row">
        <div class="photo-prev" id="ed-photo"></div>
        <label class="btn file">단체사진 ${g?.photo ? "바꾸기" : "선택"}<input id="ed-photo-in" type="file" accept="image/*"></label>
      </div>
      <div class="cards-row" id="ed-cards"></div>
      <div class="ai-row">
        <label class="btn file">스코어카드 사진 추가<input id="ed-cards-in" type="file" accept="image/*" multiple></label>
        <button type="button" class="btn ai" id="ed-ai">✦ 사진으로 자동 입력</button>
      </div>
      <p class="hint ai-msg" id="ed-ai-msg" role="status"></p>

      <p class="ed-h">참가자 <span class="hint">눌러서 선택</span></p>
      <div class="picks" id="ed-picks">${nicks.map((n) => pickChip(n, !!playerOf(n))).join("")}</div>
      <div class="guest">
        <input id="ed-guest" type="text" placeholder="게스트 이름" autocomplete="off">
        <button type="button" class="btn" id="ed-guest-add">추가</button>
      </div>
      <div id="ed-players">${blockOrder.map((n) => playerBlock(n, playerOf(n), !!playerOf(n), false)).join("")}</div>

      <details class="ed-player par-box">
        <summary>파 설정<span class="tot" id="par-tot"></span></summary>
        <div class="in">${holeInputs("par", g ? g.par : latest?.par || Array(18).fill(4), "파")}</div>
      </details>`;
    renderPhoto();
    renderCards();
    body.querySelectorAll(".ed-player[data-nick]").forEach(updateTotal);
    updateParTotal();
    editor.showModal();
    body.scrollTop = 0;
  }

  function updateTotal(box) {
    const t = box.dataset.entry === "holes"
      ? [...box.querySelectorAll('[data-f="s"]')].map((i) => Number(i.value) || 0)
      : [Number(val(box, "total")) || 0];
    const n = sum(t);
    box.querySelector(".tot").textContent = n ? `${n}타` : "입력 전";
  }
  function updateParTotal() {
    $("par-tot").textContent = "파 " + sum([...body.querySelectorAll('[data-f="par"]')].map((i) => Number(i.value) || 0));
  }

  body.addEventListener("input", (e) => {
    const t = e.target;
    const box = t.closest(".ed-player[data-nick]");
    if (t.dataset.f === "par") updateParTotal();
    if (box) updateTotal(box);
    // 한 자리 타수(2~9)를 치면 다음 홀로 넘어간다. 1은 10타 이상일 수 있어 기다린다.
    if ((t.dataset.f === "s" || t.dataset.f === "par") && (/^[2-9]$/.test(t.value) || t.value.length >= 2)) {
      const list = [...t.closest(".in").querySelectorAll(`[data-f="${t.dataset.f}"]`)];
      const next = list[list.indexOf(t) + 1];
      next ? next.focus() : t.blur();
    }
  });

  body.addEventListener("change", (e) => {
    if (e.target.id === "ed-photo-in" && e.target.files[0]) {
      if (ed.photoUrl) URL.revokeObjectURL(ed.photoUrl);
      ed.photo = e.target.files[0];
      ed.photoUrl = URL.createObjectURL(ed.photo);
      renderPhoto();
    }
    if (e.target.id === "ed-cards-in") {
      for (const file of e.target.files) ed.cards.push({ file, url: URL.createObjectURL(file) });
      e.target.value = "";
      renderCards();
    }
  });

  body.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.dataset.pick != null) {
      const on = t.getAttribute("aria-pressed") !== "true";
      t.setAttribute("aria-pressed", on);
      const box = [...body.querySelectorAll(".ed-player[data-nick]")].find((b) => b.dataset.nick === t.dataset.pick);
      box.hidden = !on;
      box.open = on;
      return;
    }
    if (t.dataset.rank) {
      $("ed-rank").querySelectorAll("[data-rank]").forEach((b) => b.setAttribute("aria-pressed", b === t));
      return;
    }
    if (t.dataset.entry && t.closest(".ed-player")) {
      setEntry(t.closest(".ed-player"), t.dataset.entry);
      return;
    }
    if (t.id === "ed-ai") return analyzeCards(t);
    if (t.dataset.cardDel != null) {
      const [c] = ed.cards.splice(Number(t.dataset.cardDel), 1);
      if (c.url) URL.revokeObjectURL(c.url);
      renderCards();
      return;
    }
    if (t.id === "ed-guest-add") {
      const nick = $("ed-guest").value.trim();
      if (!nick || findBox(nick)) return $("ed-guest").focus();
      addGuest(nick);
      $("ed-guest").value = "";
      return;
    }
  });

  const findBox = (nick) =>
    [...body.querySelectorAll(".ed-player[data-nick]")].find((b) => b.dataset.nick === nick || nameOf(b.dataset.nick) === nick);
  function addGuest(nick) {
    $("ed-picks").insertAdjacentHTML("beforeend", pickChip(nick, true));
    $("ed-players").insertAdjacentHTML("beforeend", playerBlock(nick, null, true, true));
    const box = $("ed-players").lastElementChild;
    updateTotal(box);
    return box;
  }
  function setEntry(box, entry) {
    box.dataset.entry = entry;
    box.querySelectorAll("[data-entry]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.entry === entry));
    box.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== entry));
    updateTotal(box);
  }
  function selectBox(box) {
    box.hidden = false;
    [...body.querySelectorAll(".pick")].find((c) => c.dataset.pick === box.dataset.nick)?.setAttribute("aria-pressed", "true");
  }

  // 공용 비밀값(GitHub 토큰 / Claude API 키)을 비밀번호 키로 암호화해 auth.json에 넣는다.
  async function ghAction(t) {
    const msg = $("gh-msg");
    msg.className = "err";
    const which = t.dataset.gh; // "token" | "claude"
    const input = $(which === "token" ? "gh-token" : "gh-claude");
    const value = input.value.trim();
    if (!value) return (msg.textContent = which === "token" ? "토큰을 입력해 주세요." : "API 키를 입력해 주세요.");
    const writer = which === "token" ? value : gh.token; // auth.json을 커밋할 GitHub 토큰
    if (!writer) return (msg.textContent = "GitHub 토큰을 먼저 등록해 주세요.");
    t.disabled = true;
    msg.textContent = "확인 중…";
    try {
      if (which === "claude") {
        // 토큰을 쓰지 않는 모델 조회로 키가 맞는지 확인한다
        const client = await claudeClient(value);
        await client.models.retrieve(CLAUDE_MODEL);
      }
      msg.textContent = "등록 중…";
      const url = `https://api.github.com/repos/${gh.repo}/contents/${AUTH_PATH}`;
      const headers = { ...ghHeaders(writer), "Content-Type": "application/json" };
      const cur = await fetch(`${url}?ref=${GITHUB_BRANCH}`, { headers, cache: "no-store" });
      if (!cur.ok) throw ghError(cur.status);
      const { sha, content } = await cur.json();
      const auth = JSON.parse(dec.decode(fromB64(content.replace(/\s/g, ""))));
      const key = await sessionKey();
      await decryptText(key, auth.check); // 저장소의 비밀번호가 그 사이 바뀌지 않았는지
      auth[which] = await encryptText(key, value);
      const w = await fetch(url, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: which === "token" ? "공용 토큰 등록" : "Claude API 키 등록",
          content: toB64(enc.encode(JSON.stringify(auth, null, 2) + "\n")),
          sha,
          branch: GITHUB_BRANCH,
        }),
      });
      if (!w.ok) throw ghError(w.status);
      sessionStorage.setItem(which === "token" ? TOKEN_SS : CLAUDE_SS, value);
      input.value = "";
      msg.className = "err ok";
      msg.textContent = which === "token"
        ? "등록했습니다. 이제 누구나 비밀번호만으로 저장할 수 있습니다."
        : "등록했습니다. 이제 스코어카드 사진으로 자동 입력할 수 있습니다.";
      const done = msg.textContent;
      renderSettings();
      $("gh-msg").className = "err ok";
      $("gh-msg").textContent = done;
    } catch (err) {
      msg.textContent =
        err.name === "OperationError" ? "비밀번호가 바뀌었습니다. 새로고침 후 다시 들어와 주세요."
        : which === "claude" && err.status === 401 ? "Claude API 키가 올바르지 않습니다."
        : netError(err);
    } finally {
      t.disabled = false;
    }
  }

  // ── Claude로 스코어카드 읽기 ──
  let sdk = null;
  async function claudeClient(apiKey = claudeKey()) {
    sdk ??= (await import("https://esm.sh/@anthropic-ai/sdk")).default;
    // 우리 멤버만 쓰는 페이지라 브라우저에서 바로 호출한다. 키는 비밀번호로 풀린 뒤 이 탭에만 있다.
    return new sdk({ apiKey, dangerouslyAllowBrowser: true });
  }

  const CARD_SCHEMA = {
    type: "object",
    properties: {
      course: { type: "string", description: "스코어카드에 적힌 골프장(코스) 이름. 없으면 빈 문자열" },
      par: { type: "array", items: { type: "integer" }, description: "1~18번 홀의 파 (18개)" },
      players: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "카드에 적힌 선수 이름(닉네임) 그대로" },
            scores: { type: "array", items: { type: "integer" }, description: "1~18번 홀 타수 (18개)" },
            total: { type: "integer", description: "카드의 Total 칸 타수 (괄호 안 +/- 는 제외)" },
            g_handi: { anyOf: [{ type: "number" }, { type: "null" }], description: "G핸디 칸 값. 없으면 null" },
          },
          required: ["name", "scores", "total", "g_handi"],
          additionalProperties: false,
        },
      },
    },
    required: ["course", "par", "players"],
    additionalProperties: false,
  };

  const CARD_PROMPT = (members) => `이 사진들은 스크린골프 스코어카드 화면을 찍은 것입니다. 여러 장이면 같은 라운드의 다른 조입니다.
모든 사진의 모든 선수를 빠짐없이 읽어 주세요.

- HOLE 1~18 아래 PAR 행이 각 홀의 파입니다.
- 선수 행마다 1~18번 홀 타수, Total, G핸디가 있습니다.
- 숫자를 둘러싼 동그라미·하트·네모·이중 네모와 작은 체크·삼각형 표시는 버디/보기 표시일 뿐이니 숫자만 읽어 주세요.
- Total 은 "81(+8)" 처럼 적혀 있으면 81 만 적어 주세요.
- 홀 타수의 합이 Total 과 같아야 합니다. 다르면 사진을 다시 보고 맞춰 주세요.
- 선수 이름이 아래 닉네임과 같거나 비슷하면 그 닉네임을 그대로 적어 주세요: ${members.join(", ")}`;

  async function cardImages() {
    const out = [];
    for (const c of ed.cards) {
      const src = c.file || (await (await fetch(img(ed.base, c.name))).blob());
      out.push(await toBase64(await webVersion(src, 1600)));
    }
    return out;
  }

  async function analyzeCards(btn) {
    const msg = $("ed-ai-msg");
    msg.className = "hint ai-msg";
    if (!ed.cards.length) return (msg.textContent = "먼저 스코어카드 사진을 추가해 주세요.");
    if (!claudeKey()) {
      msg.textContent = "Claude API 키가 아직 등록되지 않았습니다. 설정(⚙)에서 한 번 등록해 주세요.";
      openSettings();
      return;
    }
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = "읽는 중…";
    msg.textContent = `스코어카드 ${ed.cards.length}장을 Claude가 읽고 있습니다. 30초쯤 걸립니다.`;
    try {
      const images = await cardImages();
      const client = await claudeClient();
      const response = await client.beta.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "high", format: { type: "json_schema", schema: CARD_SCHEMA } },
        messages: [{
          role: "user",
          content: [
            ...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
            { type: "text", text: CARD_PROMPT(Object.keys(MEMBERS)) },
          ],
        }],
      });
      if (response.stop_reason === "refusal") throw new Error("Claude가 이 사진을 처리하지 않았습니다. 직접 입력해 주세요.");
      if (response.stop_reason === "max_tokens") throw new Error("응답이 너무 길어 잘렸습니다. 사진을 나눠서 다시 시도해 주세요.");
      const text = response.content.find((b) => b.type === "text")?.text;
      if (!text) throw new Error("결과를 받지 못했습니다. 다시 시도해 주세요.");
      const result = JSON.parse(text);
      const warns = applyCardResult(result);
      msg.className = "hint ai-msg ok";
      msg.textContent = `${result.players.length}명을 채웠습니다. 사진과 한 번 비교한 뒤 저장해 주세요.` + (warns.length ? `\n확인 필요: ${warns.join(" · ")}` : "");
    } catch (err) {
      msg.className = "hint ai-msg bad";
      msg.textContent =
        err.status === 401 ? "Claude API 키가 올바르지 않거나 만료되었습니다. ‘공용 저장 설정’에서 새 키를 등록해 주세요."
        : err.status === 429 ? "요청이 많아 잠시 막혔습니다. 1분 뒤 다시 시도해 주세요."
        : err.status === 400 && /credit/i.test(err.message) ? "Claude API 크레딧이 부족합니다. 콘솔에서 충전해 주세요."
        : err instanceof SyntaxError ? "결과를 해석하지 못했습니다. 다시 시도해 주세요."
        : `자동 입력 실패: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // Claude 결과를 폼에 채운다. 사람이 확인해야 할 점을 돌려준다.
  function applyCardResult(r) {
    const warns = [];
    const norm = (s) => String(s).replace(/\s+/g, "").toLowerCase();
    const matchNick = (name) =>
      Object.keys(MEMBERS).find((n) => norm(n) === norm(name) || norm(MEMBERS[n]) === norm(name)) ||
      [...body.querySelectorAll(".ed-player[data-nick]")].map((b) => b.dataset.nick).find((n) => norm(n) === norm(name)) ||
      name.trim();

    if (r.par.length === 18 && r.par.every((p) => p >= 3 && p <= 6)) {
      body.querySelectorAll('[data-f="par"]').forEach((el, i) => (el.value = r.par[i]));
      updateParTotal();
    } else warns.push("파");
    const courseEl = body.querySelector('[data-f="course"]');
    if (r.course && (!ed.base || !courseEl.value)) courseEl.value = r.course;

    for (const p of r.players) {
      const nick = matchNick(p.name);
      const box = findBox(nick) || addGuest(nick);
      selectBox(box);
      box.open = false;
      box.querySelector('[data-f="g"]').value = p.g_handi ?? "";
      const okScores = p.scores.length === 18 && p.scores.every((s) => s >= 1 && s <= 20);
      if (okScores) {
        setEntry(box, "holes");
        box.querySelectorAll('[data-f="s"]').forEach((el, i) => (el.value = p.scores[i]));
        if (sum(p.scores) !== p.total) {
          warns.push(`${nameOf(nick)} 합계 ${sum(p.scores)}≠${p.total}`);
          box.open = true;
        }
      } else {
        setEntry(box, "total");
        box.querySelector('[data-f="total"]').value = p.total;
        warns.push(`${nameOf(nick)} 홀별 타수를 못 읽어 총타만 입력`);
        box.open = true;
      }
      if (!(nick in MEMBERS)) warns.push(`${nick}: 멤버 이름과 달라 게스트로 추가`);
      updateTotal(box);
    }
    return warns;
  }

  function folderFor(date) {
    const base = date.slice(2).replace(/-/g, "");
    const used = new Set([...GAMES.map((g) => g.folder), ...Object.keys(edits)]);
    let f = base;
    for (let n = 2; used.has(f); n++) f = `${base}-${n}`;
    return f;
  }

  // 폼 → 게임 객체. 잘못된 칸이 있으면 그 칸으로 이동하고 null
  function readForm() {
    const fail = (msg, el) => {
      $("ed-err").textContent = msg;
      if (el) {
        const d = el.closest("details");
        if (d) d.open = true;
        el.focus();
      }
      return null;
    };
    const dateEl = body.querySelector('[data-f="date"]');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEl.value)) return fail("날짜를 입력해 주세요.", dateEl);

    const par = [];
    for (const el of body.querySelectorAll('[data-f="par"]')) {
      const v = Number(el.value);
      if (!Number.isInteger(v) || v < 3 || v > 6) return fail(`파 설정: ${Number(el.dataset.i) + 1}번 홀 파를 3~6으로 입력해 주세요.`, el);
      par.push(v);
    }

    const players = [];
    for (const box of body.querySelectorAll(".ed-player[data-nick]:not([hidden])")) {
      const nick = box.dataset.nick, who = nameOf(nick);
      const gEl = box.querySelector('[data-f="g"]'), hEl = box.querySelector('[data-f="h"]');
      for (const el of [gEl, hEl]) if (el.value !== "" && !Number.isFinite(Number(el.value))) return fail(`${who}: 핸디를 숫자로 입력해 주세요.`, el);
      const p = { nick, gHandi: gEl.value === "" ? null : Number(gEl.value), handi: hEl.value === "" ? null : Number(hEl.value), scores: null };
      if (box.dataset.entry === "holes") {
        p.scores = [];
        for (const el of box.querySelectorAll('[data-f="s"]')) {
          const v = Number(el.value);
          if (el.value === "" || !Number.isInteger(v) || v < 1 || v > 20) return fail(`${who}: ${Number(el.dataset.i) + 1}번 홀 타수를 입력해 주세요. (1~20)`, el);
          p.scores.push(v);
        }
      } else {
        const el = box.querySelector('[data-f="total"]'), v = Number(el.value);
        if (el.value === "" || !Number.isInteger(v) || v < 18 || v > 200) return fail(`${who}: 총타를 입력해 주세요.`, el);
        p.total = v;
      }
      players.push(p);
    }
    if (!players.length) return fail("참가자를 한 명 이상 선택해 주세요.", body.querySelector(".pick"));

    return {
      date: dateEl.value,
      course: val(body, "course"),
      venue: val(body, "venue"),
      rank: $("ed-rank").querySelector('[aria-pressed="true"]').dataset.rank,
      par,
      players,
    };
  }

  // 저장·삭제가 끝날 때까지 창의 다른 버튼을 막는다.
  // (삭제 중에 저장을 누르면 방금 지운 게임이 '기록 수정'으로 되살아났다)
  let working = false;
  async function exclusive(fn) {
    if (working) return;
    working = true;
    const btns = $("ed-form").querySelectorAll(".actions button, .sheet-head button");
    btns.forEach((b) => (b.disabled = true));
    try {
      await fn();
    } finally {
      working = false;
      btns.forEach((b) => (b.disabled = false));
    }
  }
  editor.addEventListener("cancel", (e) => working && e.preventDefault());

  $("ed-form").addEventListener("submit", (e) => {
    e.preventDefault();
    exclusive(() => submitEditor(e));
  });

  async function submitEditor(e) {
    $("ed-err").textContent = "";
    const form = readForm();
    if (!form) return;

    const base = ed.base;
    const folder = ed.folder || folderFor(form.date);
    const stamp = Date.now().toString(36);
    const images = []; // { path, blob }
    let ogBlob = null; // 공유 미리보기 이미지(og.jpg)
    const webPath = (name) => `games/${folder}/web/${name}`;

    // 사진 이름: 새 게임은 기본 이름, 기존 게임에서 바꾸거나 더하면 캐시에 걸리지 않게 새 이름
    let photo = base?.photo ?? null;
    let thumb = base?.thumb;
    const newCards = ed.cards.filter((c) => c.file);
    const hasPhotos = !!ed.photo || newCards.length > 0;
    if (hasPhotos && !gh.token) {
      return needSetting("공용 토큰이 아직 등록되지 않아 사진을 올릴 수 없습니다. 설정(⚙)에서 한 번 등록해 주세요.");
    }

    const btn = e.target.querySelector('[type="submit"]');
    const busy = (text) => { btn.disabled = true; btn.textContent = text; };
    const idle = () => { btn.disabled = false; btn.textContent = "저장"; };

    try {
      if (hasPhotos) {
        busy("사진 줄이는 중…");
        if (ed.photo) {
          photo = base?.photo ? `단체사진-${stamp}.jpg` : "단체사진.jpg";
          const t = base?.photo ? `thumb-${stamp}.jpg` : "thumb.jpg";
          thumb = t === "thumb.jpg" ? undefined : t;
          images.push({ path: webPath(photo), blob: await webVersion(ed.photo) });
          images.push({ path: webPath(t), blob: await squareThumb(ed.photo) });
          // 가장 최근 게임의 단체사진이면 공유 미리보기 이미지도 바꾼다
          if (!allGames().some((g) => g.folder !== folder && g.date > form.date)) ogBlob = await ogImage(ed.photo);
        }
        let n = 0;
        for (const c of ed.cards) {
          if (!c.file) continue;
          n++;
          c.name = base ? `스코어카드-${stamp}-${n}.jpg` : `스코어카드${n}.jpg`;
          images.push({ path: webPath(c.name), blob: await webVersion(c.file) });
        }
      }
    } catch (err) {
      idle();
      $("ed-err").textContent = err.message;
      return;
    }

    const game = {
      date: form.date,
      folder,
      course: form.course,
      venue: form.venue,
      photo,
      ...(thumb ? { thumb } : {}),
      scorecards: ed.cards.map((c) => c.name),
      par: form.par,
      players: form.players,
    };
    // 기존 게임은 원래 키 순서를 지켜야 '바뀐 것 없음'을 알아챌 수 있다
    const next = base ? Object.assign({ ...base }, game) : game;
    if (base && !thumb) delete next.thumb;
    // 기본값(핸디 적용 순위)이면 저장하지 않는다 → 기존 기록은 그대로 '바뀐 것 없음'
    if (form.rank === DEFAULT_MODE) delete next.rank;
    else next.rank = form.rank;

    const isNew = !base;
    delete modes[folder]; // 카드에서 잠깐 바꿔 본 순위 대신 새로 정한 기본 순위를 보여준다
    const label = `${isNew ? "기록 추가" : "기록 수정"}: ${folder}`;

    if (images.length) {
      // 사진이 있으면 커밋에 성공한 뒤에만 이 기기에 반영한다 (실패하면 없는 사진을 가리키게 되므로)
      try {
        busy(`올리는 중… (사진 ${images.length}장)`);
        const payload = [];
        for (const im of images) payload.push({ path: im.path, base64: await toBase64(im.blob) });
        if (ogBlob) payload.push({ path: "og.jpg", base64: await toBase64(ogBlob) });
        await pushChanges(label, { [folder]: next }, payload, ogBlob ? `${folder}-${stamp}` : null);
        for (const im of images) localSrc[`${folder}/${im.path.split("/").pop()}`] = URL.createObjectURL(im.blob);
      } catch (err) {
        idle();
        $("ed-err").textContent = "저장하지 못했습니다. " + netError(err);
        return;
      }
      idle();
      editor.close();
      render();
      flash(isNew ? "기록을 올렸습니다. 다른 사람 화면에는 1~2분 안에 보입니다." : "수정 내용을 올렸습니다.");
      return;
    }

    // 사진 변경 없음: 이 기기에 먼저 저장하고, 토큰이 있으면 공용 저장
    const wasSynced = !!synced[folder];
    edits[folder] = next;
    delete synced[folder];
    if (!wasSynced && base && same(next, original(folder))) {
      delete edits[folder];
      if (!pendingFolders().length) {
        saveEdits();
        render();
        editor.close();
        return flash("바뀐 내용이 없습니다.");
      }
    }
    saveEdits();
    render();

    if (gh.token && gh.repo && pendingFolders().length) {
      busy("공용 저장 중…");
      try {
        await pushChanges(label);
      } catch (err) {
        idle();
        render();
        $("ed-err").textContent = "이 기기에는 저장했지만 공용 저장에 실패했습니다. " + netError(err);
        return;
      }
      render();
    }
    idle();
    editor.close();
    flash(gh.token ? "저장했습니다." : "이 기기에만 저장했습니다. 공용 토큰이 등록되면 모두에게 보입니다.");
  }

  $("ed-reset").addEventListener("click", () => {
    if (!confirm("이 기기에서 수정한 내용을 지우고 원래 기록으로 되돌릴까요?")) return;
    delete edits[ed.folder];
    saveEdits();
    editor.close();
    render();
  });

  $("ed-delete").addEventListener("click", () => {
    if (working) return;
    const g = ed.base;
    if (!gh.token) return needSetting("공용 토큰이 아직 등록되지 않아 지울 수 없습니다. 설정(⚙)에서 한 번 등록해 주세요.");
    if (!confirm(`${g.date} 게임 기록을 지울까요?\n모두의 화면에서 사라집니다. (사진 파일은 저장소에 남습니다)`)) return;
    const btn = $("ed-delete");
    exclusive(async () => {
      btn.textContent = "지우는 중…";
      try {
        await pushChanges(`기록 삭제: ${g.folder}`, { [g.folder]: { folder: g.folder, deleted: true } });
      } catch (err) {
        $("ed-err").textContent = "지우지 못했습니다. " + netError(err);
        return;
      } finally {
        btn.textContent = "삭제";
      }
      editor.close();
      render();
      flash("기록을 지웠습니다. 다른 사람 화면에서는 1~2분 안에 사라집니다.");
    });
  });

  // ── 알림 ──
  let flashTimer;
  function flash(text) {
    const el = $("flash");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (el.hidden = true), 4000);
  }

  // ── 내보내기: 이 기기의 변경을 반영한 data.js ──
  document.addEventListener("click", (e) => {
    if (e.target.id !== "export") return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([buildDataJs(MEMBERS, allGames())], { type: "text/javascript" }));
    a.download = "data.js";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  render();
})();
