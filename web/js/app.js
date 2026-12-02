import {
  AVATAR_META,
  REACTION_STICKERS,
  renderAvatarSvg,
  renderCrownSvg,
  renderFrogStickerSvg,
  renderLogoSvg,
  renderPencilBadgeSvg,
} from "./art.js";
import { BRUSH_COLORS, BRUSH_SIZES, DoodleCanvas } from "./canvas.js";
import { sound } from "./sound.js";

const AVATAR_KEYS = Object.keys(AVATAR_META);

const state = {
  screen: "landing", // landing | setup | lobby | gameplay | final_results
  ws: null,
  connected: false,
  serverClockOffsetMs: 0,
  lanUrlBase: window.location.origin,

  playerId: null,
  roomCode: null,
  sessionToken: null,
  room: null,

  // Setup form state
  username: localStorage.getItem("doodle_username") || "",
  avatar: localStorage.getItem("doodle_avatar") || "cat",
  joinCode: new URLSearchParams(window.location.search).get("room")?.toUpperCase() || "",
  setupError: "",

  // Active gameplay helpers
  canvasController: null,
  renderedTurnKey: null,
  renderedPhase: null,
  selectedColor: BRUSH_COLORS[0].hex,
  selectedSize: 6,
  selectedTool: "pen",
  canUndo: false,
  canRedo: false,
  bouncingPlayers: new Set(),
  lastCelebratedFinalKey: null,
  lastPlayedPhaseKey: null,
};

const appEl = document.getElementById("app");
const modalRoot = document.getElementById("modal-root");
const toastContainer = document.getElementById("toast-container");
const floatingEffects = document.getElementById("floating-effects");
const connBadge = document.getElementById("conn-badge");
const connLabel = document.getElementById("conn-label");
const soundBtn = document.getElementById("sound-toggle-btn");
const soundIcon = document.getElementById("sound-icon");
const brandHomeBtn = document.getElementById("brand-home-btn");

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg, duration = 2600) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, duration);
}

function updateSoundBtn() {
  soundIcon.textContent = sound.enabled ? "🔊" : "🔇";
}

soundBtn.addEventListener("click", () => {
  sound.toggle();
  updateSoundBtn();
});

brandHomeBtn.addEventListener("click", () => {
  sound.playClick();
  if (state.roomCode) {
    if (confirm("Leave the current doodle room and return to the homepage?")) {
      sendWs({ type: "leave_room" });
      clearSession();
      state.screen = "landing";
      render();
    }
  } else {
    state.screen = "landing";
    render();
  }
});

// Fetch LAN info so host can share Wi-Fi invite links effortlessly
fetch("/api/server-info")
  .then((r) => r.json())
  .then((info) => {
    if (info?.lan_ip && window.location.hostname === "localhost") {
      state.lanUrlBase = `${window.location.protocol}//${info.lan_ip}:${info.port}`;
    } else {
      state.lanUrlBase = window.location.origin;
    }
  })
  .catch(() => {});

function saveSession(roomCode, playerId, token) {
  state.roomCode = roomCode;
  state.playerId = playerId;
  state.sessionToken = token;
  sessionStorage.setItem("doodle_session", JSON.stringify({ roomCode, playerId, token }));
}

function clearSession() {
  state.roomCode = null;
  state.playerId = null;
  state.sessionToken = null;
  state.room = null;
  destroyCanvas();
  sessionStorage.removeItem("doodle_session");
}

function destroyCanvas() {
  if (state.canvasController) {
    state.canvasController.destroy();
    state.canvasController = null;
  }
  state.renderedTurnKey = null;
  state.renderedPhase = null;
}

function connectWebSocket(onOpenCallback) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    if (onOpenCallback) onOpenCallback();
    return;
  }
  if (state.ws && state.ws.readyState === WebSocket.CONNECTING) {
    if (onOpenCallback) {
      state.ws.addEventListener("open", onOpenCallback, { once: true });
    }
    return;
  }

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  state.ws = ws;

  connBadge.classList.remove("hidden");
  connBadge.classList.add("reconnecting");
  connLabel.textContent = "Connecting...";

  ws.addEventListener("open", () => {
    state.connected = true;
    connBadge.classList.remove("reconnecting");
    connLabel.textContent = "Connected";
    if (onOpenCallback) onOpenCallback();
  });

  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  });

  ws.addEventListener("close", () => {
    state.connected = false;
    connBadge.classList.add("reconnecting");
    connLabel.textContent = "Reconnecting...";
    if (state.roomCode && state.sessionToken) {
      setTimeout(() => {
        connectWebSocket(() => {
          sendWs({
            type: "reconnect",
            room_code: state.roomCode,
            session_token: state.sessionToken,
          });
        });
      }, 1400);
    }
  });
}

