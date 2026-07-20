(() => {
  "use strict";

  const STORAGE_NAME = "officeSweeper.playerName";
  const STORAGE_LEADERBOARD = "officeSweeper.leaderboard";

  // Filled in by config.js (gitignored, not committed). If either value is
  // empty the game runs fully offline with a per-browser local leaderboard.
  const SUPABASE_URL = window.OFFICE_SWEEPER_CONFIG?.SUPABASE_URL || "";
  const SUPABASE_ANON_KEY = window.OFFICE_SWEEPER_CONFIG?.SUPABASE_ANON_KEY || "";
  const SUPABASE_ENABLED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

  const DIFFICULTIES = [
    { key: "intern",   label: "Intern",            rows: 8,  cols: 8,  teamLeads: 8,  multiplier: 1.0, timeLimit: 180, desc: "First day on the job. Easy does it." },
    { key: "junior",   label: "Junior Associate",  rows: 10, cols: 10, teamLeads: 15, multiplier: 1.4, timeLimit: 240, desc: "You know your way around the office now." },
    { key: "senior",   label: "Senior Associate",  rows: 13, cols: 13, teamLeads: 28, multiplier: 1.8, timeLimit: 300, desc: "More responsibility, more team leads lurking." },
    { key: "manager",  label: "Manager",           rows: 16, cols: 16, teamLeads: 45, multiplier: 2.3, timeLimit: 380, desc: "The whole floor is out to get you." },
    { key: "director", label: "Director",          rows: 16, cols: 24, teamLeads: 80, multiplier: 3.0, timeLimit: 460, desc: "Corner office or bust. Good luck." },
  ];

  const START_LIVES = 1;
  const STREAK_TARGET = 5;
  const STORAGE_MUTED = "officeSweeper.muted";

  // ---------- Sound engine (Web Audio API, no external assets) ----------
  const SFX = (() => {
    let ctx = null;
    let muted = localStorage.getItem(STORAGE_MUTED) === "1";

    function getCtx() {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === "suspended") ctx.resume();
      return ctx;
    }

    function tone({ freq, duration = 0.12, type = "sine", start = 0, volume = 0.18, glideTo = null }) {
      if (muted) return;
      const c = getCtx();
      const t0 = c.currentTime + start;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + duration);
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(volume, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    return {
      setMuted(v) {
        muted = v;
        localStorage.setItem(STORAGE_MUTED, v ? "1" : "0");
      },
      isMuted: () => muted,
      click() { tone({ freq: 320, duration: 0.06, type: "square", volume: 0.08 }); },
      reveal() { tone({ freq: 520, duration: 0.07, type: "triangle", volume: 0.12 }); },
      flag() { tone({ freq: 700, duration: 0.08, type: "square", glideTo: 420, volume: 0.1 }); },
      hit() {
        tone({ freq: 220, duration: 0.28, type: "sawtooth", glideTo: 80, volume: 0.22 });
        tone({ freq: 140, duration: 0.28, type: "square", glideTo: 60, volume: 0.12, start: 0.02 });
      },
      extraLife() {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ freq: f, duration: 0.14, type: "triangle", volume: 0.16, start: i * 0.08 }));
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone({ freq: f, duration: 0.22, type: "triangle", volume: 0.18, start: i * 0.11 }));
      },
      lose() {
        [392, 349.23, 311.13, 261.63].forEach((f, i) => tone({ freq: f, duration: 0.3, type: "sawtooth", volume: 0.16, start: i * 0.16 }));
      },
    };
  })();

  /** @type {{name:string, difficulty:object|null, rows:number, cols:number, cells:Array, firstClickDone:boolean,
   * lives:number, streak:number, revealedSafeCount:number, totalSafeCells:number,
   * flagsUsed:number, timeRemaining:number, timerInterval:number|null, gameOver:boolean, won:boolean, endReason:string|null, flagMode:boolean}} */
  let state = null;

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const views = {
    name: $("view-name"),
    difficulty: $("view-difficulty"),
    game: $("view-game"),
    leaderboard: $("view-leaderboard"),
  };

  function showView(name) {
    Object.values(views).forEach((v) => v.classList.remove("active"));
    views[name].classList.add("active");
    $("btn-leaderboard-nav").hidden = name === "leaderboard";
  }

  // ---------- Name entry ----------
  function initNameEntry() {
    const savedName = localStorage.getItem(STORAGE_NAME) || "";
    $("input-name").value = savedName;

    $("form-name").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("input-name").value.trim();
      if (!name) return;
      localStorage.setItem(STORAGE_NAME, name);
      state = state || {};
      state.name = name;
      $("greeting").textContent = `Welcome, ${name}. Pick your role for this shift.`;
      SFX.click();
      showView("difficulty");
    });

    $("btn-view-leaderboard-1").addEventListener("click", () => openLeaderboard());
  }

  // ---------- Difficulty select ----------
  function initDifficultySelect() {
    const grid = $("difficulty-grid");
    DIFFICULTIES.forEach((d, i) => {
      const card = document.createElement("div");
      card.className = "difficulty-card";
      card.style.setProperty("--card-index", String(i));
      card.innerHTML = `
        <span class="level-tag">Level ${i + 1} / ${DIFFICULTIES.length}</span>
        <h3>${d.label}</h3>
        <div class="meta">${d.rows}×${d.cols} floor · ${d.teamLeads} team leads · ⏱ ${formatTime(d.timeLimit)} · ×${d.multiplier} score</div>
        <p class="desc">${d.desc}</p>
      `;
      card.addEventListener("click", () => {
        SFX.click();
        startRound(d);
      });
      grid.appendChild(card);
    });
  }

  // ---------- Animation helpers ----------
  function pulse(el, className) {
    el.classList.remove("pulse-good", "pulse-bad");
    void el.offsetWidth; // force reflow so the animation restarts
    el.classList.add(className);
  }

  function shakeEl(el) {
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
  }

  function floatTextNear(el, text, kind) {
    const rect = el.getBoundingClientRect();
    const span = document.createElement("span");
    span.className = `float-text ${kind}`;
    span.textContent = text;
    span.style.left = `${rect.left + rect.width / 2}px`;
    span.style.top = `${rect.top}px`;
    document.body.appendChild(span);
    span.addEventListener("animationend", () => span.remove());
  }

  function spawnConfetti() {
    const layer = $("confetti-layer");
    layer.innerHTML = "";
    const colors = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#7c3aed", "#0d9488"];
    for (let i = 0; i < 60; i++) {
      const piece = document.createElement("div");
      piece.className = "confetti-piece";
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDuration = `${1 + Math.random() * 1.2}s`;
      piece.style.animationDelay = `${Math.random() * 0.4}s`;
      layer.appendChild(piece);
    }
  }

  // ---------- Board helpers ----------
  function neighborIndices(index, rows, cols) {
    const r = Math.floor(index / cols);
    const c = index % cols;
    const result = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
          result.push(nr * cols + nc);
        }
      }
    }
    return result;
  }

  function startRound(difficulty) {
    const rows = difficulty.rows;
    const cols = difficulty.cols;
    const cells = Array.from({ length: rows * cols }, () => ({
      teamLead: false,
      revealed: false,
      flagged: false,
      adjacent: 0,
    }));

    state = {
      name: state?.name || localStorage.getItem(STORAGE_NAME) || "Player",
      difficulty,
      rows,
      cols,
      cells,
      firstClickDone: false,
      lives: START_LIVES,
      streak: 0,
      bestStreak: 0,
      revealedSafeCount: 0,
      totalSafeCells: rows * cols - difficulty.teamLeads,
      flagsUsed: 0,
      flagHistory: [],
      timeRemaining: difficulty.timeLimit,
      timerInterval: null,
      gameOver: false,
      won: false,
      endReason: null,
      flagMode: false,
    };

    $("hud-name").textContent = state.name;
    $("hud-difficulty").textContent = difficulty.label;
    $("btn-flag-mode").classList.remove("active");
    $("btn-flag-mode").textContent = "🚩 Suspect Mode: OFF";
    updateUndoButton();

    buildBoardDOM();
    renderHUD();
    showView("game");
  }

  function buildBoardDOM() {
    const board = $("board");
    board.innerHTML = "";
    board.style.gridTemplateColumns = `repeat(${state.cols}, 30px)`;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.cells.length; i++) {
      const cellEl = document.createElement("div");
      cellEl.className = "cell";
      cellEl.dataset.index = String(i);
      cellEl.addEventListener("click", () => onCellClick(i));
      cellEl.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        toggleFlag(i);
      });
      frag.appendChild(cellEl);
    }
    board.appendChild(frag);
  }

  function onCellClick(index) {
    if (state.gameOver) return;
    const cell = state.cells[index];
    if (cell.flagged) return;

    if (state.flagMode) {
      toggleFlag(index);
      return;
    }
    if (cell.revealed) return;

    if (!state.firstClickDone) {
      placeTeamLeadsAvoiding(index);
      computeAdjacents();
      state.firstClickDone = true;
      startTimer();
    }

    const hitTeamLead = revealCell(index);
    if (!hitTeamLead) SFX.reveal();
    checkWin();
    renderHUD();
  }

  function placeTeamLeadsAvoiding(firstIndex) {
    const safeZone = new Set([firstIndex, ...neighborIndices(firstIndex, state.rows, state.cols)]);
    const candidates = [];
    for (let i = 0; i < state.cells.length; i++) {
      if (!safeZone.has(i)) candidates.push(i);
    }
    // Fisher-Yates shuffle of candidates, take first N as team leads
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const count = Math.min(state.difficulty.teamLeads, candidates.length);
    for (let k = 0; k < count; k++) {
      state.cells[candidates[k]].teamLead = true;
    }
  }

  function computeAdjacents() {
    for (let i = 0; i < state.cells.length; i++) {
      if (state.cells[i].teamLead) continue;
      const n = neighborIndices(i, state.rows, state.cols);
      state.cells[i].adjacent = n.filter((idx) => state.cells[idx].teamLead).length;
    }
  }

  function revealCell(index) {
    const cell = state.cells[index];
    if (cell.revealed || cell.flagged) return false;

    if (cell.teamLead) {
      cell.revealed = true;
      renderCell(index, { origin: true });
      loseLife();
      return true;
    }

    // BFS flood fill from this cell across zero-adjacent regions
    const queue = [index];
    const visited = new Set();
    let order = 0;
    while (queue.length) {
      const cur = queue.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const c = state.cells[cur];
      if (c.revealed || c.flagged || c.teamLead) continue;
      c.revealed = true;
      state.revealedSafeCount++;
      registerSafeReveal();
      renderCell(cur, { revealOrder: order++ });
      if (c.adjacent === 0) {
        for (const n of neighborIndices(cur, state.rows, state.cols)) {
          if (!state.cells[n].revealed && !state.cells[n].teamLead) queue.push(n);
        }
      }
    }
    return false;
  }

  function registerSafeReveal() {
    state.streak++;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
    if (state.streak > 0 && state.streak % STREAK_TARGET === 0) {
      pulse($("hud-streak"), "pulse-good");
      floatTextNear($("hud-streak"), `🔥 Streak x${state.streak}!`, "good");
      SFX.extraLife();
    }
  }

  function loseLife() {
    state.streak = 0;
    state.lives--;
    pulse($("hud-lives"), "pulse-bad");
    floatTextNear($("hud-lives"), "-1 Life", "bad");
    shakeEl($("board"));
    SFX.hit();
    if (state.lives <= 0) {
      state.gameOver = true;
      showFiredBanner(() => endRound(false, "caught"));
    }
  }

  function showFiredBanner(onDone) {
    const banner = $("fired-banner");
    banner.hidden = false;
    window.setTimeout(() => {
      banner.hidden = true;
      onDone();
    }, 1200);
  }

  function toggleFlag(index) {
    if (state.gameOver) return;
    const cell = state.cells[index];
    if (cell.revealed) return;
    state.flagHistory.push({ index, prevFlagged: cell.flagged });
    cell.flagged = !cell.flagged;
    state.flagsUsed += cell.flagged ? 1 : -1;
    SFX.flag();
    renderCell(index);
    renderHUD();
    updateUndoButton();
  }

  function undoFlag() {
    if (state.gameOver) return;
    const last = state.flagHistory.pop();
    if (!last) return;
    const cell = state.cells[last.index];
    cell.flagged = last.prevFlagged;
    state.flagsUsed += cell.flagged ? 1 : -1;
    SFX.flag();
    renderCell(last.index);
    renderHUD();
    updateUndoButton();
  }

  function updateUndoButton() {
    $("btn-undo-suspect").disabled = state.gameOver || state.flagHistory.length === 0;
  }

  function checkWin() {
    if (state.revealedSafeCount >= state.totalSafeCells) {
      endRound(true);
    }
  }

  function renderCell(index, opts = {}) {
    const cell = state.cells[index];
    const el = $("board").children[index];
    el.classList.remove("revealed", "flagged", "teamlead", "origin");
    el.removeAttribute("data-count");
    el.textContent = "";

    if (cell.flagged) {
      el.classList.add("flagged");
      el.textContent = "🚩";
      return;
    }
    if (!cell.revealed) return;

    if (typeof opts.revealOrder === "number") {
      el.style.setProperty("--reveal-delay", `${Math.min(opts.revealOrder, 40) * 12}ms`);
    }
    el.classList.add("revealed");
    if (cell.teamLead) {
      el.classList.add("teamlead");
      if (opts.origin) el.classList.add("origin");
      el.textContent = "🙅‍♀️";
    } else if (cell.adjacent > 0) {
      el.dataset.count = String(cell.adjacent);
      el.textContent = String(cell.adjacent);
    }
  }

  function formatTime(seconds) {
    const s = Math.max(0, Math.round(seconds));
    const m = Math.floor(s / 60);
    const rest = String(s % 60).padStart(2, "0");
    return `${m}:${rest}`;
  }

  function startTimer() {
    state.timerInterval = window.setInterval(() => {
      state.timeRemaining--;
      if (state.timeRemaining <= 0) {
        state.timeRemaining = 0;
        renderHUD();
        endRound(false, "timeout");
        return;
      }
      renderHUD();
    }, 1000);
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function renderHUD() {
    $("hud-lives").textContent = "❤".repeat(Math.max(state.lives, 0)) || "0";
    $("hud-streak").textContent = `${state.streak}`;
    $("hud-flags").textContent = `${state.flagsUsed} / ${state.difficulty.teamLeads}`;
    const timeEl = $("hud-time");
    timeEl.textContent = formatTime(state.timeRemaining);
    timeEl.classList.toggle("time-warning", state.timeRemaining <= 10 && !state.gameOver);
    $("hud-score").textContent = String(computeScore());
  }

  function computeScore() {
    if (!state.difficulty) return 0;
    const base = state.revealedSafeCount * 15;
    const timeBonus = Math.max(0, Math.round(state.timeRemaining * 2));
    const livesBonus = Math.max(state.lives, 0) * 300;
    const streakBonus = state.bestStreak * 20;
    const winBonus = state.won ? 1000 : 0;
    const raw = (base + timeBonus + livesBonus + streakBonus + winBonus) * state.difficulty.multiplier;
    return Math.max(0, Math.round(raw));
  }

  function endRound(won, reason = null) {
    state.gameOver = true;
    state.won = won;
    state.endReason = reason;
    stopTimer();
    updateUndoButton();

    if (won) {
      // reveal remaining team leads for satisfaction
      state.cells.forEach((c, i) => {
        if (c.teamLead && !c.revealed) {
          c.revealed = true;
          renderCell(i);
        }
      });
    }

    const score = computeScore();
    const timeUsed = state.difficulty.timeLimit - state.timeRemaining;
    saveScoreToLeaderboard({
      name: state.name,
      difficultyKey: state.difficulty.key,
      difficultyLabel: state.difficulty.label,
      won,
      score,
      timeSeconds: timeUsed,
      date: new Date().toISOString(),
    });

    showResultModal(won, score, timeUsed);
  }

  function showResultModal(won, score, timeUsed) {
    $("result-title").textContent = won ? "🎉 Promoted!" : state.endReason === "timeout" ? "⏰ Time's Up!" : "😱 Fired!";
    if (won) {
      $("result-subtitle").textContent = "You cleared the whole floor without getting caught by the boss too many times.";
    } else if (state.endReason === "timeout") {
      $("result-subtitle").textContent = "Shift's over and the floor isn't clear. Better pace yourself next time.";
    } else {
      $("result-subtitle").textContent = "The team leads finally cornered you. Better luck next shift.";
    }
    $("result-time").textContent = formatTime(timeUsed);
    $("result-lives").textContent = String(Math.max(state.lives, 0));
    $("result-streak").textContent = String(state.bestStreak);
    $("result-score").textContent = String(score);
    $("confetti-layer").innerHTML = "";
    $("modal-result").hidden = false;

    if (won) {
      SFX.win();
      spawnConfetti();
    } else {
      SFX.lose();
      shakeEl($("modal-result").querySelector(".modal-card"));
    }
  }

  // ---------- Leaderboard ----------
  function loadLocalLeaderboard() {
    try {
      const raw = localStorage.getItem(STORAGE_LEADERBOARD);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveLocalScore(entry) {
    const board = loadLocalLeaderboard();
    board.push(entry);
    localStorage.setItem(STORAGE_LEADERBOARD, JSON.stringify(board));
  }

  async function saveScoreToLeaderboard(entry) {
    if (SUPABASE_ENABLED) {
      try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/leaderboard`, {
          method: "POST",
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify({
            name: entry.name,
            difficulty_key: entry.difficultyKey,
            difficulty_label: entry.difficultyLabel,
            won: entry.won,
            score: entry.score,
            time_seconds: entry.timeSeconds,
          }),
        });
        if (!res.ok) throw new Error(`Supabase insert failed: ${res.status}`);
        return;
      } catch (err) {
        console.warn("Supabase save failed, saving locally instead.", err);
      }
    }
    saveLocalScore(entry);
  }

  async function fetchLeaderboardRows(filterKey) {
    if (SUPABASE_ENABLED) {
      try {
        let url = `${SUPABASE_URL}/rest/v1/leaderboard?select=*&order=score.desc&limit=200`;
        if (filterKey && filterKey !== "all") {
          url += `&difficulty_key=eq.${encodeURIComponent(filterKey)}`;
        }
        const res = await fetch(url, {
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        });
        if (!res.ok) throw new Error(`Supabase fetch failed: ${res.status}`);
        const rows = await res.json();
        return rows.map((r) => ({
          name: r.name,
          difficultyKey: r.difficulty_key,
          difficultyLabel: r.difficulty_label,
          won: r.won,
          score: r.score,
          timeSeconds: r.time_seconds,
          date: r.created_at,
        }));
      } catch (err) {
        console.warn("Supabase fetch failed, showing local leaderboard instead.", err);
      }
    }
    return loadLocalLeaderboard().filter((e) => !filterKey || filterKey === "all" || e.difficultyKey === filterKey);
  }

  function initLeaderboardFilter() {
    const select = $("filter-difficulty");
    DIFFICULTIES.forEach((d) => {
      const opt = document.createElement("option");
      opt.value = d.key;
      opt.textContent = d.label;
      select.appendChild(opt);
    });
    select.addEventListener("change", () => renderLeaderboard(select.value));
  }

  async function renderLeaderboard(filterKey = "all") {
    const tbody = $("leaderboard-body");
    tbody.innerHTML = `<tr><td colspan="7">Loading scores…</td></tr>`;
    const board = (await fetchLeaderboardRows(filterKey)).sort((a, b) => b.score - a.score);

    tbody.innerHTML = "";
    $("leaderboard-empty").hidden = board.length > 0;

    board.forEach((entry, i) => {
      const tr = document.createElement("tr");
      if (entry.won) tr.classList.add("highlight-win");
      const date = new Date(entry.date);
      tr.innerHTML = `
        <td>${i + 1}</td>
        <td>${escapeHtml(entry.name)}</td>
        <td>${escapeHtml(entry.difficultyLabel)}</td>
        <td>${entry.won ? "🎉 Promoted" : "😱 Fired"}</td>
        <td>${entry.score}</td>
        <td>${formatTime(entry.timeSeconds)}</td>
        <td>${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  function openLeaderboard() {
    renderLeaderboard($("filter-difficulty").value || "all");
    showView("leaderboard");
  }

  // ---------- Wiring ----------
  function initControls() {
    $("btn-restart").addEventListener("click", () => {
      SFX.click();
      if (state?.difficulty) startRound(state.difficulty);
    });
    $("btn-change-difficulty").addEventListener("click", () => {
      SFX.click();
      stopTimer();
      showView("difficulty");
    });
    $("btn-flag-mode").addEventListener("click", () => {
      state.flagMode = !state.flagMode;
      $("btn-flag-mode").classList.toggle("active", state.flagMode);
      $("btn-flag-mode").textContent = `🚩 Suspect Mode: ${state.flagMode ? "ON" : "OFF"}`;
    });
    $("btn-undo-suspect").addEventListener("click", () => {
      undoFlag();
    });

    $("btn-leaderboard-nav").addEventListener("click", () => openLeaderboard());
    $("btn-back-from-leaderboard").addEventListener("click", () => {
      showView(state?.difficulty ? "difficulty" : "name");
    });
    $("btn-clear-leaderboard").hidden = SUPABASE_ENABLED;
    $("btn-clear-leaderboard").addEventListener("click", () => {
      if (confirm("Clear all leaderboard scores? This cannot be undone.")) {
        localStorage.removeItem(STORAGE_LEADERBOARD);
        renderLeaderboard($("filter-difficulty").value || "all");
      }
    });

    $("btn-play-again").addEventListener("click", () => {
      $("modal-result").hidden = true;
      startRound(state.difficulty);
    });
    $("btn-modal-change-difficulty").addEventListener("click", () => {
      $("modal-result").hidden = true;
      showView("difficulty");
    });
    $("btn-modal-leaderboard").addEventListener("click", () => {
      $("modal-result").hidden = true;
      openLeaderboard();
    });

    $("btn-howto").addEventListener("click", () => {
      $("modal-howto").hidden = false;
    });
    $("btn-close-howto").addEventListener("click", () => {
      $("modal-howto").hidden = true;
    });

    $("btn-mute").addEventListener("click", () => {
      SFX.setMuted(!SFX.isMuted());
      updateMuteButton();
      if (!SFX.isMuted()) SFX.click();
    });
  }

  function updateMuteButton() {
    const btn = $("btn-mute");
    btn.textContent = SFX.isMuted() ? "🔇 Sound" : "🔊 Sound";
    btn.classList.toggle("active", !SFX.isMuted());
  }

  function init() {
    initNameEntry();
    initDifficultySelect();
    initLeaderboardFilter();
    initControls();
    updateMuteButton();
    showView("name");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
