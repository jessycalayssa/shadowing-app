/* =========================================================================
   app.js — versão simplificada (sem perfil, sem teste de nível)
   Fluxo: colar link -> verificar -> colar transcrição -> praticar (shadowing)
   Os vídeos criados ficam salvos no localStorage para reaproveitar depois.
   ========================================================================= */

function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}
function saveJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

const state = {
  currentVideo: null,
  currentSentenceIdx: 0,
  practicedSet: new Set(),
  player: null,
  playerReady: false,
  repeatLoopTimer: null,
  visibility: { en: true, pt: true, pron: true },
  pendingVideoId: null // usado entre "verificar link" e "colar transcrição"
};

/* =========================================================================
   TELA 1 — HOME (colar link + vídeos salvos)
   ========================================================================= */
function getSavedActivities() {
  return loadJSON("saved_activities", []);
}
function saveActivities(list) {
  saveJSON("saved_activities", list);
}

function goHome() {
  renderVideoGrid();
  showScreen("screen-home");
}

function renderVideoGrid() {
  const grid = document.getElementById("video-grid");
  grid.innerHTML = "";

  const saved = getSavedActivities();
  const all = [EXAMPLE_ACTIVITY, ...saved];

  document.getElementById("empty-videos-note").style.display = saved.length === 0 ? "block" : "none";

  all.forEach(video => {
    const card = document.createElement("div");
    card.className = "video-card";
    card.innerHTML = `
      <h3>${escapeHtml(video.title)}</h3>
      <p>${escapeHtml(video.description || "")}</p>
      <div class="video-actions">
        <button class="btn btn-primary btn-sm" data-action="practice">Praticar</button>
        ${video.id !== "exemplo-rotina" ? '<button class="btn btn-ghost btn-sm" data-action="delete">Excluir</button>' : ""}
      </div>
    `;
    card.querySelector('[data-action="practice"]').addEventListener("click", () => openShadowingScreen(video));
    const delBtn = card.querySelector('[data-action="delete"]');
    if (delBtn) {
      delBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const updated = getSavedActivities().filter(v => v.id !== video.id);
        saveActivities(updated);
        renderVideoGrid();
      });
    }
    grid.appendChild(card);
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/* -------------------------------------------------------------------
   Verificação do link colado
------------------------------------------------------------------- */
function extractYouTubeId(url) {
  const patterns = [
    /(?:youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

function setStatusMessage(html) {
  document.getElementById("link-check-status").innerHTML = html;
}

let hiddenCheckPlayer = null;
let hiddenCheckTimeout = null;

function onCheckLink() {
  const url = document.getElementById("input-youtube-link").value.trim();

  if (!url) {
    setStatusMessage(`<div class="msg msg-error">Cole um link do YouTube antes de verificar.</div>`);
    return;
  }
  if (!/youtube\.com|youtu\.be/.test(url)) {
    setStatusMessage(`<div class="msg msg-error">O link informado não parece ser um link válido do YouTube.</div>`);
    return;
  }
  const videoId = extractYouTubeId(url);
  if (!videoId) {
    setStatusMessage(`<div class="msg msg-error">Não conseguimos identificar o ID do vídeo nesse link. Verifique se copiou a URL completa.</div>`);
    return;
  }

  setStatusMessage(`<div class="msg msg-loading"><span class="spinner"></span> Analisando a compatibilidade do vídeo…</div>`);

  if (!document.getElementById("hidden-check-div")) {
    const hidden = document.createElement("div");
    hidden.id = "hidden-check-div";
    hidden.style.position = "absolute";
    hidden.style.width = "1px";
    hidden.style.height = "1px";
    hidden.style.overflow = "hidden";
    hidden.style.opacity = "0";
    document.body.appendChild(hidden);
  }

  function runCheck() {
    clearTimeout(hiddenCheckTimeout);
    let resolved = false;

    hiddenCheckTimeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        setStatusMessage(`<div class="msg msg-error">Não foi possível processar este vídeo no momento. O restante da plataforma continua disponível.</div>`);
      }
    }, 7000);

    try {
      if (hiddenCheckPlayer) hiddenCheckPlayer.destroy();
    } catch (e) { /* ignora */ }

    hiddenCheckPlayer = new YT.Player("hidden-check-div", {
      videoId: videoId,
      events: {
        onReady: () => {
          if (resolved) return;
          resolved = true;
          clearTimeout(hiddenCheckTimeout);
          setStatusMessage(`
            <div class="msg msg-success">O vídeo é válido e permite reprodução dentro da plataforma.</div>
            <div class="msg msg-loading"><span class="spinner"></span> Buscando transcrição automaticamente…</div>
          `);
          tryAutoFetchTranscript(videoId, url);
        },
        onError: (e) => {
          if (resolved) return;
          resolved = true;
          clearTimeout(hiddenCheckTimeout);
          if (e.data === 101 || e.data === 150) {
            setStatusMessage(`<div class="msg msg-error">Este vídeo não permite reprodução dentro da plataforma.</div>`);
          } else if (e.data === 100) {
            setStatusMessage(`<div class="msg msg-error">Não encontramos este vídeo. Ele pode ter sido removido ou o link está incorreto.</div>`);
          } else {
            setStatusMessage(`<div class="msg msg-error">Não foi possível processar este vídeo no momento. O restante da plataforma continua disponível.</div>`);
          }
        }
      }
    });
  }

  if (window.YT && window.YT.Player) {
    runCheck();
  } else {
    let attempts = 0;
    const waitForYT = setInterval(() => {
      attempts++;
      if (window.YT && window.YT.Player) {
        clearInterval(waitForYT);
        runCheck();
      } else if (attempts > 20) {
        clearInterval(waitForYT);
        setStatusMessage(`<div class="msg msg-error">Não foi possível carregar o player do YouTube nesta rede. O restante da plataforma continua disponível.</div>`);
      }
    }, 300);
  }
}

async function tryAutoFetchTranscript(videoId, originalUrl) {
  try {
    const res = await fetch(`/.netlify/functions/get-transcript?videoId=${videoId}`);
    const data = await res.json();

    if (data.success && data.sentences && data.sentences.length > 0) {
      const video = {
        id: "atividade-" + Date.now(),
        title: data.title || "Atividade sem título",
        youtubeId: videoId,
        duration: "—",
        description: data.sourceKind === "automatica"
          ? "Transcrição buscada automaticamente (legenda automática do YouTube)."
          : "Transcrição buscada automaticamente (legenda enviada pelo criador do vídeo).",
        sentences: data.sentences
      };
      const saved = getSavedActivities();
      saved.push(video);
      saveActivities(saved);

      setStatusMessage(`<div class="msg msg-success">Transcrição encontrada automaticamente! Abrindo a atividade…</div>`);
      setTimeout(() => openShadowingScreen(video), 400);
      return;
    }

    const reasonMessages = {
      no_captions: "Este vídeo não tem nenhuma legenda disponível no YouTube.",
      no_english_captions: "Encontramos legendas neste vídeo, mas nenhuma em inglês.",
      empty_captions: "A legenda deste vídeo veio vazia — pode ser um problema temporário do YouTube.",
      blocked_by_youtube: "O YouTube bloqueou essa busca automática agora (acontece às vezes com vídeos oficiais de música ou artistas). Não é falta de legenda — é uma proteção anti-robô do próprio YouTube. Tente de novo em alguns minutos, ou cole manualmente.",
      fetch_error: "Não foi possível buscar a transcrição agora (a busca automática pode estar indisponível)."
    };
    const reason = reasonMessages[data.reason] || "Não conseguimos obter a transcrição automaticamente.";

    setStatusMessage(`
      <div class="msg msg-success">O vídeo é válido e permite reprodução dentro da plataforma.</div>
      <div class="msg msg-info">${reason} Você pode colar um pequeno trecho da transcrição para criar a atividade.</div>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" id="btn-go-manual">Colar transcrição</button>
      </div>
    `);
    document.getElementById("btn-go-manual").addEventListener("click", () => {
      openManualTranscriptScreen(videoId);
    });

  } catch (e) {
    setStatusMessage(`
      <div class="msg msg-success">O vídeo é válido e permite reprodução dentro da plataforma.</div>
      <div class="msg msg-info">A busca automática de transcrição não está disponível agora. Você pode colar um pequeno trecho para criar a atividade.</div>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" id="btn-go-manual">Colar transcrição</button>
      </div>
    `);
    document.getElementById("btn-go-manual").addEventListener("click", () => {
      openManualTranscriptScreen(videoId);
    });
  }
}

/* =========================================================================
   TELA 2 — TRANSCRIÇÃO MANUAL
   ========================================================================= */
function openManualTranscriptScreen(videoId) {
  state.pendingVideoId = videoId;
  document.getElementById("manual-transcript-input").value = "";
  document.getElementById("input-activity-title").value = "";
  document.getElementById("manual-transcript-error").innerHTML = "";
  showScreen("screen-manual-transcript");
}

function parseTimeToSeconds(str) {
  str = str.trim();
  if (str === "") return null;
  const parts = str.split(":").map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

/* Função pura: recebe o texto colado e devolve a lista de frases já
   estruturada (ou uma lista vazia se nada pôde ser entendido).
   Fica separada da manipulação de tela para poder ser testada isoladamente. */
function buildSentencesFromTranscript(raw) {
  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
  const sentences = [];

  for (const line of lines) {
    const parts = line.split("|").map(p => p.trim());
    if (parts.length < 2) continue;

    const [timeRange, en, pt] = parts;
    const timeParts = timeRange.split("-").map(t => t.trim());
    const start = parseTimeToSeconds(timeParts[0]);
    const end = timeParts[1] ? parseTimeToSeconds(timeParts[1]) : (start !== null ? start + 4 : null);

    if (start === null || !en) continue;

    sentences.push({
      start,
      end: end !== null ? end : start + 4,
      en,
      pt: pt || "(tradução não informada)",
      pron: "(pronúncia não informada)"
    });
  }
  return sentences;
}

function onBuildManualActivity() {
  const raw = document.getElementById("manual-transcript-input").value.trim();
  const title = document.getElementById("input-activity-title").value.trim() || "Atividade sem nome";
  const errBox = document.getElementById("manual-transcript-error");

  if (!raw) {
    errBox.innerHTML = `<div class="msg msg-error">Cole ao menos uma linha de transcrição antes de continuar.</div>`;
    return;
  }

  const sentences = buildSentencesFromTranscript(raw);

  if (sentences.length === 0) {
    errBox.innerHTML = `<div class="msg msg-error">Não conseguimos entender nenhuma linha. Confira o formato: minuto:segundo-minuto:segundo | frase em inglês | tradução.</div>`;
    return;
  }

  const video = {
    id: "atividade-" + Date.now(),
    title: title,
    youtubeId: state.pendingVideoId,
    duration: "—",
    description: "Atividade criada a partir de um link colado.",
    sentences
  };

  const saved = getSavedActivities();
  saved.push(video);
  saveActivities(saved);

  errBox.innerHTML = "";
  openShadowingScreen(video);
}

/* =========================================================================
   TELA 3 — SHADOWING
   ========================================================================= */
function openShadowingScreen(video) {
  state.currentVideo = video;
  state.currentSentenceIdx = 0;
  state.practicedSet = new Set(loadJSON("practiced_" + video.id, []));
  state.visibility = { en: true, pt: true, pron: true };

  // Remove eventual aviso de erro de uma sessão anterior
  const oldError = document.querySelector(".player-wrap + .msg-error");
  if (oldError) oldError.remove();

  document.getElementById("shadowing-title").textContent = video.title;

  showScreen("screen-shadowing");
  renderSentence();
  updateProgress();
  restorePlayerWrap();

  function buildPlayer() {
    if (state.player) {
      try { state.player.destroy(); } catch (e) {}
    }
    state.player = new YT.Player("yt-player", {
      videoId: video.youtubeId,
      playerVars: { rel: 0 },
      events: {
        onReady: () => { state.playerReady = true; },
        onError: () => {
          replacePlayerWithErrorCard("Não foi possível carregar este vídeo agora. Você ainda pode ler a transcrição abaixo (os botões de reprodução ficam sem efeito neste caso).");
        }
      }
    });
  }

  if (window.YT && window.YT.Player) {
    buildPlayer();
  } else {
    const waitForYT = setInterval(() => {
      if (window.YT && window.YT.Player) {
        clearInterval(waitForYT);
        buildPlayer();
      }
    }, 300);
  }
}

function restorePlayerWrap() {
  const wrap = document.querySelector(".player-wrap");
  wrap.dataset.errorShown = "false";
  wrap.innerHTML = `<div id="yt-player"></div>`;
}

function replacePlayerWithErrorCard(message) {
  const wrap = document.querySelector(".player-wrap");
  if (!wrap || wrap.dataset.errorShown === "true") return;
  wrap.dataset.errorShown = "true";
  wrap.innerHTML = `
    <div style="aspect-ratio:16/9; display:flex; align-items:center; justify-content:center; background:#2a2229; color:#fff; padding:24px; text-align:center;">
      <div>
        <div style="font-size:1.4rem; margin-bottom:8px;">⚠️</div>
        <div>${message}</div>
      </div>
    </div>
  `;
  state.playerReady = false;
}

function currentSentence() {
  return state.currentVideo.sentences[state.currentSentenceIdx];
}

function renderSentence() {
  const video = state.currentVideo;
  const idx = state.currentSentenceIdx;
  const s = video.sentences[idx];

  document.getElementById("sentence-index-label").textContent =
    `Frase ${idx + 1} de ${video.sentences.length}`;

  document.getElementById("text-en").textContent = s.en;
  document.getElementById("text-pt").textContent = s.pt;
  document.getElementById("text-pron").textContent = s.pron;

  applyVisibility();
}

function applyVisibility() {
  document.getElementById("text-en").style.display = state.visibility.en ? "block" : "none";
  document.getElementById("text-pt").style.display = state.visibility.pt ? "block" : "none";
  document.getElementById("text-pron").style.display = state.visibility.pron ? "block" : "none";

  document.getElementById("toggle-en").classList.toggle("off", !state.visibility.en);
  document.getElementById("toggle-pt").classList.toggle("off", !state.visibility.pt);
  document.getElementById("toggle-pron").classList.toggle("off", !state.visibility.pron);
}

function updateProgress() {
  const total = state.currentVideo.sentences.length;
  const done = state.practicedSet.size;
  document.getElementById("progress-bar").style.width = `${(done / total) * 100}%`;
  document.getElementById("progress-label").textContent = `${done} de ${total} frases praticadas`;
}

function seekAndPlay(start) {
  if (!state.player || !state.playerReady) return;
  state.player.seekTo(start, true);
  state.player.playVideo();
}

/* =========================================================================
   LIGAÇÃO DOS BOTÕES (uma única vez, ao carregar a página)
   ========================================================================= */
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("btn-check-link").addEventListener("click", onCheckLink);

  document.getElementById("btn-cancel-manual").addEventListener("click", goHome);
  document.getElementById("btn-build-manual-activity").addEventListener("click", onBuildManualActivity);

  document.getElementById("btn-back-home").addEventListener("click", () => {
    clearInterval(state.repeatLoopTimer);
    goHome();
  });

  document.getElementById("btn-play").addEventListener("click", () => {
    if (state.player && state.playerReady) state.player.playVideo();
  });
  document.getElementById("btn-pause").addEventListener("click", () => {
    if (state.player && state.playerReady) state.player.pauseVideo();
  });
  document.getElementById("btn-back5").addEventListener("click", () => {
    if (state.player && state.playerReady) {
      const t = state.player.getCurrentTime();
      state.player.seekTo(Math.max(0, t - 5), true);
    }
  });

  document.getElementById("btn-repeat-sentence").addEventListener("click", () => {
    seekAndPlay(currentSentence().start);
  });

  document.getElementById("btn-repeat-3x").addEventListener("click", () => {
    clearInterval(state.repeatLoopTimer);
    let count = 0;
    const s = currentSentence();
    seekAndPlay(s.start);
    state.repeatLoopTimer = setInterval(() => {
      if (!state.player || !state.playerReady) return;
      if (state.player.getCurrentTime() >= s.end) {
        count++;
        if (count >= 3) {
          clearInterval(state.repeatLoopTimer);
          state.player.pauseVideo();
        } else {
          state.player.seekTo(s.start, true);
        }
      }
    }, 250);
  });

  document.getElementById("btn-prev-sentence").addEventListener("click", () => {
    if (state.currentSentenceIdx > 0) {
      state.currentSentenceIdx--;
      renderSentence();
      seekAndPlay(currentSentence().start);
    }
  });
  document.getElementById("btn-next-sentence").addEventListener("click", () => {
    if (state.currentSentenceIdx < state.currentVideo.sentences.length - 1) {
      state.currentSentenceIdx++;
      renderSentence();
      seekAndPlay(currentSentence().start);
    }
  });

  document.getElementById("btn-mark-practiced").addEventListener("click", () => {
    state.practicedSet.add(state.currentSentenceIdx);
    saveJSON("practiced_" + state.currentVideo.id, Array.from(state.practicedSet));
    updateProgress();
  });

  document.getElementById("toggle-en").addEventListener("click", () => {
    state.visibility.en = !state.visibility.en; applyVisibility();
  });
  document.getElementById("toggle-pt").addEventListener("click", () => {
    state.visibility.pt = !state.visibility.pt; applyVisibility();
  });
  document.getElementById("toggle-pron").addEventListener("click", () => {
    state.visibility.pron = !state.visibility.pron; applyVisibility();
  });

  goHome();
});

/* Callback exigido pela API do YouTube */
function onYouTubeIframeAPIReady() {
  // A API está pronta; os players são criados sob demanda.
}