function sendWs(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
  } else {
    connectWebSocket(() => {
      state.ws.send(JSON.stringify(payload));
    });
  }
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case "session_established": {
      saveSession(msg.room_code, msg.player_id, msg.session_token);
      state.setupError = "";
      break;
    }
    case "reconnect_failed": {
      clearSession();
      state.screen = state.joinCode ? "setup" : "landing";
      showToast(msg.message || "Could not rejoin previous room.");
      render();
      break;
    }
    case "error": {
      state.setupError = msg.message || "Oops! Something went wrong.";
      showToast(state.setupError);
      if (state.screen === "setup") render();
      break;
    }
    case "room_state": {
      const prevPhase = state.room?.turn?.phase;
      const prevTurnKey = getTurnKey(state.room?.turn);
      state.room = msg.room;
      state.playerId = msg.you.player_id;
      if (msg.room.turn?.server_now) {
        state.serverClockOffsetMs = msg.room.turn.server_now * 1000 - Date.now();
      }

      if (msg.room.status === "lobby") {
        destroyCanvas();
        state.screen = "lobby";
        render();
      } else if (msg.room.status === "playing") {
        state.screen = "gameplay";
        const newTurnKey = getTurnKey(msg.room.turn);
        const newPhase = msg.room.turn?.phase;

        if (newPhase && newTurnKey !== state.lastPlayedPhaseKey) {
          state.lastPlayedPhaseKey = newTurnKey;
          sound.playRoundTransition();
        }

        // Only full-render gameplay shell if turn/phase changed or canvas isn't mounted yet
        if (!state.canvasController || prevTurnKey !== newTurnKey || prevPhase !== newPhase) {
          render();
        } else {
          patchGameplayState();
        }
      } else if (msg.room.status === "final_results") {
        destroyCanvas();
        state.screen = "final_results";
        render();
        const finalKey = `${msg.room.code}-${msg.room.current_round}-${msg.room.final_results?.total_correct_guesses}`;
        if (state.lastCelebratedFinalKey !== finalKey) {
          state.lastCelebratedFinalKey = finalKey;
          sound.playCelebration();
          launchConfetti();
        }
      }
      break;
    }
    case "draw_event": {
      if (state.canvasController) {
        state.canvasController.applyRemoteEvent(msg);
        if (msg.action === "replace_strokes") {
          state.canUndo = Boolean(msg.can_undo);
          state.canRedo = Boolean(msg.can_redo);
          updateUndoRedoButtons();
        }
      }
      break;
    }
    case "word_hint": {
      if (state.room?.turn && state.room.turn.drawer_id !== state.playerId) {
        state.room.turn.masked_word = msg.masked_word;
        const el = document.getElementById("hud-word-display");
        if (el) el.textContent = msg.masked_word;
      }
      break;
    }
    case "chat_message": {
      if (!state.room) break;
      state.room.chat_history.push(msg.entry);
      appendChatEntry(msg.entry);
      if (msg.entry.funny_frog) {
        sound.playFrogBoop();
        showFloatingFrog();
      }
      break;
    }
    case "player_guessed": {
      if (!state.room) break;
      state.room.players = msg.players;
      if (state.room.turn) {
        state.room.turn.guessed_player_ids = msg.guessed_player_ids;
        if (msg.entry.player_id === state.playerId) {
          state.room.turn.has_guessed = true;
        }
      }
      state.room.chat_history.push(msg.entry);
      appendChatEntry(msg.entry);
      state.bouncingPlayers.add(msg.entry.player_id);
      setTimeout(() => {
        state.bouncingPlayers.delete(msg.entry.player_id);
        renderScoreboardOnly();
      }, 750);
      renderScoreboardOnly();
      patchChatInputState();
      sound.playCorrect();
      break;
    }
    case "reaction": {
      sound.playSticker();
      spawnFloatingReaction(msg.sticker, msg.username);
      break;
    }
  }
}

function getTurnKey(turn) {
  if (!turn) return "none";
  return `${turn.round_number}-${turn.turn_index}-${turn.drawer_id}-${turn.phase}`;
}

// --- Floating stickers & confetti ---
function spawnFloatingReaction(stickerKey, username) {
  const meta = REACTION_STICKERS[stickerKey];
  if (!meta) return;
  const el = document.createElement("div");
  el.className = "floating-sticker";
  el.style.left = `${14 + Math.random() * 72}%`;
  el.innerHTML = `<span>${meta.emoji}</span><span class="floating-sticker-name">${escapeHtml(username)}</span>`;
  floatingEffects.appendChild(el);
  setTimeout(() => el.remove(), 2150);
}

function showFloatingFrog() {
  const el = document.createElement("div");
  el.className = "floating-sticker";
  el.style.left = `${22 + Math.random() * 56}%`;
  el.innerHTML = `${renderFrogStickerSvg(48)}<span class="floating-sticker-name">ribbit?!</span>`;
  floatingEffects.appendChild(el);
  setTimeout(() => el.remove(), 2150);
}

function launchConfetti() {
  const colors = ["#F2A8BD", "#C9B8EE", "#A8CBA6", "#F6DC78", "#F9C9A7"];
  for (let i = 0; i < 48; i++) {
    const dot = document.createElement("div");
    dot.className = "confetti-dot";
    dot.style.left = `${Math.random() * 100}%`;
    dot.style.background = colors[i % colors.length];
    dot.style.animationDelay = `${Math.random() * 1.1}s`;
    dot.style.animationDuration = `${2.4 + Math.random() * 1.4}s`;
    floatingEffects.appendChild(dot);
    setTimeout(() => dot.remove(), 4200);
  }
}

