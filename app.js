(() => {
  // 주의: 이 비밀번호는 페이지 소스에 그대로 보인다. 실수 방지용이지 보안 장치가 아니다.
  const EDIT_PASSWORD = "1324";
  const STORE_KEY = "golfbum-edits-v1";
  const DEFAULT_MODE = "handi";

  // 공용 저장: 수정하는 기기에 등록한 GitHub 토큰으로 저장소의 data.js를 커밋한다.
  // 토큰은 그 기기의 브라우저에만 저장되고 저장소에는 올라가지 않는다.
  const GITHUB_BRANCH = "main";
  const DATA_PATH = "data.js";
  const SYNC_KEY = "golfbum-synced-v1";
  const TOKEN_KEY = "golfbum-gh-token";
  const REPO_KEY = "golfbum-gh-repo";
  const SYNC_GRACE_MS = 10 * 60 * 1000;

  const DOW = ["일", "월", "화", "수", "목", "금", "토"];
  const $ = (id) => document.getElementById(id);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const signed = (n, digits = 0) => (n > 0 ? "+" : n < 0 ? "−" : digits ? "" : "E") + (n === 0 && !digits ? "" : Math.abs(n).toFixed(digits));
  const img = (g, file, thumb) =>
    `games/${g.folder}/web/${encodeURIComponent(thumb ? "thumb.jpg" : file.replace(/\.[^.]+$/, ".jpg"))}`;

  // ── 데이터: data.js 원본 위에 이 기기에서 수정한 내용을 덮어쓴다 ──
  const readStore = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
  let edits = readStore(STORE_KEY);
  let synced = readStore(SYNC_KEY); // folder → 공용 저장(커밋)에 성공한 시각
  const saveEdits = () => {
    localStorage.setItem(STORE_KEY, JSON.stringify(edits));
    localStorage.setItem(SYNC_KEY, JSON.stringify(synced));
  };
  const original = (folder) => GAMES.find((g) => g.folder === folder);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pendingFolders = () => Object.keys(edits).filter((f) => !synced[f]);

  // 공용 저장한 수정은 사이트에 반영되면(또는 충분히 지나면) 이 기기의 사본을 지운다
  for (const f of Object.keys(edits)) {
    const o = original(f);
    if (!o || same(edits[f], o) || (synced[f] && Date.now() - synced[f] > SYNC_GRACE_MS)) {
      delete edits[f];
      delete synced[f];
    }
  }
  saveEdits();

  // ── GitHub 공용 저장 ──
  function detectRepo() {
    const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
    if (!m) return "";
    return `${m[1]}/${location.pathname.split("/")[1] || m[1] + ".github.io"}`;
  }
  const gh = {
    get token() { return localStorage.getItem(TOKEN_KEY) || ""; },
    get repo() { return localStorage.getItem(REPO_KEY) || detectRepo(); },
  };
  const ghHeaders = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" });
  const ghError = (status) =>
    new Error(
      status === 401 ? "토큰이 올바르지 않거나 만료되었습니다."
      : status === 403 ? "이 토큰에는 저장소에 쓸 권한이 없습니다. (Contents: Read and write 필요)"
      : status === 404 ? "저장소나 data.js를 찾지 못했습니다. 저장소 이름과 토큰 권한을 확인해 주세요."
      : `GitHub 오류 (${status})`
    );
  const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
  const b64encode = (s) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(""));

  function buildDataJs(members, games) {
    const compact = (json) => json.replace(/\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]/g, (_, a) => `[${a.replace(/\s+/g, " ")}]`);
    return (
      "/* 골프범 정기 게임 기록 (페이지의 '수정' 기능으로 저장된 파일)\n" +
      " * course: 코스 / venue: 장소(실제로 모인 곳)\n" +
      " * gHandi: 스코어카드의 G핸디 / handi: 수동 핸디(없으면 null)\n" +
      " * 핸디 대비 = (타수 - 파) - 핸디\n */\n\n" +
      "// 닉네임 → 실명\nconst MEMBERS = " + JSON.stringify(members, null, 2) + ";\n\n" +
      "const GAMES = " + compact(JSON.stringify(games, null, 2)) + ";\n"
    );
  }

  // 저장소의 최신 data.js를 읽어, 이 기기에서 고친 게임만 바꿔 넣고 커밋한다.
  // (그 사이 다른 사람이 고친 다른 게임은 그대로 둔다)
  async function pushEdits() {
    const api = `https://api.github.com/repos/${gh.repo}/contents/${DATA_PATH}`;
    const headers = ghHeaders(gh.token);
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`${api}?ref=${GITHUB_BRANCH}`, { headers, cache: "no-store" });
      if (!r.ok) throw ghError(r.status);
      const cur = await r.json();
      const remote = new Function(b64decode(cur.content) + "\nreturn { MEMBERS, GAMES };")();
      const pending = pendingFolders();
      const games = remote.GAMES.map((g) => (pending.includes(g.folder) ? edits[g.folder] : g));
      const w = await fetch(api, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: `게임 기록 수정: ${pending.join(", ")}`,
          content: b64encode(buildDataJs(remote.MEMBERS, games)),
          sha: cur.sha,
          branch: GITHUB_BRANCH,
        }),
      });
      if (w.status === 409 && attempt === 0) continue; // 방금 누가 먼저 저장함 → 다시 읽어서 재시도
      if (!w.ok) throw ghError(w.status);
      for (const f of pending) synced[f] = Date.now();
      saveEdits();
      return;
    }
  }
  const allGames = () =>
    GAMES.map((g) => edits[g.folder] || g).sort((a, b) => b.date.localeCompare(a.date));

  const modes = {}; // 게임(folder)별 순위 기준

  // 같은 값은 공동 순위(T2)로 표시
  function rank(rows, key) {
    const sorted = [...rows].sort((a, b) => a[key] - b[key]);
    for (const r of sorted) {
      const pos = sorted.findIndex((x) => x[key] === r[key]) + 1;
      const tied = sorted.filter((x) => x[key] === r[key]).length > 1;
      r[key + "Rank"] = pos;
      r[key + "RankText"] = (tied ? "T" : "") + pos;
    }
  }

  function compute(g) {
    const par = sum(g.par);
    const rows = g.players.map((p) => {
      const total = sum(p.scores);
      const handi = p.handi ?? p.gHandi;
      return {
        ...p,
        name: MEMBERS[p.nick] || p.nick,
        total,
        toPar: total - par,
        handiUsed: handi,
        manual: p.handi != null,
        net: Math.round((total - par - handi) * 10) / 10, // 부동소수 오차 제거
      };
    });
    rank(rows, "total");
    rank(rows, "net");
    return rows;
  }

  function scoreCell(s, par) {
    const d = s - par;
    const cls = d <= -2 ? "eagle" : d === -1 ? "birdie" : d === 1 ? "bogey" : d >= 2 ? "double" : "";
    return `<span class="s ${cls}">${s}</span>`;
  }

  function holesTable(g, rows) {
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
    return `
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
      </div>`;
  }

  function gameCard(g) {
    const mode = modes[g.folder] || DEFAULT_MODE;
    const handiMode = mode === "handi";
    const key = handiMode ? "net" : "total";
    const rows = compute(g).sort((a, b) => a[key] - b[key] || a.total - b.total);
    const [y, m, d] = g.date.split("-").map(Number);
    const dow = DOW[new Date(y, m - 1, d).getDay()];
    const played = new Set(g.players.map((p) => p.nick));
    const absent = Object.entries(MEMBERS).filter(([nick]) => !played.has(nick)).map(([, name]) => name);

    const body = rows
      .map((r) => `<tr class="${r[key + "Rank"] === 1 ? "first" : ""}">
          <td class="rk">${r[key + "RankText"]}</td>
          <td class="l"><span class="name">${esc(r.name)}</span><span class="nick">${esc(r.nick)}</span></td>
          <td><span class="${handiMode ? "" : "key"}">${r.total}</span><span class="topar">${signed(r.toPar)}</span></td>
          <td class="dim">${signed(r.handiUsed, 1)}${r.manual ? '<span class="manual">수동</span>' : ""}</td>
          <td class="${handiMode ? "key" : ""} ${r.net < 0 ? "good" : r.net > 0 ? "bad" : ""}">${signed(r.net, 1)}</td>
        </tr>`)
      .join("");

    const chips = g.scorecards
      .map((_, i) => `<button type="button" class="chip" data-act="photo" data-idx="${i + 1}">스코어카드 ${g.scorecards.length > 1 ? i + 1 : ""}</button>`)
      .join("");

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
      <button type="button" class="thumb" data-act="photo" data-idx="0" aria-label="${g.date} 단체사진 크게 보기">
        <img src="${img(g, g.photo, true)}" alt="${g.date} 단체사진" loading="lazy">
      </button>
      <div class="board">
        <div class="seg" role="group" aria-label="순위 기준">
          <button type="button" data-act="mode" data-mode="handi" aria-pressed="${handiMode}">핸디 적용 순위</button>
          <button type="button" data-act="mode" data-mode="score" aria-pressed="${!handiMode}">점수 순위</button>
        </div>
        <table class="rank-table">
          <thead><tr><th class="rk">순위</th><th class="l">선수</th><th>타수</th><th>핸디</th><th>핸디 대비</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
        <details><summary>홀별 스코어</summary>${holesTable(g, rows)}</details>
        <div class="card-foot">${chips}<button type="button" class="chip edit" data-act="edit">수정</button></div>
        ${absent.length ? `<p class="note">불참 · ${absent.map(esc).join(", ")}</p>` : ""}
        ${!edits[g.folder] ? ""
          : synced[g.folder] ? '<p class="note"><b class="ok">공용 저장됨</b> · 다른 사람 화면에는 몇 분 안에 반영됩니다</p>'
          : '<p class="note"><b>이 기기에서만 수정됨</b> · 다른 사람 화면에는 아직 반영되지 않았습니다</p>'}
      </div>
    </article>`;
  }

  // ── 렌더 ──
  const root = $("games");

  function render() {
    const open = new Set([...root.querySelectorAll("details[open]")].map((d) => d.closest(".game").dataset.folder));
    root.innerHTML = allGames().map(gameCard).join("");
    root.querySelectorAll(".game").forEach((c) => (c.querySelector("details").open = open.has(c.dataset.folder)));

    const n = pendingFolders().length;
    const note = $("local-note");
    note.hidden = !n;
    note.innerHTML = n
      ? `이 기기에만 저장된 수정 ${n}건 · 수정 창의 '공용 저장 설정'에 토큰을 등록하고 다시 저장하면 모두에게 반영됩니다. (또는 <button type="button" class="link" id="export">data.js 내려받기</button>)`
      : "";
  }

  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const folder = t.closest(".game").dataset.folder;
    const g = allGames().find((x) => x.folder === folder);
    if (t.dataset.act === "mode") {
      modes[folder] = t.dataset.mode;
      render();
    } else if (t.dataset.act === "photo") {
      openLightbox(g, Number(t.dataset.idx));
    } else if (t.dataset.act === "edit") {
      requestEdit(folder);
    }
  });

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
    gallery = [g.photo, ...g.scorecards].map((f, i) => ({
      src: img(g, f),
      cap: `${g.date} · ${i === 0 ? "단체사진" : "스코어카드 " + i}`,
    }));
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

  // ── 비밀번호 ──
  const pw = $("pw");
  let unlocked = sessionStorage.getItem("golfbum-unlocked") === "1";
  let pendingFolder = null;

  function requestEdit(folder) {
    if (unlocked) return openEditor(folder);
    pendingFolder = folder;
    $("pw-input").value = "";
    $("pw-err").textContent = "";
    pw.showModal();
    $("pw-input").focus();
  }
  $("pw-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if ($("pw-input").value !== EDIT_PASSWORD) {
      $("pw-err").textContent = "비밀번호가 맞지 않습니다.";
      $("pw-input").select();
      return;
    }
    unlocked = true;
    sessionStorage.setItem("golfbum-unlocked", "1");
    pw.close();
    openEditor(pendingFolder);
  });

  // ── 게임 수정 ──
  const editor = $("editor");
  let editing = null;

  function openEditor(folder) {
    const g = allGames().find((x) => x.folder === folder);
    editing = folder;
    $("ed-err").textContent = "";
    $("ed-reset").hidden = !edits[folder] || !!synced[folder];
    const holeInputs = (p, pi, from) =>
      [...Array(9)].map((_, k) => {
        const i = from + k;
        return `<label>${i + 1}<input name="s-${pi}-${i}" type="number" inputmode="numeric" min="1" max="20" required value="${p.scores[i]}" aria-label="${esc(MEMBERS[p.nick] || p.nick)} ${i + 1}번 홀"></label>`;
      }).join("");

    $("ed-body").innerHTML = `
      <label class="f">날짜<input name="date" type="date" required value="${esc(g.date)}"></label>
      <div class="two">
        <label class="f">코스<input name="course" type="text" value="${esc(g.course)}"></label>
        <label class="f">장소<input name="venue" type="text" value="${esc(g.venue)}"></label>
      </div>
      <p class="ed-h">선수별 핸디 · 타수</p>
      ${g.players.map((p, pi) => `
        <details class="ed-player">
          <summary>${esc(MEMBERS[p.nick] || p.nick)} <span class="nick">${esc(p.nick)}</span><span class="tot" data-tot="${pi}">${sum(p.scores)}타</span></summary>
          <div class="in">
            <div class="two">
              <label class="f">G핸디<input name="g-${pi}" type="number" inputmode="decimal" step="0.1" required value="${p.gHandi}"></label>
              <label class="f">수동 핸디 (비우면 G핸디)<input name="h-${pi}" type="number" inputmode="decimal" step="0.1" value="${p.handi ?? ""}"></label>
            </div>
            <p class="hole-cap">전반 1–9</p><div class="hole-grid">${holeInputs(p, pi, 0)}</div>
            <p class="hole-cap">후반 10–18</p><div class="hole-grid">${holeInputs(p, pi, 9)}</div>
          </div>
        </details>`).join("")}
      <details class="ed-player gh-box" ${gh.token ? "" : "open"}>
        <summary>공용 저장 설정<span class="tot" id="gh-state"></span></summary>
        <div class="in">
          <p class="hint">GitHub 토큰을 등록한 기기에서 저장하면 모두에게 반영됩니다. 토큰은 이 기기에만 저장됩니다.</p>
          <label class="f">저장소 (소유자/이름)<input id="gh-repo" type="text" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="owner/golfbum" value="${esc(gh.repo)}"></label>
          <label class="f">GitHub 토큰<input id="gh-token" type="password" autocomplete="off" placeholder="${gh.token ? "등록됨 · 바꾸려면 새 토큰 입력" : "github_pat_…"}"></label>
          <div class="actions left">
            <button type="button" class="btn" data-gh="save">토큰 확인 후 등록</button>
            <button type="button" class="btn ghost" data-gh="clear" ${gh.token ? "" : "hidden"}>토큰 지우기</button>
          </div>
          <p class="err" id="gh-msg" role="status"></p>
        </div>
      </details>`;
    ghState();
    editor.showModal();
  }

  const ghState = () => ($("gh-state").textContent = gh.token ? "토큰 등록됨" : "토큰 없음 · 이 기기에만 저장");

  $("ed-body").addEventListener("click", async (e) => {
    const act = e.target.dataset?.gh;
    if (!act) return;
    const msg = $("gh-msg");
    msg.className = "err";
    if (act === "clear") {
      localStorage.removeItem(TOKEN_KEY);
      e.target.hidden = true;
      msg.textContent = "토큰을 지웠습니다.";
      return ghState();
    }
    const repo = $("gh-repo").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
    const token = $("gh-token").value.trim() || gh.token;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return (msg.textContent = "저장소를 '소유자/이름' 형식으로 입력해 주세요.");
    if (!token) return (msg.textContent = "토큰을 입력해 주세요.");
    msg.textContent = "확인 중…";
    try {
      // data.js를 읽을 수 있는지로 저장소·토큰을 확인한다 (쓰기 권한은 첫 저장 때 확인됨)
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/${DATA_PATH}?ref=${GITHUB_BRANCH}`, { headers: ghHeaders(token), cache: "no-store" });
      if (!r.ok) throw ghError(r.status);
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(REPO_KEY, repo);
      $("gh-token").value = "";
      msg.className = "err ok";
      msg.textContent = "등록했습니다. 이제 저장하면 모두에게 반영됩니다.";
      ghState();
    } catch (err) {
      msg.textContent = err instanceof TypeError ? "GitHub에 연결하지 못했습니다. 네트워크를 확인해 주세요." : err.message;
    }
  });

  $("ed-body").addEventListener("input", (e) => {
    const m = /^s-(\d+)-/.exec(e.target.name || "");
    if (!m) return;
    const total = sum([...$("ed-body").querySelectorAll(`input[name^="s-${m[1]}-"]`)].map((i) => Number(i.value) || 0));
    $("ed-body").querySelector(`[data-tot="${m[1]}"]`).textContent = total + "타";
  });

  $("ed-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("ed-err").textContent = "";
    const f = e.target.elements;
    const base = allGames().find((x) => x.folder === editing);
    const fail = (msg, el) => {
      $("ed-err").textContent = msg;
      if (el) { const d = el.closest("details"); if (d) d.open = true; el.focus(); }
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date.value)) return fail("날짜를 입력해 주세요.", f.date);

    const players = [];
    for (const [pi, p] of base.players.entries()) {
      const who = MEMBERS[p.nick] || p.nick;
      const gEl = f[`g-${pi}`], hEl = f[`h-${pi}`];
      if (gEl.value === "" || !Number.isFinite(Number(gEl.value))) return fail(`${who}: G핸디를 숫자로 입력해 주세요.`, gEl);
      if (hEl.value !== "" && !Number.isFinite(Number(hEl.value))) return fail(`${who}: 수동 핸디를 숫자로 입력해 주세요.`, hEl);
      const scores = [];
      for (let i = 0; i < 18; i++) {
        const el = f[`s-${pi}-${i}`];
        const v = Number(el.value);
        if (!Number.isInteger(v) || v < 1 || v > 20) return fail(`${who}: ${i + 1}번 홀 타수를 1~20 사이 숫자로 입력해 주세요.`, el);
        scores.push(v);
      }
      players.push({ ...p, gHandi: Number(gEl.value), handi: hEl.value === "" ? null : Number(hEl.value), scores });
    }

    edits[editing] = { ...base, date: f.date.value, course: f.course.value.trim(), venue: f.venue.value.trim(), players };
    const wasSynced = !!synced[editing];
    delete synced[editing];
    // 원본과 같아졌으면 수정 기록을 남기지 않는다 (이미 공용 저장한 적이 있으면 되돌린 것도 다시 올려야 한다)
    if (!wasSynced && same(edits[editing], original(editing))) delete edits[editing];
    saveEdits();
    render();

    if (gh.token && gh.repo && pendingFolders().length) {
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = "공용 저장 중…";
      try {
        await pushEdits();
      } catch (err) {
        $("ed-err").textContent =
          "이 기기에는 저장했지만 공용 저장에 실패했습니다. " +
          (err instanceof TypeError ? "네트워크를 확인하고 다시 저장해 주세요." : err.message);
        return;
      } finally {
        btn.disabled = false;
        btn.textContent = "저장";
        render();
      }
    }
    editor.close();
  });

  $("ed-reset").addEventListener("click", () => {
    if (!confirm("이 기기에서 수정한 내용을 지우고 원래 기록으로 되돌릴까요?")) return;
    delete edits[editing];
    saveEdits();
    editor.close();
    render();
  });

  // ── 내보내기: 수정 내용을 반영한 data.js ──
  document.addEventListener("click", (e) => {
    if (e.target.id !== "export") return;
    const text = buildDataJs(MEMBERS, allGames());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
    a.download = "data.js";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  render();
})();