// --- Modal: How to Play ---
function openHowToPlayModal() {
  sound.playClick();
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="howto-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="howto-title">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:14px;">
          <h2 id="howto-title">How to Play Doodle Doodle!</h2>
          <button class="btn btn-ghost btn-sm" id="close-howto-btn">Close</button>
        </div>
        <div style="display:flex; flex-direction:column; gap:12px; font-size:0.95rem; line-height:1.5;">
          <div class="mini-feature" style="background:#FFF5F7; border-color:var(--pink-border);">
            <h3>1. Gather Your Buddies</h3>
            <p>Create a private room and share the 6-letter code or link with 3 to 8 friends. Pick a cute doodle avatar!</p>
          </div>
          <div class="mini-feature" style="background:#F7F2FD; border-color:var(--lavender-border);">
            <h3>2. Pick &amp; Sketch</h3>
            <p>Each turn, one artist chooses from 4 secret words and brings it to life on the cozy canvas before the timer runs out.</p>
          </div>
          <div class="mini-feature" style="background:#F3FAF3; border-color:var(--sage-border);">
            <h3>3. Guess Fast for Big Points</h3>
            <p>Type your guesses in chat! Faster correct guesses earn <strong>100, 80, 60, 40, 20...</strong> points. The artist earns <strong>20 pts per guesser</strong> — unless nobody guesses or everyone guesses too easily (0 pts)!</p>
          </div>
        </div>
      </div>
    </div>
  `;
  document.getElementById("close-howto-btn").onclick = closeModal;
  document.getElementById("howto-backdrop").onclick = (e) => {
    if (e.target.id === "howto-backdrop") closeModal();
  };
}

function closeModal() {
  modalRoot.innerHTML = "";
}

// --- Screen 1: Welcome / Landing ---
function renderLanding() {
  appEl.innerHTML = `
    <section class="landing-wrap">
      <div class="card hero-card">
        <div class="hero-badges">
          <span class="sticker-tag pink">🎨 Digital Sketchbook</span>
          <span class="sticker-tag lav">✨ Real-time Multiplayer</span>
          <span class="sticker-tag sage">🐸 Cozy Party Chaos</span>
        </div>

        <div class="hero-logo-row">
          ${renderLogoSvg(86)}
          <h1 class="hero-title">Doodle Doodle!</h1>
        </div>

        <p class="hero-tagline">A little drawing, a little guessing, a whole lot of chaos.</p>

        <div class="hero-actions">
          <button id="play-now-btn" class="btn btn-primary btn-lg">✏️ Play Now</button>
          <button id="how-to-play-btn" class="btn btn-secondary btn-lg">📖 How to Play</button>
        </div>

        <div class="feature-strip">
          <div class="mini-feature">
            <h3>🖌️ Live Sketch Sync</h3>
            <p>Every brushstroke, undo, and pastel color glides across everyone's screen in real time — on mouse, touch, or stylus.</p>
          </div>
          <div class="mini-feature">
            <h3>🤫 Secret Word Picks</h3>
            <p>Choose from 4 random words each turn while guessers only see blank letter tiles and cheerful reactions.</p>
          </div>
          <div class="mini-feature">
            <h3>🏆 Pastel Podiums</h3>
            <p>Speedy detectives score higher, artists aim for the sweet spot, and every game crowns silly superlatives.</p>
          </div>
        </div>
      </div>
    </section>
  `;

  document.getElementById("play-now-btn").onclick = () => {
    sound.playClick();
    state.setupError = "";
    state.screen = "setup";
    render();
  };
  document.getElementById("how-to-play-btn").onclick = openHowToPlayModal;
}

// --- Screen 2: Create or Join Room ---
function renderSetup() {
  appEl.innerHTML = `
    <section class="room-setup-wrap">
      <div class="setup-header">
        <div>
          <h1 style="font-size:2rem;">Grab a Pencil &amp; Join a Table</h1>
          <p style="margin:4px 0 0; color:var(--ink-soft); font-weight:700;">Pick your sticker buddy, choose a nickname, then start or join a private room.</p>
        </div>
        <button id="back-landing-btn" class="btn btn-ghost btn-sm">← Back</button>
      </div>

      ${state.setupError ? `<div class="error-banner" role="alert">${escapeHtml(state.setupError)}</div>` : ""}

      <div class="setup-grid">
        <div class="card card-pastel-butter">
          <h2 style="font-size:1.35rem; margin-bottom:14px;">Your Doodle Identity</h2>
          <label class="field-label" for="username-input">Nickname (2–18 characters)</label>
          <input id="username-input" class="input" maxlength="18" placeholder="e.g. MochiArtist" value="${escapeHtml(state.username)}" autocomplete="off" />

          <div style="margin-top:16px;">
            <span class="field-label">Pick Your Avatar (${escapeHtml(AVATAR_META[state.avatar]?.label || "Cat")})</span>
            <div class="avatar-grid" id="avatar-picker">
              ${AVATAR_KEYS.map(
                (key) => `
                  <button type="button" class="avatar-choice ${state.avatar === key ? "selected" : ""}" data-avatar="${key}" title="${escapeHtml(AVATAR_META[key].label)}">
                    ${renderAvatarSvg(key, 42)}
                  </button>
                `
              ).join("")}
            </div>
          </div>
        </div>

        <div class="mode-cards">
          <div class="card card-pastel-pink">
            <h2 style="font-size:1.35rem; margin-bottom:6px;">Create a New Room</h2>
            <p style="margin:0 0 14px; color:var(--ink-soft); font-size:0.92rem; font-weight:700;">
              Become the room host, customize rounds &amp; timers, and invite friends with a shareable link.
            </p>
            <button id="create-room-btn" class="btn btn-primary" style="width:100%;">✨ Create Private Room</button>
          </div>

          <div class="card card-pastel-lavender">
            <h2 style="font-size:1.35rem; margin-bottom:6px;">Join an Existing Room</h2>
            <p style="margin:0 0 12px; color:var(--ink-soft); font-size:0.92rem; font-weight:700;">
              Got a 6-character code from a friend? Pop it in below!
            </p>
            <label class="field-label" for="room-code-input">Room Code</label>
            <div style="display:flex; gap:10px; align-items:stretch;">
              <input id="room-code-input" class="input code-input" maxlength="8" placeholder="ABC123" value="${escapeHtml(state.joinCode)}" autocomplete="off" />
              <button id="join-room-btn" class="btn btn-secondary" style="white-space:nowrap;">Join →</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;

  document.getElementById("back-landing-btn").onclick = () => {
    sound.playClick();
    state.screen = "landing";
    render();
  };

  const nameInput = document.getElementById("username-input");
  nameInput.addEventListener("input", (e) => {
    state.username = e.target.value;
    localStorage.setItem("doodle_username", state.username);
  });

  const codeInput = document.getElementById("room-code-input");
  codeInput.addEventListener("input", (e) => {
    state.joinCode = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    e.target.value = state.joinCode;
  });

  document.getElementById("avatar-picker").addEventListener("click", (e) => {
    const btn = e.target.closest(".avatar-choice");
    if (!btn) return;
    sound.playClick();
    state.avatar = btn.dataset.avatar;
    localStorage.setItem("doodle_avatar", state.avatar);
    renderSetup();
  });

  document.getElementById("create-room-btn").onclick = () => {
    sound.playClick();
    state.setupError = "";
    const uname = nameInput.value.trim();
    if (uname.length < 2) {
      state.setupError = "Please enter a nickname of at least 2 characters.";
      renderSetup();
      return;
    }
    sendWs({ type: "create_room", username: uname, avatar: state.avatar });
  };

  const doJoin = () => {
    sound.playClick();
    state.setupError = "";
    const uname = nameInput.value.trim();
    const code = codeInput.value.trim().toUpperCase();
    if (uname.length < 2) {
      state.setupError = "Please enter a nickname of at least 2 characters.";
      renderSetup();
      return;
    }
    if (code.length < 4) {
      state.setupError = "Please enter a valid room code.";
      renderSetup();
      return;
    }
    sendWs({ type: "join_room", room_code: code, username: uname, avatar: state.avatar });
  };

  document.getElementById("join-room-btn").onclick = doJoin;
  codeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doJoin();
  });
}

// --- Screen 3: Multiplayer Lobby ---
function renderLobby() {
  const room = state.room;
  if (!room) return;
  const isHost = room.host_player_id === state.playerId;
  const you = room.players.find((p) => p.id === state.playerId);
  const connectedPlayers = room.players.filter((p) => p.is_connected);
  const s = room.settings;
  const inviteLink = `${state.lanUrlBase}/?room=${room.code}`;
  const canStart = connectedPlayers.length >= s.min_players;

  appEl.innerHTML = `
    <section class="lobby-wrap">
      <div class="card lobby-banner">
        <div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 style="font-size:1.9rem;">Waiting for your doodle buddies...</h1>
            <span class="sticker-tag sage">${connectedPlayers.length} / ${s.max_players} connected</span>
          </div>
          <p style="margin:6px 0 0; color:var(--ink-soft); font-weight:700;">
            ${canStart ? "Everyone's cozy! Host can start whenever ready." : `Need at least ${s.min_players} players to start the sketchbook party.`}
          </p>
        </div>
        <div class="room-code-pill">
          <div>
            <div style="font-size:0.72rem; font-weight:800; color:var(--ink-soft); text-transform:uppercase;">Room Code</div>
            <div class="room-code-text">${escapeHtml(room.code)}</div>
          </div>
          <button id="copy-code-btn" class="btn btn-ghost btn-sm">Copy</button>
        </div>
      </div>

      <div class="lobby-grid">
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
            <h2 style="font-size:1.35rem;">Players in Room</h2>
            <button id="leave-lobby-btn" class="btn btn-ghost btn-sm">Leave Room</button>
          </div>

          <div class="player-lobby-list">
            ${room.players
              .map(
                (p) => `
                <div class="lobby-player-card ${p.id === state.playerId ? "is-you" : ""}">
                  ${renderAvatarSvg(p.avatar, 44)}
                  <div class="lobby-player-meta">
                    <div class="lobby-player-name">${escapeHtml(p.username)} ${p.id === state.playerId ? "(You)" : ""}</div>
                    <div class="badge-row">
                      ${p.is_host ? `<span class="mini-pill host">👑 Host</span>` : ""}
                      ${!p.is_connected ? `<span class="mini-pill offline">Away</span>` : p.is_ready ? `<span class="mini-pill ready">✓ Ready</span>` : `<span class="mini-pill">Getting comfy</span>`}
                    </div>
                  </div>
                </div>
              `
              )
              .join("")}
          </div>

          <div style="display:flex; gap:12px; flex-wrap:wrap;">
            <button id="toggle-ready-btn" class="btn ${you?.is_ready ? "btn-sage" : "btn-butter"}">
              ${you?.is_ready ? "✓ Ready!" : "✋ Mark Ready"}
            </button>
            ${
              isHost
                ? `<button id="start-game-btn" class="btn btn-primary" ${canStart ? "" : "disabled"} title="${canStart ? "Start the game!" : `Need at least ${s.min_players} players`}">🎨 Start Game</button>`
                : ""
            }
          </div>

          <div class="invite-box">
            <div class="field-label" style="margin-bottom:4px;">Share Invitation Link</div>
            <div class="invite-url">${escapeHtml(inviteLink)}</div>
            <button id="copy-link-btn" class="btn btn-secondary btn-sm">🔗 Copy Invite Link</button>
          </div>
        </div>

        <div class="card card-pastel-lavender">
          <h2 style="font-size:1.35rem;">Sketchbook Rules</h2>
          <p style="margin:4px 0 0; color:var(--ink-soft); font-size:0.88rem; font-weight:700;">
            ${isHost ? "As room host, customize the game before starting." : "Host controls the game settings."}
          </p>

          <div class="settings-grid">
            <div>
              <label class="field-label" for="set-rounds">Rounds</label>
              <select id="set-rounds" class="select" ${isHost ? "" : "disabled"}>
                ${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${s.rounds === n ? "selected" : ""}>${n} Round${n > 1 ? "s" : ""}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="field-label" for="set-time">Drawing Time</label>
              <select id="set-time" class="select" ${isHost ? "" : "disabled"}>
                ${[30, 45, 60, 75, 90, 120].map((t) => `<option value="${t}" ${s.draw_time === t ? "selected" : ""}>${t} seconds</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="field-label" for="set-diff">Word Difficulty</label>
              <select id="set-diff" class="select" ${isHost ? "" : "disabled"}>
                ${["mixed", "easy", "medium", "hard"]
                  .map((d) => `<option value="${d}" ${s.difficulty === d ? "selected" : ""}>${d[0].toUpperCase() + d.slice(1)}</option>`)
                  .join("")}
              </select>
            </div>
            <div>
              <label class="field-label" for="set-max">Max Players</label>
              <select id="set-max" class="select" ${isHost ? "" : "disabled"}>
                ${[3, 4, 5, 6, 8, 10, 12].map((m) => `<option value="${m}" ${s.max_players === m ? "selected" : ""}>Up to ${m}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="field-label" for="set-min">Min Players to Start</label>
              <select id="set-min" class="select" ${isHost ? "" : "disabled"}>
                ${[2, 3, 4, 5].map((m) => `<option value="${m}" ${s.min_players === m ? "selected" : ""}>${m} Players${m === 3 ? " (Default)" : ""}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="field-label" for="set-base-pts">1st Guesser Points</label>
              <select id="set-base-pts" class="select" ${isHost ? "" : "disabled"}>
                ${[100, 120, 140, 160].map((p) => `<option value="${p}" ${s.guesser_base_points === p ? "selected" : ""}>${p} pts (-${s.guesser_step_points}/pos)</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="mini-feature" style="background:rgba(255,253,248,0.85);">
            <h3>Scoring Reminder</h3>
            <p>Guessers earn <strong>${s.guesser_base_points}, ${Math.max(s.guesser_min_points, s.guesser_base_points - s.guesser_step_points)}, ${Math.max(s.guesser_min_points, s.guesser_base_points - 2 * s.guesser_step_points)}...</strong> (min ${s.guesser_min_points}). The drawer earns <strong>20 pts per guesser</strong>, except 0 if nobody or everybody guesses!</p>
          </div>
        </div>
      </div>
    </section>
  `;

  document.getElementById("copy-code-btn").onclick = () => {
    sound.playClick();
    navigator.clipboard?.writeText(room.code).then(() => showToast(`Copied room code ${room.code}!`));
  };

  document.getElementById("copy-link-btn").onclick = () => {
    sound.playClick();
    navigator.clipboard?.writeText(inviteLink).then(() => showToast("Invitation link copied!"));
  };

  document.getElementById("leave-lobby-btn").onclick = () => {
    sound.playClick();
    sendWs({ type: "leave_room" });
    clearSession();
    state.screen = "setup";
    render();
  };

  document.getElementById("toggle-ready-btn").onclick = () => {
    sound.playClick();
    sendWs({ type: "toggle_ready" });
  };

  if (isHost) {
    document.getElementById("start-game-btn").onclick = () => {
      sound.playClick();
      sendWs({ type: "start_game" });
    };

    const emitSettings = () => {
      sendWs({
        type: "update_settings",
        settings: {
          rounds: Number(document.getElementById("set-rounds").value),
          draw_time: Number(document.getElementById("set-time").value),
          difficulty: document.getElementById("set-diff").value,
          max_players: Number(document.getElementById("set-max").value),
          min_players: Number(document.getElementById("set-min").value),
          guesser_base_points: Number(document.getElementById("set-base-pts").value),
        },
      });
    };

    ["set-rounds", "set-time", "set-diff", "set-max", "set-min", "set-base-pts"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        sound.playClick();
        emitSettings();
      });
    });
  }
}

// --- Screen 4 & 5: Main Gameplay + Round Results ---
function renderGameplay() {
  const room = state.room;
  const turn = room?.turn;
  if (!room || !turn) return;

  const isDrawer = turn.drawer_id === state.playerId;
  const isHost = room.host_player_id === state.playerId;

  destroyCanvas();

  appEl.innerHTML = `
    <section class="gameplay-wrap">
      <!-- A. Player Scoreboard Strip -->
      <div id="scoreboard-strip" class="scoreboard-strip" aria-label="Player scoreboard"></div>

      <div class="stage-grid">
        <!-- B. Drawing Canvas Area -->
        <div class="canvas-panel">
          <div class="canvas-hud">
            <span class="hud-round">Round ${turn.round_number} / ${room.settings.rounds} · Turn ${turn.turn_index}/${turn.total_turns_in_round}</span>
            <div class="hud-word-box">
              <div id="hud-word-label" class="hud-word-label"></div>
              <div id="hud-word-display" class="hud-word-value"></div>
            </div>
            <div id="turn-timer-pill" class="timer-pill">
              <span>⏱️</span>
              <span id="turn-timer-val">--</span>
            </div>
          </div>

          <div class="canvas-stage-box">
            <canvas id="doodle-canvas"></canvas>
            <div id="stage-overlay" class="stage-overlay hidden"></div>
          </div>

          <!-- Drawing Toolbar (shown only to active drawer during drawing phase) -->
          <div id="draw-toolbar" class="draw-toolbar ${isDrawer && turn.phase === "drawing" ? "" : "hidden"}">
            <div class="swatch-row" id="swatch-row">
              ${BRUSH_COLORS.map(
                (c) => `
                <button type="button" class="swatch-btn ${state.selectedColor === c.hex && state.selectedTool === "pen" ? "active" : ""}"
                  style="background:${c.hex};" data-color="${c.hex}" title="${escapeHtml(c.name)}" aria-label="${escapeHtml(c.name)}"></button>
              `
              ).join("")}
            </div>
            <div class="tool-group">
              <div class="tool-group" id="size-row">
                ${BRUSH_SIZES.map(
                  (sz) => `
                  <button type="button" class="size-dot-btn ${state.selectedSize === sz ? "active" : ""}" data-size="${sz}" title="Brush size ${sz}px" aria-label="Brush size ${sz}">
                    <span style="width:${Math.max(4, Math.min(18, sz * 0.68))}px; height:${Math.max(4, Math.min(18, sz * 0.68))}px;"></span>
                  </button>
                `
                ).join("")}
              </div>
              <button type="button" id="tool-eraser-btn" class="tool-btn ${state.selectedTool === "eraser" ? "active" : ""}">🧽 Eraser</button>
              <button type="button" id="tool-undo-btn" class="tool-btn">↩️ Undo</button>
              <button type="button" id="tool-redo-btn" class="tool-btn">↪️ Redo</button>
              <button type="button" id="tool-clear-btn" class="tool-btn">🗑️ Clear</button>
            </div>
          </div>
        </div>

        <!-- C. Guessing Chat Panel -->
        <aside class="chat-panel" aria-label="Guessing chat">
          <div class="chat-header">
            <h3 style="font-size:1.15rem;">💬 Guessing Chat</h3>
            <span id="chat-role-badge" class="mini-pill"></span>
          </div>

          <div class="reaction-bar">
            ${Object.entries(REACTION_STICKERS)
              .map(
                ([key, meta]) => `
                <button type="button" class="reaction-btn" data-reaction="${key}" title="Send ${meta.label} reaction">${meta.emoji}</button>
              `
              )
              .join("")}
          </div>

          <div id="chat-messages" class="chat-messages"></div>

          <form id="chat-form" class="chat-form">
            <input id="chat-input" class="input" maxlength="140" placeholder="Type your guess..." autocomplete="off" />
            <button type="submit" class="btn btn-primary btn-sm">Send</button>
          </form>
        </aside>
      </div>
    </section>
  `;

  const canvasEl = document.getElementById("doodle-canvas");
  state.canvasController = new DoodleCanvas(
    canvasEl,
    (drawEvent) => sendWs(drawEvent),
    ({ canUndo, canRedo }) => {
      state.canUndo = canUndo;
      state.canRedo = canRedo;
      updateUndoRedoButtons();
    }
  );
  state.canvasController.setColor(state.selectedColor);
  state.canvasController.setSize(state.selectedSize);
  state.canvasController.setTool(state.selectedTool);

  state.renderedTurnKey = getTurnKey(turn);
  state.renderedPhase = turn.phase;

  // Bind toolbar events
  document.getElementById("swatch-row").addEventListener("click", (e) => {
    const btn = e.target.closest(".swatch-btn");
    if (!btn) return;
    sound.playClick();
    state.selectedColor = btn.dataset.color;
    state.selectedTool = "pen";
    state.canvasController?.setColor(state.selectedColor);
    syncToolbarActiveUI();
  });

  document.getElementById("size-row").addEventListener("click", (e) => {
    const btn = e.target.closest(".size-dot-btn");
    if (!btn) return;
    sound.playClick();
    state.selectedSize = Number(btn.dataset.size);
    state.canvasController?.setSize(state.selectedSize);
    syncToolbarActiveUI();
  });

  document.getElementById("tool-eraser-btn").onclick = () => {
    sound.playClick();
    state.selectedTool = state.selectedTool === "eraser" ? "pen" : "eraser";
    state.canvasController?.setTool(state.selectedTool);
    syncToolbarActiveUI();
  };
  document.getElementById("tool-undo-btn").onclick = () => {
    sound.playClick();
    state.canvasController?.undo();
  };
  document.getElementById("tool-redo-btn").onclick = () => {
    sound.playClick();
    state.canvasController?.redo();
  };
  document.getElementById("tool-clear-btn").onclick = () => {
    sound.playClick();
    state.canvasController?.clear();
  };

  // Reaction stickers
  document.querySelector(".reaction-bar").addEventListener("click", (e) => {
    const btn = e.target.closest(".reaction-btn");
    if (!btn) return;
    sendWs({ type: "reaction", sticker: btn.dataset.reaction });
  });

  // Chat submit
  document.getElementById("chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("chat-input");
    const txt = input.value.trim();
    if (!txt) return;
    sendWs({ type: "chat", text: txt });
    input.value = "";
  });

  // Populate initial scoreboard, chat, canvas strokes, and overlays
  renderScoreboardOnly();
  renderChatHistoryFull();
  patchGameplayState();

  if (turn.phase === "round_results" && isHost) {
    // Next round button wired inside overlay
  }
}

function syncToolbarActiveUI() {
  document.querySelectorAll(".swatch-btn").forEach((b) => {
    b.classList.toggle("active", state.selectedTool === "pen" && b.dataset.color === state.selectedColor);
  });
  document.querySelectorAll(".size-dot-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.size) === state.selectedSize);
  });
  document.getElementById("tool-eraser-btn")?.classList.toggle("active", state.selectedTool === "eraser");
}

function updateUndoRedoButtons() {
  const undoBtn = document.getElementById("tool-undo-btn");
  const redoBtn = document.getElementById("tool-redo-btn");
  if (undoBtn) undoBtn.disabled = !state.canUndo;
  if (redoBtn) redoBtn.disabled = !state.canRedo;
}

function renderScoreboardOnly() {
  const strip = document.getElementById("scoreboard-strip");
  if (!strip || !state.room) return;
  strip.innerHTML = state.room.players
    .map((p) => {
      const bouncing = state.bouncingPlayers.has(p.id) ? "bouncing" : "";
      const cls = [
        "score-card",
        p.is_drawer ? "is-drawer" : "",
        p.has_guessed ? "has-guessed" : "",
        bouncing,
      ]
        .filter(Boolean)
        .join(" ");
      return `
        <div class="${cls}">
          <div class="avatar-wrap">
            ${p.is_leader ? `<span class="crown-badge">${renderCrownSvg(18)}</span>` : ""}
            ${renderAvatarSvg(p.avatar, 40)}
          </div>
          <div class="score-meta">
            <div class="score-name">${escapeHtml(p.username)}${p.id === state.playerId ? " ★" : ""}</div>
            <div class="score-pts">${p.score} pts</div>
          </div>
          ${p.is_drawer ? `<span class="drawer-pencil-badge" title="Currently drawing">${renderPencilBadgeSvg(15)}</span>` : ""}
          ${p.has_guessed ? `<span title="Guessed!">✅</span>` : ""}
        </div>
      `;
    })
    .join("");
}

function renderChatHistoryFull() {
  const box = document.getElementById("chat-messages");
  if (!box || !state.room) return;
  box.innerHTML = "";
  for (const entry of state.room.chat_history || []) {
    appendChatEntry(entry, false);
  }
  box.scrollTop = box.scrollHeight;
}

function appendChatEntry(entry, autoScroll = true) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  const div = document.createElement("div");

  if (entry.kind === "system") {
    div.className = "chat-msg system";
    div.textContent = entry.text;
  } else if (entry.kind === "correct_guess") {
    div.className = "chat-msg correct";
    div.innerHTML = `<span>🎉 ${escapeHtml(entry.text)}</span><span class="mini-pill ready">+${entry.points}</span>`;
  } else if (entry.kind === "hint") {
    div.className = "chat-msg hint";
    div.textContent = `💡 ${entry.text}`;
  } else {
    div.className = "chat-msg";
    div.innerHTML = `<span class="chat-author">${escapeHtml(entry.username)}:</span><span>${escapeHtml(entry.text)}</span>`;
  }

  box.appendChild(div);
  if (autoScroll) {
    box.scrollTop = box.scrollHeight;
  }
}

function patchChatInputState() {
  const turn = state.room?.turn;
  const input = document.getElementById("chat-input");
  const badge = document.getElementById("chat-role-badge");
  if (!turn || !input || !badge) return;

  const isDrawer = turn.drawer_id === state.playerId;
  if (turn.phase !== "drawing") {
    badge.textContent = "Cozy Chat";
    input.placeholder = "Chat with your doodle buddies...";
  } else if (isDrawer) {
    badge.textContent = "✏️ Artist";
    input.placeholder = "Chat (don't spoil your word!)...";
  } else if (turn.has_guessed) {
    badge.textContent = "✅ Guessed!";
    input.placeholder = "You got it! Chat without spoilers...";
  } else {
    badge.textContent = "🔍 Guessing";
    input.placeholder = "Type your guess here...";
  }
}

function patchGameplayState() {
  const room = state.room;
  const turn = room?.turn;
  if (!room || !turn) return;

  renderScoreboardOnly();
  patchChatInputState();

  const isDrawer = turn.drawer_id === state.playerId;
  const isHost = room.host_player_id === state.playerId;

  const wordLabel = document.getElementById("hud-word-label");
  const wordDisplay = document.getElementById("hud-word-display");
  const overlay = document.getElementById("stage-overlay");
  const toolbar = document.getElementById("draw-toolbar");

  state.canUndo = Boolean(turn.can_undo);
  state.canRedo = Boolean(turn.can_redo);
  updateUndoRedoButtons();

  if (state.canvasController) {
    state.canvasController.setDrawable(isDrawer && turn.phase === "drawing");
    if (!(isDrawer && state.canvasController.isPointerDown)) {
      state.canvasController.setStrokes(turn.strokes || []);
    }
  }
  toolbar?.classList.toggle("hidden", !(isDrawer && turn.phase === "drawing"));

  if (turn.phase === "selecting_word") {
    overlay.classList.remove("hidden");
    wordLabel.textContent = "Getting Ready";
    wordDisplay.textContent = `${turn.drawer_username} is choosing...`;
    wordDisplay.classList.remove("hud-word-secret");

    if (isDrawer && Array.isArray(turn.word_options)) {
      overlay.innerHTML = `
        <h2 style="font-size:1.65rem;">Your turn to doodle! Choose your secret word.</h2>
        <p style="margin:6px 0 0; color:var(--ink-soft); font-weight:700;">Pick one card before the timer runs out!</p>
        <div class="word-options-grid">
          ${turn.word_options
            .map(
              (w) => `
              <button type="button" class="word-choice-card" data-word-id="${w.id}">
                <div class="word-choice-title">${escapeHtml(w.word)}</div>
                <div class="word-choice-meta">${escapeHtml(w.difficulty)} · ${escapeHtml(w.category)}</div>
              </button>
            `
            )
            .join("")}
        </div>
      `;
      overlay.querySelectorAll(".word-choice-card").forEach((btn) => {
        btn.onclick = () => {
          sound.playClick();
          sendWs({ type: "select_word", word_id: Number(btn.dataset.wordId) });
        };
      });
    } else {
      overlay.innerHTML = `
        ${renderAvatarSvg(turn.drawer_avatar, 78)}
        <h2 style="font-size:1.6rem; margin-top:10px;">${escapeHtml(turn.drawer_username)} is picking a secret word...</h2>
        <p style="margin:6px 0 0; color:var(--ink-soft); font-weight:700;">Sharpening digital pencils! Get ready to guess.</p>
      `;
    }
  } else if (turn.phase === "drawing") {
    overlay.classList.add("hidden");
    overlay.innerHTML = "";
    if (isDrawer) {
      wordLabel.textContent = `Draw this secret word (${turn.word_category || ""})`;
      wordDisplay.textContent = turn.secret_word || "";
      wordDisplay.classList.add("hud-word-secret");
    } else {
      const partsText = turn.word_parts?.length > 1 ? turn.word_parts.join(" + ") : `${turn.word_length || 0}`;
      wordLabel.textContent = `${turn.drawer_username} is drawing · ${partsText} letters (${turn.word_category || ""})`;
      wordDisplay.textContent = turn.masked_word || "";
      wordDisplay.classList.remove("hud-word-secret");
    }
  } else if (turn.phase === "round_results" && turn.results) {
    const res = turn.results;
    overlay.classList.remove("hidden");
    wordLabel.textContent = "Round Complete!";
    wordDisplay.textContent = res.secret_word;
    wordDisplay.classList.add("hud-word-secret");

    const canAdvance = isHost || isDrawer;
    const hasWinners = res.guess_results.some((g) => g.guessed);
    overlay.innerHTML = `
      <div class="results-card">
        <div style="display:flex; align-items:center; justify-content:center; gap:12px; margin-bottom:4px;">
          <span class="pencil-wiggle" title="Drawing complete!">${renderPencilBadgeSvg(28)}</span>
          ${renderAvatarSvg(res.drawer_avatar, 44)}
          <div style="text-align:left;">
            <div style="font-weight:800;">${escapeHtml(res.drawer_username)} drew:</div>
            <div style="font-size:0.85rem; color:var(--ink-soft); font-weight:700;">Drawer earned <strong>+${res.drawer_points} pts</strong></div>
          </div>
          ${hasWinners ? `<span style="animation: avatarBounce 1s ease-in-out infinite;" title="Round winner sticker!">${renderAvatarSvg("cat", 38)}</span>` : ""}
        </div>
        <div class="revealed-word-pill">${escapeHtml(res.secret_word)}</div>
        <p style="margin:4px 0 0; color:var(--ink-soft); font-weight:800;">${escapeHtml(res.caption)}</p>

        <div class="results-list">
          ${res.guess_results
            .map(
              (g) => `
              <div class="result-row ${g.guessed ? "guessed" : ""}">
                <div style="display:flex; align-items:center; gap:8px;">
                  ${renderAvatarSvg(g.avatar, 30)}
                  <span>${g.guessed ? `#${g.position} ` : ""}${escapeHtml(g.username)}</span>
                </div>
                <div>
                  ${
                    g.guessed
                      ? `<span style="color:#2B532A;">+${g.points} pts</span> <span style="font-size:0.78rem; color:var(--ink-soft);">(${(g.elapsed_ms / 1000).toFixed(1)}s)</span>`
                      : `<span style="color:var(--ink-muted);">+0 pts</span>`
                  }
                </div>
              </div>
            `
            )
            .join("")}
        </div>

        <div style="display:flex; align-items:center; justify-content:center; gap:12px; flex-wrap:wrap;">
          <span class="mini-pill" id="next-round-countdown">Next turn soon...</span>
          ${canAdvance ? `<button id="next-round-btn" class="btn btn-primary btn-sm">Next Round →</button>` : ""}
        </div>
      </div>
    `;

    const nextBtn = document.getElementById("next-round-btn");
    if (nextBtn) {
      nextBtn.onclick = () => {
        sound.playClick();
        sendWs({ type: "next_round" });
      };
    }
  }
  updateTimersTick();
}

// --- Screen 6: Final Leaderboard / Game Results ---
function renderFinalResults() {
  const room = state.room;
  const fr = room?.final_results;
  if (!room || !fr) return;
  const isHost = room.host_player_id === state.playerId;
  const top3 = fr.leaderboard.slice(0, 3);

  appEl.innerHTML = `
    <section class="final-wrap">
      <div class="card">
        <span class="sticker-tag pink">🎉 Sketchbook Complete!</span>
        <h1 style="font-size:clamp(2rem, 4.5vw, 2.9rem); margin-top:8px;">Final Doodle Podium</h1>
        <p style="margin:6px 0 0; color:var(--ink-soft); font-weight:700;">What a cozy, chaotic, artistic masterpiece of a match!</p>

        <div class="podium-grid">
          ${top3
            .map(
              (p) => `
              <div class="podium-step rank-${p.rank}">
                <div class="avatar-wrap">
                  ${p.rank === 1 ? `<span class="crown-badge">${renderCrownSvg(26)}</span>` : ""}
                  ${renderAvatarSvg(p.avatar, p.rank === 1 ? 76 : 62)}
                </div>
                <div class="mini-pill ${p.rank === 1 ? "host" : ""}">${p.rank === 1 ? "🥇 1st Place" : p.rank === 2 ? "🥈 2nd Place" : "🥉 3rd Place"}</div>
                <div style="font-family:'Fredoka',cursive; font-size:1.25rem;">${escapeHtml(p.username)}</div>
                <div style="font-weight:800; font-size:1.15rem; color:var(--ink-soft);">${p.score} pts</div>
              </div>
            `
            )
            .join("")}
        </div>

        <div class="stats-grid">
          <div class="stat-card">
            <div class="stat-label">Total Correct Guesses</div>
            <div class="stat-value">${fr.total_correct_guesses}</div>
            <div class="stat-sub">words cracked!</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Fastest Guess</div>
            <div class="stat-value">${fr.fastest_guess ? `${(fr.fastest_guess.elapsed_ms / 1000).toFixed(1)}s` : "—"}</div>
            <div class="stat-sub">${fr.fastest_guess ? `${escapeHtml(fr.fastest_guess.username)} (${escapeHtml(fr.fastest_guess.word)})` : "None yet"}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Most Successful Drawer</div>
            <div class="stat-value">${fr.most_successful_drawer ? `${escapeHtml(fr.most_successful_drawer.username)}` : "—"}</div>
            <div class="stat-sub">${fr.most_successful_drawer ? `+${fr.most_successful_drawer.drawer_points} drawer pts` : "No drawer pts"}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Funniest Round</div>
            <div class="stat-value">${fr.funniest_round ? `"${escapeHtml(fr.funniest_round.word)}"` : "—"}</div>
            <div class="stat-sub">${fr.funniest_round ? `by ${escapeHtml(fr.funniest_round.drawer_username)} (${fr.funniest_round.wrong_guess_count} wild guesses)` : "—"}</div>
          </div>
        </div>

        <div class="card card-pastel-butter" style="padding:16px; text-align:left; margin-bottom:20px;">
          <h3 style="margin-bottom:10px;">All Players</h3>
          <div class="results-list" style="max-height:none; margin:0;">
            ${fr.leaderboard
              .map(
                (p) => `
                <div class="result-row">
                  <div style="display:flex; align-items:center; gap:10px;">
                    <span class="mini-pill">#${p.rank}</span>
                    ${renderAvatarSvg(p.avatar, 34)}
                    <span>${escapeHtml(p.username)}</span>
                  </div>
                  <div style="font-family:'Fredoka',cursive; font-size:1.05rem;">${p.score} pts</div>
                </div>
              `
              )
              .join("")}
          </div>
        </div>

        <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:12px;">
          ${isHost ? `<button id="play-again-btn" class="btn btn-primary">🎨 Play Again</button>` : ""}
          ${isHost ? `<button id="return-lobby-btn" class="btn btn-secondary">🛋️ Return to Lobby</button>` : `<span class="mini-pill">Waiting for host to start another match...</span>`}
          <button id="share-results-btn" class="btn btn-butter">📋 Share Results</button>
        </div>
      </div>
    </section>
  `;

  document.getElementById("play-again-btn")?.addEventListener("click", () => {
    sound.playClick();
    sendWs({ type: "play_again" });
  });
  document.getElementById("return-lobby-btn")?.addEventListener("click", () => {
    sound.playClick();
    sendWs({ type: "return_to_lobby" });
  });
  document.getElementById("share-results-btn").onclick = () => {
    sound.playClick();
    const lines = [
      `🎨 Doodle Doodle! Final Podium (Room ${room.code})`,
      ...fr.leaderboard.slice(0, 3).map((p) => `#${p.rank} ${p.username} — ${p.score} pts`),
      fr.fastest_guess ? `⚡ Fastest guess: ${fr.fastest_guess.username} (${(fr.fastest_guess.elapsed_ms / 1000).toFixed(1)}s on "${fr.fastest_guess.word}")` : "",
    ]
      .filter(Boolean)
      .join("\n");
    navigator.clipboard?.writeText(lines).then(() => showToast("Results copied to clipboard!"));
  };
}

// --- Smooth 250ms Server-Synced Countdown Ticker ---
function updateTimersTick() {
  const turn = state.room?.turn;
  if (!turn || state.screen !== "gameplay") return;
  const serverNowSec = (Date.now() + state.serverClockOffsetMs) / 1000;
  const remaining = Math.max(0, Math.ceil(turn.phase_ends_at - serverNowSec));

  const timerVal = document.getElementById("turn-timer-val");
  const timerPill = document.getElementById("turn-timer-pill");
  if (timerVal && timerPill) {
    timerVal.textContent = `${remaining}s`;
    timerPill.classList.toggle("urgent", turn.phase === "drawing" && remaining <= 10);
  }

  const nextCd = document.getElementById("next-round-countdown");
  if (nextCd && turn.phase === "round_results") {
    nextCd.textContent = `Next turn in ${remaining}s`;
  }
}

setInterval(updateTimersTick, 250);

function render() {
  if (state.screen === "landing") renderLanding();
  else if (state.screen === "setup") renderSetup();
  else if (state.screen === "lobby") renderLobby();
  else if (state.screen === "gameplay") renderGameplay();
  else if (state.screen === "final_results") renderFinalResults();
}

// --- Bootstrapping ---
updateSoundBtn();

const savedRaw = sessionStorage.getItem("doodle_session");
if (savedRaw) {
  try {
    const saved = JSON.parse(savedRaw);
    if (saved?.roomCode && saved?.token) {
      state.roomCode = saved.roomCode;
      state.playerId = saved.playerId;
      state.sessionToken = saved.token;
      connectWebSocket(() => {
        sendWs({
          type: "reconnect",
          room_code: saved.roomCode,
          session_token: saved.token,
        });
      });
    }
  } catch {}
}

// If opened via invite link ?room=CODE, jump straight to Create/Join Room page
if (!state.sessionToken && state.joinCode) {
  state.screen = "setup";
}

render();
