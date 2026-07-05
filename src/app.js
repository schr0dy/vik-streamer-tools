/* ═══════════════════════════════════════════════════════════════
   VIK'S STREAMER TOOLS — App Logic
   ═══════════════════════════════════════════════════════════════ */

const CLIENT_ID = '56z4r5k1uu0buqbugu2fiy6ov0uvax';
const HELIX     = 'https://api.twitch.tv/helix';

// ─── Global State ─────────────────────────────────────────────
const S = {
  token:   null,
  user:    null,
  currentPage: 'sorteos',
  statsBlurred: true,
  // Sorteos sources
  activeSources: new Set(),
  // Participants
  sorteoLockedParticipants: [],
  sorteoChatParticipants:   new Map(),
  loadedParticipants:       [],
  winnerHistory:            [],
  participantsPanelVisible: false,
  // Chat listening (sorteo mode)
  chatListening: false,
  // Chat (IRC)
  chatWs:         null,
  chatConnected:  false,
  chatParticipants: new Map(),
  // Celebration
  celebrationFrame: null,
  // Emotes
  emotes: new Map(),
  // Inspector
  messageHistory: new Map(),   // login → [{text, time}]
  userCache:      new Map(),   // userId → userObj
  // Chat message buffer for re-filter on checkbox change
  chatMessageBuffer: [],       // array of msg objects (max 300)
  // Chat modes (real Twitch channel modes)
  chatModes: { sub: false, emote: false },
  // Anti-bot
  antiBotThreshold: 0,         // horas (0 = desactivado)
  antiBotSources: { seguidores: true, suscriptores: true, chat: true },
  antiBotChecked:  new Set(),  // logins ya verificados en esta sesión
  // Weights
  weightsEnabled: false,
  weightTier: { '1000': 2, '2000': 3, '3000': 5 },
  // Session tracking
  session: {
    active: false, startTime: null,
    startFollowers: 0, startSubs: 0,
    peakViewers: 0, sorteoCount: 0, markerCount: 0,
  },
  sessionPollTimer: null,
};

// ─── Twitch API ────────────────────────────────────────────────
async function helix(endpoint) {
  const res = await fetch(`${HELIX}/${endpoint}`, {
    headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID }
  });
  if (!res.ok) throw new Error(`${res.status}: ${endpoint}`);
  return res.json();
}

async function fetchUser(token) {
  const res = await fetch(`${HELIX}/users`, {
    headers: { 'Authorization': `Bearer ${token}`, 'Client-Id': CLIENT_ID }
  });
  return (await res.json()).data[0];
}

async function fetchAllPages(buildUrl) {
  let items = [], cursor = null;
  do {
    const data = await helix(buildUrl(cursor));
    items = items.concat(data.data || []);
    cursor = data.pagination?.cursor || null;
  } while (cursor && items.length < 5000);
  return items;
}

// ─── Init ──────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  $('btnMinimize').addEventListener('click', () => window.api.minimize());
  $('btnMaximize').addEventListener('click', () => window.api.maximize());
  $('btnClose')   .addEventListener('click', () => window.api.close());

  const token = await window.api.storeGet('access_token');
  const user  = await window.api.storeGet('user');

  if (token && user) {
    S.token = token; S.user = user;
    showMainApp();
  } else if (token) {
    try {
      const u = await fetchUser(token);
      S.token = token; S.user = u;
      await window.api.storeSet('user', u);
      showMainApp();
    } catch { showLogin(); }
  } else {
    showLogin();
  }

  $('loginBtn').addEventListener('click', handleLogin);
});

// ─── Auth ──────────────────────────────────────────────────────
async function handleLogin() {
  const btn = $('loginBtn');
  btn.disabled = true; btn.textContent = 'Conectando...';
  try {
    const { token } = await window.api.login();
    S.token = token;
    const user = await fetchUser(token);
    S.user = user;
    await window.api.storeSet('user', user);
    showMainApp();
  } catch (e) {
    console.error(e);
    btn.disabled = false; restoreLoginBtn();
  }
}

async function handleLogout() {
  if (S.sessionPollTimer) { clearInterval(S.sessionPollTimer); S.sessionPollTimer = null; }
  await window.api.logout();
  S.token = null; S.user = null;
  S.loadedParticipants = []; S.winnerHistory = [];
  S.sorteoLockedParticipants = []; S.sorteoChatParticipants.clear();
  S.chatParticipants.clear();
  S.messageHistory.clear(); S.userCache.clear(); S.antiBotChecked.clear();
  S.chatMessageBuffer = [];
  S.session = { active:false, startTime:null, startFollowers:0, startSubs:0, peakViewers:0, sorteoCount:0, markerCount:0 };
  if (S.chatWs) { S.chatWs.close(); S.chatWs = null; }
  showLogin();
}

function restoreLoginBtn() {
  $('loginBtn').innerHTML = `<svg class="twitch-svg" viewBox="0 0 24 24" fill="currentColor">
    <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714z"/>
  </svg>Conectar con Twitch`;
}

// ─── App shell ─────────────────────────────────────────────────
function showLogin() {
  show('loginPage'); hide('mainApp');
  restoreLoginBtn(); $('loginBtn').disabled = false;
}

let appSetupDone = false;

function showMainApp() {
  hide('loginPage'); show('mainApp');
  $('profileAvatar').src        = S.user?.profile_image_url || '';
  $('profileName').textContent  = S.user?.display_name      || '';

  if (!appSetupDone) {
    setupNav();
    setupSorteos();
    setupChat();
    setupStats();
    setupAjustes();
    setupWeights();
    setupAntiBotSettings();
    setupMarker();
    setupPostStream();
    setupAutoUpdater();
    
    $('logoutBtn')       .addEventListener('click', handleLogout);
    $('ajustesLogoutBtn').addEventListener('click', handleLogout);
    
    // Stats blur toggle — apply initial state
    $('sidebarStatsValues').classList.add('blurred');
    $('statViewers').classList.add('blurred');
    $('statFollowers').classList.add('blurred');
    $('statSubs').classList.add('blurred');
    $('toggleStatsBlur').classList.add('active');
    $('toggleStatsBlur').addEventListener('click', toggleStatsBlur);
    
    appSetupDone = true;
  }

  loadSidebarStats();
  loadEmotes();
  loadSavedSettings();   // Restore persisted settings
  fetchChatModes();      // Reflect current Twitch chat modes in buttons

  navigateTo('sorteos');
  startSessionPoll();
  ensureChatConnected();
}

// ─── Auto-updater UI ─────────────────────────────────────
function setupAutoUpdater() {
  if (!window.api.onUpdateAvailable) return;

  // Cargar versión en los Ajustes
  window.api.getAppVersion().then(v => {
    $('ajustesAppVersion').textContent = `v${v}`;
  });

  // Botón manual de comprobar actualizaciones
  const btnCheck = $('btnCheckUpdates');
  if (btnCheck) {
    btnCheck.addEventListener('click', async () => {
      btnCheck.disabled = true;
      btnCheck.textContent = 'Buscando...';
      const hasUpdate = await window.api.checkUpdate();
      if (!hasUpdate) {
        btnCheck.textContent = 'Estás en la última versión';
        setTimeout(() => {
          btnCheck.disabled = false;
          btnCheck.textContent = 'Buscar actualizaciones';
        }, 3000);
      }
    });
  }

  window.api.onUpdateAvailable((info) => {
    if (btnCheck) {
      btnCheck.textContent = 'Actualización encontrada';
    }
    $('updateBannerVersion').textContent = `v${info.version}`;
    $('updateBannerTitle').textContent   = 'Hay una actualización disponible — descargando…';
    $('updateBanner').classList.remove('hidden');
  });

  window.api.onUpdateProgress((prog) => {
    const pct = Math.round(prog.percent);
    $('updateProgressWrap').classList.remove('hidden');
    $('updateProgressFill').style.width = `${pct}%`;
    $('updateProgressPct').textContent  = `${pct}%`;
    $('updateBannerTitle').textContent  = 'Descargando actualización…';
  });

  window.api.onUpdateDownloaded((info) => {
    $('updateProgressWrap').classList.add('hidden');
    $('updateBannerTitle').textContent   = `✅ Lista: v${info.version} — reinicia para actualizar`;
    $('updateInstallBtn').classList.remove('hidden');
    if (btnCheck) {
      btnCheck.textContent = 'Lista para instalar';
    }
  });

  $('updateInstallBtn').addEventListener('click', () => window.api.installUpdate());
  $('updateDismissBtn').addEventListener('click', () => $('updateBanner').classList.add('hidden'));
}

// ─── Stats blur toggle ─────────────────────────────────────────
function toggleStatsBlur() {
  S.statsBlurred = !S.statsBlurred;
  $('sidebarStatsValues').classList.toggle('blurred', S.statsBlurred);
  $('statViewers').classList.toggle('blurred', S.statsBlurred);
  $('statFollowers').classList.toggle('blurred', S.statsBlurred);
  $('statSubs').classList.toggle('blurred', S.statsBlurred);
  $('toggleStatsBlur').classList.toggle('active', S.statsBlurred);
}

// ─── Navigation ────────────────────────────────────────────────
function setupNav() {
  document.querySelectorAll('.nav-btn[data-page]').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.page));
  });
}

function navigateTo(page) {
  S.currentPage = page;
  document.querySelectorAll('.nav-btn[data-page]').forEach(b =>
    b.classList.toggle('active', b.dataset.page === page));
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  show(`${page}Page`);
  if (page === 'stats') loadStats();
}

// ─── Sidebar stats (with viewers) ─────────────────────────────
async function loadSidebarStats() {
  try {
    const [fResp, sResp, streamResp] = await Promise.all([
      helix(`channels/followers?broadcaster_id=${S.user.id}&first=1`),
      helix(`subscriptions?broadcaster_id=${S.user.id}&first=1`).catch(() => ({ total: '—' })),
      helix(`streams?user_id=${S.user.id}`).catch(() => ({ data: [] })),
    ]);
    const stream = streamResp.data?.[0] || null;

    $('sidebarViewers') .textContent = stream ? stream.viewer_count.toLocaleString() : '—';
    $('sidebarFollowers').textContent = (fResp.total ?? '—').toLocaleString?.() ?? fResp.total;
    const subs = sResp.total;
    $('sidebarSubs')    .textContent = typeof subs === 'number' ? subs.toLocaleString() : subs;

    if (stream) $('liveIndicator').classList.remove('hidden');
    else        $('liveIndicator').classList.add('hidden');
  } catch (e) { console.error('Sidebar stats:', e); }
}

// ─── ESTADÍSTICAS PAGE ─────────────────────────────────────────
function setupStats() {
  $('refreshStatsBtn').addEventListener('click', loadStats);
  setupStreamInfo();
}

let searchTimeout = null;
function setupStreamInfo() {
  $('infoGameInput').addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();
    if (!query) {
      $('categoryDropdown').classList.add('hidden');
      return;
    }
    searchTimeout = setTimeout(() => searchCategories(query), 400);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.info-input-wrapper')) {
      $('categoryDropdown').classList.add('hidden');
    }
  });

  $('infoGameInput').addEventListener('focus', () => {
    if ($('categoryDropdown').children.length > 0 && $('infoGameInput').value.trim() !== '') {
      $('categoryDropdown').classList.remove('hidden');
    }
  });

  $('saveStreamInfoBtn').addEventListener('click', saveStreamInfo);
}

async function searchCategories(query) {
  try {
    const res = await helix(`search/categories?query=${encodeURIComponent(query)}`);
    const categories = res.data || [];
    const dropdown = $('categoryDropdown');
    dropdown.innerHTML = '';
    
    if (categories.length === 0) {
      dropdown.innerHTML = '<div style="padding:10px;text-align:center;color:var(--muted)">Sin resultados</div>';
    } else {
      categories.slice(0, 8).forEach(cat => {
        const item = document.createElement('div');
        item.className = 'category-item';
        const imgUrl = cat.box_art_url.replace('{width}', '34').replace('{height}', '46');
        item.innerHTML = `
          <img class="category-img" src="${imgUrl}" alt="">
          <span class="category-name">${esc(cat.name)}</span>
        `;
        item.addEventListener('click', () => {
          $('infoGameInput').value = cat.name;
          $('infoGameInput').dataset.categoryId = cat.id;
          dropdown.classList.add('hidden');
        });
        dropdown.appendChild(item);
      });
    }
    dropdown.classList.remove('hidden');
  } catch (e) {
    console.error('Search error:', e);
  }
}

async function saveStreamInfo() {
  const btn = $('saveStreamInfoBtn');
  btn.disabled = true;
  btn.textContent = 'Guardando...';

  const title = $('infoTitleInput').value.trim();
  const categoryId = $('infoGameInput').dataset.categoryId || '';

  try {
    const res = await fetch(`${HELIX}/channels?broadcaster_id=${S.user.id}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${S.token}`,
        'Client-Id': CLIENT_ID,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ title, game_id: categoryId })
    });

    if (!res.ok) throw new Error(`${res.status}`);
    
    btn.textContent = '✅ Guardado';
    setTimeout(() => { btn.textContent = '💾 Guardar Info'; btn.disabled = false; }, 2000);
  } catch (e) {
    console.error(e);
    btn.textContent = '❌ Error';
    setTimeout(() => { btn.textContent = '💾 Guardar Info'; btn.disabled = false; }, 2000);
  }
}

async function loadStats() {
  $('refreshStatsBtn').disabled = true;
  try {
    const [streams, channels, fResp] = await Promise.all([
      helix(`streams?user_id=${S.user.id}`),
      helix(`channels?broadcaster_id=${S.user.id}`),
      helix(`channels/followers?broadcaster_id=${S.user.id}&first=1`),
    ]);
    const stream  = streams.data?.[0]  || null;
    const channel = channels.data?.[0] || null;

    if (stream) {
      $('liveIndicator').classList.remove('hidden');
      $('statStatus') .textContent = '🔴 En Vivo';
      $('statViewers').textContent = stream.viewer_count.toLocaleString();
    } else {
      $('liveIndicator').classList.add('hidden');
      $('statStatus') .textContent = 'Offline';
      $('statViewers').textContent = '—';
    }
    $('statFollowers').textContent = (fResp.total || 0).toLocaleString();
    try {
      const sResp = await helix(`subscriptions?broadcaster_id=${S.user.id}&first=1`);
      $('statSubs').textContent = (sResp.total || '—').toLocaleString?.() ?? '—';
    } catch { $('statSubs').textContent = '—'; }

    if (channel) {
      $('infoTitleInput').value = channel.title           || '';
      $('infoGameInput').value  = channel.game_name       || '';
      $('infoGameInput').dataset.categoryId = channel.game_id || '';
      $('infoLang') .textContent = (channel.broadcaster_language || '—').toUpperCase();
    }
  } catch (e) { console.error('Stats error:', e); }
  finally { $('refreshStatsBtn').disabled = false; }
}

// ═══════════════════════════════════════════════════════════════
// SORTEOS
// ═══════════════════════════════════════════════════════════════

function setupSorteos() {
  document.querySelectorAll('.source-btn').forEach(btn => {
    btn.addEventListener('click', () => toggleSource(btn.dataset.source, btn));
  });
  $('loadParticipantsBtn').addEventListener('click', loadNonChatParticipants);
  $('chatListenBtn')      .addEventListener('click', toggleChatListening);
  $('viewParticipantsBtn').addEventListener('click', toggleParticipantsPanel);
  $('sortearBtn')         .addEventListener('click', doSorteo);
  $('clearHistoryBtn')    .addEventListener('click', clearHistory);
  $('closeCelebration')   .addEventListener('click', closeCelebration);
  loadWinnerHistory();
  updateActionArea(); // initial state
}

// ── Source toggling ────────────────────────────────────────────
function toggleSource(src, btn) {
  S.activeSources.has(src) ? S.activeSources.delete(src) : S.activeSources.add(src);
  btn.classList.toggle('active', S.activeSources.has(src));
  $('chatKeywordCard').style.display = S.activeSources.has('chat')        ? 'block' : 'none';
  $('manualListCard') .style.display = S.activeSources.has('manual')      ? 'block' : 'none';
  $('weightsCard')    .style.display = S.activeSources.has('suscriptores')? 'block' : 'none';
  if (!S.activeSources.has('chat') && S.chatListening) stopChatListening();
  updateActionArea();
}

// ── Dynamic action area ────────────────────────────────────────
function updateActionArea() {
  const hasChat    = S.activeSources.has('chat');
  const hasNonChat = ['seguidores','suscriptores','manual'].some(s => S.activeSources.has(s));

  const loadBtn = $('loadParticipantsBtn');
  const chatBtn = $('chatListenBtn');

  // Load / Añadir button
  if (hasNonChat) {
    loadBtn.style.display = '';
    loadBtn.textContent   = hasChat ? '📥 Añadir participantes' : '📥 Cargar Participantes';
    loadBtn.disabled = false;
  } else {
    loadBtn.style.display = 'none';
  }

  // Chat listen button
  if (hasChat) {
    chatBtn.style.display = '';
    if (S.chatListening) {
      chatBtn.textContent = '🛑 Detener Chat y Fijar';
      chatBtn.classList.add('listening');
    } else {
      chatBtn.textContent = '🎙️ Iniciar escucha';
      chatBtn.classList.remove('listening');
    }
  } else {
    chatBtn.style.display = 'none';
  }
}

// ── Non-chat participants (followers, subs, manual) ────────────
async function loadNonChatParticipants() {
  const btn = $('loadParticipantsBtn');
  btn.disabled = true; btn.textContent = '⏳ Cargando...';

  try {
    const map = new Map();
    const add = (login, displayName, source, tier = null, tierKey = null) => {
      if (!map.has(login)) map.set(login, { login, displayName, sources: new Set(), tier: null, _tierKey: null });
      const p = map.get(login);
      p.sources.add(source);
      if (tier)    p.tier    = tier;
      if (tierKey) p._tierKey = tierKey;
    };

    if (S.activeSources.has('seguidores')) {
      btn.textContent = '⏳ Cargando seguidores...';
      const followers = await fetchAllPages(c =>
        `channels/followers?broadcaster_id=${S.user.id}&first=100${c ? `&after=${c}` : ''}`);
      followers
        .filter(f => f.user_login !== S.user.login)
        .forEach(f => add(f.user_login, f.user_name, 'seguidores'));
    }

    if (S.activeSources.has('suscriptores')) {
      btn.textContent = '⏳ Cargando suscriptores...';
      const subs = await fetchAllPages(c =>
        `subscriptions?broadcaster_id=${S.user.id}&first=100${c ? `&after=${c}` : ''}`);
      subs
        .filter(s => s.user_login !== S.user.login)
        .forEach(s => add(s.user_login, s.user_name, 'suscriptores', tierLabel(s.tier), s.tier));
    }

    // Anti-bot filter
    if (S.antiBotThreshold > 0 && (S.antiBotSources.seguidores || S.antiBotSources.suscriptores)) {
      btn.textContent = '🤖 Verificando cuentas...';
      const logins    = Array.from(map.keys());
      const botLogins = await filterByAccountAge(logins);
      let filtered = 0;
      botLogins.forEach(l => {
        const p = map.get(l); if (!p) return;
        const isSeg = p.sources.has('seguidores')    && S.antiBotSources.seguidores;
        const isSub = p.sources.has('suscriptores')  && S.antiBotSources.suscriptores;
        if (isSeg || isSub) { map.delete(l); filtered++; }
      });
      if (filtered > 0) showToast(`🤖 Anti-bots: ${filtered} cuentas excluidas`, 'info');
    }

    S.sorteoLockedParticipants = Array.from(map.values()).map(p => ({
      login:       p.login,
      name:        p.displayName,
      sourceLabel: buildSourceLabel(p.sources, p.tier),
      _tierKey:    p._tierKey,
    }));

    if (S.activeSources.has('manual')) {
      const raw = $('manualList').value;
      const sep = $('separator').value.replace(/\\n/g,'\n').replace(/\\t/g,'\t');
      const manual = raw.split(sep).map(n=>n.trim()).filter(Boolean)
        .map(name => ({ login: null, name, sourceLabel: 'Manual', _tierKey: null }));
      S.sorteoLockedParticipants.push(...manual);
    }

    rebuildLoadedParticipants();
    btn.textContent = `✅ Añadidos (${S.sorteoLockedParticipants.length})`;
  } catch (e) {
    console.error(e); btn.textContent = '❌ Error';
    showToast(`❌ Error al cargar: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    setTimeout(() => { updateActionArea(); }, 3200);
  }
}

// ── Chat listening ─────────────────────────────────────────────
async function toggleChatListening() {
  if (S.chatListening) { stopChatListening(); return; }

  // Fresh capture
  S.sorteoChatParticipants.clear();
  S.chatListening = true;
  updateActionArea();
  updateChatListeningStatus();

  // Ensure connected
  if (!S.chatConnected) {
    const ok = await ensureChatConnected();
    if (!ok) { S.chatListening = false; updateActionArea(); return; }
  }
}

async function stopChatListening() {
  S.chatListening = false;
  // Anti-bot filter for chat participants
  if (S.antiBotThreshold > 0 && S.antiBotSources.chat && S.sorteoChatParticipants.size > 0) {
    const chatLogins = Array.from(S.sorteoChatParticipants.keys());
    const botLogins  = await filterByAccountAge(chatLogins);
    if (botLogins.size > 0) {
      botLogins.forEach(l => S.sorteoChatParticipants.delete(l));
      showToast(`🤖 Chat anti-bots: ${botLogins.size} cuentas excluidas`, 'info');
      rebuildLoadedParticipants();
    }
  }
  updateActionArea();
  $('chatStatusText').style.display = 'none';
}

function updateChatListeningStatus() {
  const el  = $('chatStatusText');
  const kw  = $('chatKeyword').value.trim();
  const cnt = S.sorteoChatParticipants.size;
  if (S.chatListening) {
    el.style.display = 'block';
    el.textContent = `Escuchando chat${kw ? ` '${kw}'` : ''}. Participantes actuales: ${cnt}`;
  } else {
    el.style.display = 'none';
  }
}

// ── Rebuild combined participant list ──────────────────────────
function rebuildLoadedParticipants() {
  const chatList    = Array.from(S.sorteoChatParticipants.values());
  const lockedLogins = new Set(S.sorteoLockedParticipants.map(p=>p.login).filter(Boolean));
  const uniqueChat  = chatList.filter(p => !lockedLogins.has(p.login));
  S.loadedParticipants = [...S.sorteoLockedParticipants, ...uniqueChat];
  updateCount();
  if (S.participantsPanelVisible) renderParticipantsInline();
}

function updateCount() {
  $('participantCount').textContent = `(${S.loadedParticipants.length})`;
}

// ── Participants panel (inline toggle) ─────────────────────────
function toggleParticipantsPanel() {
  S.participantsPanelVisible = !S.participantsPanelVisible;
  $('participantsPanel').classList.toggle('hidden', !S.participantsPanelVisible);
  $('viewParticipantsBtn').textContent = S.participantsPanelVisible
    ? '🙈 Ocultar participantes' : '👥 Ver participantes';
  if (S.participantsPanelVisible) renderParticipantsInline();
}

function renderParticipantsInline() {
  const list = $('participantsPanelList');
  $('participantsPanelCount').textContent = S.loadedParticipants.length;
  if (!S.loadedParticipants.length) {
    list.innerHTML = '<p class="muted small-text" style="padding:6px 0">No hay participantes cargados</p>';
    return;
  }
  list.innerHTML = S.loadedParticipants.map(p => `
    <div class="plist-item">
      <span class="plist-name">${esc(p.name)}</span>
      <span class="plist-src">${esc(p.sourceLabel)}</span>
    </div>`).join('');
}

// ── Helpers for participants ───────────────────────────────────
function tierLabel(tier) {
  return { '1000':'Tier 1','2000':'Tier 2','3000':'Tier 3' }[tier] || tier;
}
function buildSourceLabel(sources, tier) {
  const parts = [];
  if (sources.has('seguidores'))   parts.push('Follow');
  if (sources.has('suscriptores')) parts.push(tier || 'Subs');
  if (sources.has('chat'))         parts.push('Chat');
  return parts.join('+') || 'Manual';
}

// ── Sorteo ─────────────────────────────────────────────────────
async function doSorteo() {
  if (!S.loadedParticipants.length) { alert('⚠️ Primero carga los participantes.'); return; }
  const n   = Math.max(1, parseInt($('numWinners').value) || 1);
  const btn = $('sortearBtn');
  btn.disabled = true;

  // Build pool with weights applied
  const weightedPool = applyWeights([...S.loadedParticipants]);
  const shuffled     = weightedPool.sort(() => Math.random() - .5);

  // Pick n unique winners
  const winners = [];
  const seen    = new Set();
  for (const p of shuffled) {
    const key = p.login || p.name;
    if (!seen.has(key)) { seen.add(key); winners.push(p); if (winners.length >= n) break; }
  }

  // Attach ticket count to each winner for display
  winners.forEach(w => { w._tickets = getTicketsForParticipant(w); });

  const names = S.loadedParticipants.map(p => p.name);
  await animateSorteo(names, winners[0].name);
  displayWinnersSmall(winners);
  showCelebration(winners);
  saveHistory(winners);
  S.session.sorteoCount++;
  btn.disabled = false;
}

async function animateSorteo(names, finalWinner) {
  const overlay = $('sorteoOverlay'), nameEl = $('sorteoName');
  overlay.classList.remove('hidden');
  return new Promise(resolve => {
    let delay = 40, elapsed = 0;
    const total = 3200;
    const tick = () => {
      nameEl.textContent = names[Math.floor(Math.random() * names.length)];
      elapsed += delay;
      if (elapsed < total) {
        if (elapsed > 1600) delay = Math.min(delay * 1.06, 280);
        setTimeout(tick, delay);
      } else {
        nameEl.textContent = finalWinner;
        setTimeout(() => { overlay.classList.add('hidden'); resolve(); }, 900);
      }
    };
    tick();
  });
}

function getTicketsForParticipant(p) {
  if (S.weightsEnabled && p._tierKey) return S.weightTier[p._tierKey] || 1;
  return 1;
}

// Returns the source label for a winner, appending ticket info only if extras are active
function formatWinnerSource(w) {
  let label = w.sourceLabel;
  const extras = [];
  if (S.weightsEnabled && w._tickets > 1) extras.push(`${w._tickets} entradas`);
  if (extras.length) label += ' · ' + extras.join(', ');
  return label;
}

function displayWinnersSmall(winners) {
  const box = $('winnerBox');
  box.classList.add('has-winner');
  if (winners.length === 1) {
    box.innerHTML = `
      <div class="winner-result">
        <span class="winner-crown">👑</span>
        <div class="winner-tag">GANADOR</div>
        <div class="winner-name">${esc(winners[0].name)}</div>
        <div class="winner-source">Fuente: ${esc(formatWinnerSource(winners[0]))}</div>
      </div>`;
  } else {
    box.innerHTML = `
      <div class="winner-result">
        <span class="winner-crown">🏆</span>
        <div class="winner-tag">GANADORES</div>
        ${winners.map((w,i)=>`<div class="winner-name" style="font-size:15px;margin:3px 0">${i+1}. ${esc(w.name)}</div>`).join('')}
      </div>`;
  }
}

// ─── Celebration overlay ───────────────────────────────────────
function showCelebration(winners) {
  $('celebrationLabel') .textContent = winners.length === 1 ? 'GANADOR' : 'GANADORES';
  $('celebrationSource').textContent = winners.length === 1
    ? `Fuente: ${formatWinnerSource(winners[0])}`
    : `${winners.length} ganadores`;
  if (winners.length === 1) {
    $('celebrationName').textContent = winners[0].name;
  } else {
    $('celebrationName').innerHTML = winners.map((w,i)=>`${i+1}. ${esc(w.name)}`).join('<br>');
  }
  $('celebrationOverlay').classList.remove('hidden');
  startConfetti();
}

function closeCelebration() {
  $('celebrationOverlay').classList.add('hidden');
  stopConfetti();
}

function startConfetti() {
  stopConfetti();
  const canvas = $('celebrationCanvas'), ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth; canvas.height = window.innerHeight;
  const colors = ['#9146FF','#BF94FF','#FFD700','#FF4500','#00CED1','#FF69B4','#00C853','#ffffff'];
  const pieces = Array.from({length:220}, () => ({
    x:  Math.random() * canvas.width, y: -20 - Math.random() * canvas.height * .6,
    w:  Math.random() * 12 + 5,       h: Math.random() * 7 + 4,
    color: colors[Math.floor(Math.random() * colors.length)],
    vx: (Math.random()-.5)*3.5, vy: Math.random()*2.5+1,
    ang: Math.random()*360,     vAng: (Math.random()-.5)*10,
  }));
  const draw = () => {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    pieces.forEach(p => {
      ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.ang*Math.PI/180);
      ctx.fillStyle = p.color; ctx.globalAlpha = .88;
      ctx.fillRect(-p.w/2,-p.h/2,p.w,p.h); ctx.restore();
      p.x+=p.vx; p.y+=p.vy; p.ang+=p.vAng; p.vy+=.05;
      if (p.y > canvas.height+20) { p.y=-20; p.x=Math.random()*canvas.width; p.vy=Math.random()*2.5+1; p.vx=(Math.random()-.5)*3.5; }
    });
    S.celebrationFrame = requestAnimationFrame(draw);
  };
  draw();
}

function stopConfetti() {
  if (S.celebrationFrame) { cancelAnimationFrame(S.celebrationFrame); S.celebrationFrame = null; }
  const canvas = $('celebrationCanvas');
  if (canvas) canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
}

// ─── History ───────────────────────────────────────────────────
async function saveHistory(winners) {
  const entry = {
    winners:     winners.map(w=>({ name:w.name, sourceLabel:w.sourceLabel })),
    sourceLabel: winners.length===1 ? winners[0].sourceLabel : `${winners.length} ganadores`,
    ts:          Date.now(),
  };
  S.winnerHistory.unshift(entry);
  if (S.winnerHistory.length > 50) S.winnerHistory.length = 50;
  await window.api.storeSet('winner_history', S.winnerHistory);
  renderHistory();
}

async function loadWinnerHistory() {
  S.winnerHistory = await window.api.storeGet('winner_history') || [];
  renderHistory();
}

function renderHistory() {
  const list = $('historyList');
  if (!S.winnerHistory.length) { list.innerHTML = '<p class="muted small-text">Sin sorteos todavía</p>'; return; }
  list.innerHTML = S.winnerHistory.slice(0,15).map(e => {
    const names = e.winners.map(w => typeof w === 'string' ? w : w.name).join(', ');
    return `<div class="history-item">
      <span class="history-name">${esc(names)}</span>
      <span class="history-src">${esc(e.sourceLabel || '')}</span>
    </div>`;
  }).join('');
}

async function clearHistory() {
  S.winnerHistory = [];
  await window.api.storeSet('winner_history', []);
  renderHistory();
}

// ═══════════════════════════════════════════════════════════════
// CHAT — IRC WebSocket (shared, used by chat page AND sorteos)
// ═══════════════════════════════════════════════════════════════

function setupChat() {
  $('clearChatBtn').addEventListener('click', () => {
    S.chatMessageBuffer = [];
    $('chatMessages').innerHTML = '';
  });
  $('closeInspector').addEventListener('click', () => $('userInspector').classList.add('hidden'));

  // Chat mode toggle buttons
  $('btnSubMode')  .addEventListener('click', () => toggleChatMode('sub'));
  $('btnEmoteMode').addEventListener('click', () => toggleChatMode('emote'));

  // Persist autoScroll on change
  $('autoScroll').addEventListener('change', saveChatSettings);

  // ── Chat send input ───────────────────────────────────────────
  const input     = $('chatInput');
  const counter   = $('chatInputCount');
  const sendBtn   = $('chatSendBtn');

  // Live character counter with colour warnings
  input.addEventListener('input', () => {
    const len = input.value.length;
    counter.textContent = `${len}/500`;
    counter.className = 'chat-input-count' +
      (len >= 500 ? ' limit' : len >= 400 ? ' warn' : '');
  });

  // Send on Enter (not Shift+Enter)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
  });

  sendBtn.addEventListener('click', sendChatMessage);
}

// Send a chat message via Helix API (POST /chat/messages)
// Twitch procesa el mensaje por su pipeline normal →
// el WebSocket lo recibe de vuelta como PRIVMSG con ID real y todos los tags.
async function sendChatMessage() {
  const input   = $('chatInput');
  const sendBtn = $('chatSendBtn');
  const text    = input.value.trim();
  if (!text) return;

  sendBtn.disabled = true;
  try {
    const res = await fetch(`${HELIX}/chat/messages`, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${S.token}`,
        'Client-Id':     CLIENT_ID,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify({
        broadcaster_id: S.user.id,
        sender_id:      S.user.id,
        message:        text,
      }),
    });

    if (res.status === 401 || res.status === 403) {
      showToast('⚠️ Necesitas volver a iniciar sesión (scope user:write:chat)', 'error');
      return;
    }
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d?.message || res.status);
    }

    // Éxito — el mensaje llegará vía WebSocket echo con su ID real
    input.value = '';
    $('chatInputCount').textContent = '0/500';
    $('chatInputCount').className = 'chat-input-count';
  } catch(e) {
    showToast(`❌ Error al enviar: ${e.message}`, 'error');
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
}


// ─── Twitch Chat Modes (Real API — subscriber-only / emote-only) ─────

async function fetchChatModes() {
  try {
    const res = await helix(`chat/settings?broadcaster_id=${S.user.id}&moderator_id=${S.user.id}`);
    const s   = res.data?.[0];
    if (s) {
      S.chatModes.sub   = s.subscriber_mode ?? false;
      S.chatModes.emote = s.emote_mode      ?? false;
      updateChatModeUI();
    }
  } catch(e) { console.error('fetchChatModes:', e); }
}

async function toggleChatMode(mode) {
  const btn    = mode === 'sub' ? $('btnSubMode') : $('btnEmoteMode');
  const newVal = !S.chatModes[mode];
  const body   = mode === 'sub'
    ? { subscriber_mode: newVal }
    : { emote_mode:      newVal };

  btn.disabled = true;
  try {
    const res = await fetch(`${HELIX}/chat/settings?broadcaster_id=${S.user.id}&moderator_id=${S.user.id}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${S.token}`,
        'Client-Id':     CLIENT_ID,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) {
      showToast('⚠️ Necesitas volver a iniciar sesión para usar esta función', 'error');
      return;
    }
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d?.message || res.status);
    }
    S.chatModes[mode] = newVal;
    updateChatModeUI();
    const label = mode === 'sub' ? 'Solo subs' : 'Solo emotes';
    showToast(`${newVal ? '✅' : '🚫'} Modo ${label} ${newVal ? 'activado' : 'desactivado'}`, 'info');
  } catch(e) {
    showToast(`❌ Error al cambiar modo: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

function updateChatModeUI() {
  $('btnSubMode')  .classList.toggle('active', S.chatModes.sub);
  $('btnEmoteMode').classList.toggle('active', S.chatModes.emote);
}

async function saveChatSettings() {
  await window.api.storeSet('chat_settings', {
    autoScroll: $('autoScroll').checked,
  });
}

function reapplyFilters() {
  const box = $('chatMessages');
  box.innerHTML = '';
  S.chatMessageBuffer.forEach(msg => renderChatMessage(msg));
  if ($('autoScroll').checked) box.scrollTop = box.scrollHeight;
}

async function ensureChatConnected() {
  if (S.chatConnected) return true;
  updateChatPageStatus();

  return new Promise(resolve => {
    const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    S.chatWs = ws;

    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send(`PASS oauth:${S.token}`);
      ws.send(`NICK ${S.user.login}`);
      ws.send(`JOIN #${S.user.login}`);
    };

    ws.onmessage = ({ data }) => {
      data.split('\r\n').filter(Boolean).forEach(line => {
        if (line.startsWith('PING')) { ws.send('PONG :tmi.twitch.tv'); return; }
        if (line.includes('Welcome, GLHF') || line.includes(':End of /NAMES')) {
          S.chatConnected = true;
          updateChatPageStatus();
          resolve(true);
        }
        const msg = parseIRC(line);
        if (msg) { processIncomingMessage(msg); return; }
        const sys = parseIRCSystemMsg(line);
        if (sys) {
          if (sys.targetMsgId) markMessageDeleted(sys.targetMsgId);
          if (sys.targetLogin) markUserMessagesDeleted(sys.targetLogin);
          renderSystemMessage(sys);
        }
      });
    };

    ws.onclose = () => {
      S.chatConnected = false; S.chatWs = null;
      if (S.chatListening) stopChatListening();
      updateChatPageStatus();
      resolve(false);
    };
    ws.onerror = () => resolve(false);
  });
}

// Processes all incoming messages (both for display and sorteo capture)
function processIncomingMessage(msg) {
  // General tracking
  S.chatParticipants.set(msg.login, msg.displayName);

  // Message history for inspector (keep last 50 per user)
  if (!S.messageHistory.has(msg.login)) S.messageHistory.set(msg.login, []);
  const hist = S.messageHistory.get(msg.login);
  hist.push({ text: msg.message, time: new Date().toLocaleTimeString('es-ES', { hour:'2-digit', minute:'2-digit' }) });
  if (hist.length > 50) hist.shift();

  // Add to buffer (for re-rendering on filter change)
  S.chatMessageBuffer.push(msg);
  if (S.chatMessageBuffer.length > 300) S.chatMessageBuffer.shift();

  // Real-time anti-bot: timeout users whose account is too new
  if (S.antiBotThreshold > 0 && S.antiBotSources.chat
      && !msg.isBroadcaster && !msg.isMod
      && !S.antiBotChecked.has(msg.login)) {
    checkAndBotAction(msg);
  }

  // Display in chat page
  renderChatMessage(msg);
  $('chatParticipantCount').textContent = `${S.chatParticipants.size} usuarios vistos`;

  // Sorteo chat listening (broadcaster excluded)
  if (S.chatListening && !msg.isBroadcaster && !S.sorteoChatParticipants.has(msg.login)) {
    const kw = $('chatKeyword').value.trim().toLowerCase();
    if (!kw || msg.message.toLowerCase().includes(kw)) {
      S.sorteoChatParticipants.set(msg.login, {
        login:       msg.login,
        name:        msg.displayName,
        sourceLabel: 'Chat',
        _tierKey:    null,
      });
      rebuildLoadedParticipants();
      updateChatListeningStatus();
    }
  }
}

// Real-time anti-bot: check account age and timeout if too new
async function checkAndBotAction(msg) {
  if (!msg.userId) return;
  S.antiBotChecked.add(msg.login); // mark as checked immediately to avoid double-checking
  try {
    let userData = S.userCache.get(msg.userId);
    if (!userData) {
      const res = await helix(`users?id=${msg.userId}`);
      userData  = res.data?.[0];
      if (userData) S.userCache.set(msg.userId, userData);
    }
    if (!userData?.created_at) return;

    const ageMs       = Date.now() - new Date(userData.created_at).getTime();
    const thresholdMs = S.antiBotThreshold * 3600000;
    if (ageMs < thresholdMs) {
      const ageDays = Math.floor(ageMs / 86400000);
      // Timeout 1 hora — más seguro que un ban permanente
      await timeoutUser(msg.userId, msg.login, 3600);
      showToast(`🤖 Bot detectado: ${msg.login} (cuenta de ${ageDays}d) → timeout 1h`, 'info');
    }
  } catch(e) { console.error('Anti-bot realtime:', e); }
}

function updateChatPageStatus() {
  const badge = $('chatBadge');
  if (!badge) return;
  badge.className   = `status-badge ${S.chatConnected ? 'online' : 'offline'}`;
  badge.textContent = S.chatConnected ? '● Chat Conectado' : 'Conectando chat...';
}

// ─── Message parsing ───────────────────────────────────────────
function parseIRC(raw) {
  if (!raw.includes('PRIVMSG')) return null;
  try {
    let tagStr = '', rest = raw;
    if (raw.startsWith('@')) {
      const sp = raw.indexOf(' ');
      tagStr = raw.slice(1, sp); rest = raw.slice(sp + 1);
    }
    const tags = {};
    tagStr.split(';').forEach(t => {
      const i = t.indexOf('=');
      if (i > -1) tags[t.slice(0,i)] = t.slice(i+1);
    });
    const m = rest.match(/^:(\w+)!\w+@[\w.]+\.tmi\.twitch\.tv PRIVMSG #(\w+) :(.*)$/);
    if (!m) return null;
    const badges = tags['badges'] || '';
    return {
      id:           tags['id']           || null,
      userId:       tags['user-id']      || null,
      login:        m[1],
      displayName:  tags['display-name'] || m[1],
      message:      m[3].trim(),
      color:        tags['color']        || autoColor(m[1]),
      emotesTag:    tags['emotes']       || null,
      isBroadcaster:badges.includes('broadcaster'),
      isMod:        tags['mod'] === '1'  || badges.includes('moderator'),
      isSub:        tags['subscriber'] === '1' || badges.includes('subscriber'),
      isVip:        badges.includes('vip'),
    };
  } catch { return null; }
}

// ─── IRC System Messages (mod events, subs, raids…) ──────────
// Parses: CLEARCHAT, CLEARMSG, USERNOTICE, NOTICE
function parseIRCSystemMsg(raw) {
  // Extract tags if present
  let tagStr = '', rest = raw;
  if (raw.startsWith('@')) {
    const sp = raw.indexOf(' ');
    tagStr = raw.slice(1, sp);
    rest   = raw.slice(sp + 1);
  }
  const tags = {};
  tagStr.split(';').forEach(t => {
    const i = t.indexOf('=');
    if (i > -1) tags[t.slice(0,i)] = t.slice(i+1);
  });

  // ─ CLEARCHAT ─ ban, timeout, or full chat clear
  if (rest.includes(' CLEARCHAT ')) {
    const m = rest.match(/CLEARCHAT #\w+ ?:?(.*)$/);
    const targetUser = m?.[1]?.trim();
    const duration   = tags['ban-duration'];

    if (!targetUser) {
      return { type: 'clear', icon: '🧹', text: 'El chat ha sido limpiado por un moderador.' };
    } else if (duration) {
      const dur = parseInt(duration);
      const durLabel = dur >= 3600 ? `${dur/3600}h` : dur >= 60 ? `${dur/60}min` : `${dur}s`;
      return { type: 'timeout', icon: '⏱️', text: `${targetUser} ha recibido un timeout de ${durLabel}.` };
    } else {
      return { type: 'ban', icon: '🔨', text: `${targetUser} ha sido baneado.` };
    }
  }

  // ─ CLEARMSG ─ single message deleted
  if (rest.includes(' CLEARMSG ')) {
    const m    = rest.match(/CLEARMSG #\w+ :(.*)$/);
    const user = tags['login'] || 'alguien';
    const text = m?.[1]?.trim();
    return {
      type: 'clearmsg',
      icon: '🧹',
      text: `Mensaje de ${user} eliminado${text ? `: “${text.slice(0, 60)}${text.length > 60 ? '…' : ''}”` : '.'}`
    };
  }

  // ─ USERNOTICE ─ subs, resubs, gifts, raids, bits…
  if (rest.includes(' USERNOTICE ')) {
    const msgId    = tags['msg-id']    || '';
    const sysMsg   = tags['system-msg']?.replace(/\\s/g, ' ').replace(/\\n/g,'') || '';
    const login    = tags['login']     || '';
    const dispName = tags['display-name'] || login;

    const subIcons = { sub: '⭐', resub: '⭐', subgift: '🎁', submysterygift: '🎁', giftpaidupgrade: '🎁' };
    const icon = {
      sub:              '⭐',
      resub:            '⭐',
      subgift:          '🎁',
      submysterygift:   '🎁',
      giftpaidupgrade:  '🎁',
      raid:             '⚔️',
      unraid:           '🔙',
      ritual:           '🔔',
      bitsbadgetier:    '💰',
    }[msgId] || '🔔';

    if (!sysMsg && !login) return null; // Not a displayable event

    let text = sysMsg;
    if (!text) {
      if (msgId === 'raid') {
        const viewers = tags['msg-param-viewerCount'] || '?';
        text = `¡${dispName} está haciendo un raid con ${viewers} viewers!`;
      } else {
        text = `Evento de ${dispName}: ${msgId}`;
      }
    }

    return { type: 'usernotice', icon, text };
  }

  // ─ NOTICE ─ general channel notices
  if (rest.includes(' NOTICE ')) {
    const m    = rest.match(/NOTICE #\w+ :(.*)$/);
    const text = m?.[1]?.trim();
    if (!text) return null;
    // Skip verbose / unimportant notices
    if (['msg_banned', 'msg_channel_suspended'].includes(tags['msg-id'])) return null;
    return { type: 'notice', icon: 'ℹ️', text };
  }

  return null;
}

function autoColor(name) {
  const p = ['#FF4500','#2E8B57','#DAA520','#FF69B4','#1E90FF','#8A2BE2','#00CED1','#FF6347','#7FFF00','#DC143C'];
  let h = 0; for (const c of name) h = (h << 5) - h + c.charCodeAt(0);
  return p[Math.abs(h) % p.length];
}

// ─── Chat rendering ────────────────────────────────────────────
function renderChatMessage(msg) {

  const box = $('chatMessages');
  const el  = document.createElement('div');
  el.className = 'chat-msg';
  if (msg.id)    el.dataset.msgId    = msg.id;
  if (msg.login) el.dataset.msgLogin = msg.login;

  // Badges
  let badges = '';
  if (msg.isBroadcaster) badges += '<span class="msg-badge" title="Broadcaster">🎙️</span>';
  else if (msg.isMod)    badges += '<span class="msg-badge" title="Moderador">⚔️</span>';
  if (msg.isSub)         badges += '<span class="msg-badge" title="Suscriptor">⭐</span>';
  if (msg.isVip)         badges += '<span class="msg-badge" title="VIP">💎</span>';

  const time    = new Date().toLocaleTimeString('es-ES', { hour:'2-digit', minute:'2-digit' });
  const msgHtml = renderMessageText(msg.message, msg.emotesTag);

  el.innerHTML =
    `<span class="msg-time">${time}</span>` +
    `<span class="msg-badges">${badges}</span>` +
    `<span class="msg-user" style="color:${msg.color}">${esc(msg.displayName)}</span>` +
    `<span class="msg-colon">:</span>` +
    `<span class="msg-text">${msgHtml}</span>` +
    `<span class="msg-actions">` +
      `<button class="msg-action-btn" title="Borrar mensaje">🧹</button>` +
      `<button class="msg-action-btn" title="Timeout">⏱️</button>` +
      `<button class="msg-action-btn" title="Ban">🔨</button>` +
    `</span>`;

  // Username click → inspector
  el.querySelector('.msg-user').addEventListener('click', () =>
    openUserInspector(msg.login, msg.userId, msg.displayName, msg.color)
  );

  // Action buttons
  const [purgeBtn, toBtn, banBtn] = el.querySelectorAll('.msg-action-btn');
  purgeBtn.addEventListener('click', e => {
    e.stopPropagation();
    purgeMessage(msg.id, msg.login);
    markMessageDeleted(msg.id); // mark immediately on our side
  });
  toBtn .addEventListener('click', e => { e.stopPropagation(); showTimeoutMenu(e.currentTarget, msg.userId, msg.login); });
  banBtn.addEventListener('click', e => { e.stopPropagation(); confirmBan(msg.userId, msg.login); });

  box.appendChild(el);
  while (box.children.length > 300) box.removeChild(box.firstChild);
  if ($('autoScroll').checked) box.scrollTop = box.scrollHeight;
}

// Renders moderation/event system messages in the chat
function renderSystemMessage(sys) {
  const box = $('chatMessages');
  const el  = document.createElement('div');
  el.className = `chat-system-msg chat-sys-${sys.type}`;
  const time = new Date().toLocaleTimeString('es-ES', { hour:'2-digit', minute:'2-digit' });
  el.innerHTML =
    `<span class="msg-time">${time}</span>` +
    `<span class="sys-icon">${sys.icon}</span>` +
    `<span class="sys-text">${esc(sys.text)}</span>`;
  box.appendChild(el);
  while (box.children.length > 300) box.removeChild(box.firstChild);
  if ($('autoScroll').checked) box.scrollTop = box.scrollHeight;
}

// Mark a single message as deleted (by msg-id data attribute)
function markMessageDeleted(msgId) {
  if (!msgId) return;
  const el = document.querySelector(`.chat-msg[data-msg-id="${msgId}"]`);
  if (!el || el.classList.contains('msg-deleted')) return;
  el.classList.add('msg-deleted');
}

// Mark all visible messages from a user as deleted (ban/timeout)
function markUserMessagesDeleted(login) {
  if (!login) return;
  document.querySelectorAll(`.chat-msg[data-msg-login="${login}"]`).forEach(el => {
    el.classList.add('msg-deleted');
  });
}

function renderMessageText(text, emotesTag) {
  if (!text) return '';
  if (!emotesTag) return renderWords(text);

  // Parse Twitch emote positions
  const reps = [];
  emotesTag.split('/').forEach(part => {
    const [id, ranges] = part.split(':');
    if (!id || !ranges) return;
    ranges.split(',').forEach(range => {
      const [s, e] = range.split('-').map(Number);
      const word = text.slice(s, e + 1);
      const url  = `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/1.0`;
      reps.push({ start: s, end: e + 1, html: `<img class="chat-emote" src="${url}" alt="${esc(word)}" title="${esc(word)}">` });
    });
  });
  reps.sort((a, b) => a.start - b.start);

  let result = '', pos = 0;
  for (const r of reps) {
    if (r.start > pos) result += renderWords(text.slice(pos, r.start));
    result += r.html;
    pos = r.end;
  }
  result += renderWords(text.slice(pos));
  return result;
}

function renderWords(text) {
  // Replace known 7TV/BTTV emote names with images; escape everything else
  return text.split(/(\s+)/).map(token => {
    if (/^\s+$/.test(token)) return ' ';
    const emote = S.emotes.get(token);
    if (emote) return `<img class="chat-emote" src="${emote.url}" alt="${esc(token)}" title="${esc(token)} [${emote.provider.toUpperCase()}]">`;
    return esc(token);
  }).join('');
}

// ─── Emote loading (7TV + BTTV) ───────────────────────────────
async function loadEmotes() {
  const add = (name, url, provider) => S.emotes.set(name, { url, provider });

  // 7TV Global emotes
  try {
    const r = await fetch('https://7tv.io/v3/emote-sets/global');
    const d = await r.json();
    (d.emotes || []).forEach(e =>
      add(e.name, `https://cdn.7tv.app/emote/${e.id}/1x.webp`, '7tv'));
  } catch {}

  // 7TV Channel emotes
  if (S.user?.id) {
    try {
      const r = await fetch(`https://7tv.io/v3/users/twitch/${S.user.id}`);
      const d = await r.json();
      (d.emote_set?.emotes || []).forEach(e =>
        add(e.name, `https://cdn.7tv.app/emote/${e.id}/1x.webp`, '7tv'));
    } catch {}
  }

  // BTTV Global emotes
  try {
    const r = await fetch('https://api.betterttv.net/3/cached/emotes/global');
    const d = await r.json();
    d.forEach(e => add(e.code, `https://cdn.betterttv.net/emote/${e.id}/1x`, 'bttv'));
  } catch {}

  // BTTV Channel emotes
  if (S.user?.id) {
    try {
      const r = await fetch(`https://api.betterttv.net/3/cached/users/twitch/${S.user.id}`);
      const d = await r.json();
      [...(d.channelEmotes||[]), ...(d.sharedEmotes||[])].forEach(e =>
        add(e.code, `https://cdn.betterttv.net/emote/${e.id}/1x`, 'bttv'));
    } catch {}
  }
}

// ─── AJUSTES ───────────────────────────────────────────────────
function setupAjustes() {
  if (!S.user) return;
  $('ajustesAvatar').src       = S.user.profile_image_url || '';
  $('ajustesName').textContent  = S.user.display_name     || '';
  $('ajustesLogin').textContent = `@${S.user.login}`      || '';
}

// ═══════════════════════════════════════════════════════════════
// TOAST NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 320);
  }, 3500);
}

// ═══════════════════════════════════════════════════════════════
// CHAT MODERATION ACTIONS
// ═══════════════════════════════════════════════════════════════

async function purgeMessage(msgId, login) {
  if (!msgId) { showToast('⚠️ ID de mensaje no disponible', 'error'); return; }
  try {
    const res = await fetch(
      `${HELIX}/moderation/chat?broadcaster_id=${S.user.id}&moderator_id=${S.user.id}&message_id=${msgId}`,
      { method: 'DELETE', headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID } }
    );
    if (res.status === 204) showToast(`🧹 Mensaje de ${login} eliminado`, 'success');
    else { const d = await res.json().catch(()=>{}); throw new Error(d?.message || res.status); }
  } catch(e) { showToast(`❌ Error al borrar: ${e.message}`, 'error'); }
}

async function timeoutUser(userId, login, duration) {
  try {
    const res = await fetch(
      `${HELIX}/moderation/bans?broadcaster_id=${S.user.id}&moderator_id=${S.user.id}`,
      {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { user_id: userId, duration, reason: 'Timeout via Streamer Tools' } }),
      }
    );
    if (res.ok) {
      const label = duration >= 3600 ? `${duration/3600}h` : `${duration/60}m`;
      showToast(`⏱️ ${login} en timeout (${label})`, 'success');
    } else { const d = await res.json().catch(()=>{}); throw new Error(d?.message || res.status); }
  } catch(e) { showToast(`❌ Error al hacer timeout: ${e.message}`, 'error'); }
}

async function banUser(userId, login) {
  try {
    const res = await fetch(
      `${HELIX}/moderation/bans?broadcaster_id=${S.user.id}&moderator_id=${S.user.id}`,
      {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { user_id: userId, reason: 'Ban via Streamer Tools' } }),
      }
    );
    if (res.ok) showToast(`🔨 ${login} baneado`, 'success');
    else { const d = await res.json().catch(()=>{}); throw new Error(d?.message || res.status); }
  } catch(e) { showToast(`❌ Error al banear: ${e.message}`, 'error'); }
}

function confirmBan(userId, login) {
  if (!userId) { showToast('⚠️ ID de usuario no disponible', 'error'); return; }
  if (confirm(`¿Banear a ${login}?\n\nEsta acción es permanente.`)) banUser(userId, login);
}

let _timeoutMenu = null;
function showTimeoutMenu(btn, userId, login) {
  if (_timeoutMenu) { _timeoutMenu.remove(); _timeoutMenu = null; }
  if (!userId) { showToast('⚠️ ID de usuario no disponible', 'error'); return; }
  const options = [
    { label: '1 minuto',   secs: 60    },
    { label: '5 minutos',  secs: 300   },
    { label: '10 minutos', secs: 600   },
    { label: '30 minutos', secs: 1800  },
    { label: '1 hora',     secs: 3600  },
    { label: '24 horas',   secs: 86400 },
  ];
  const menu = document.createElement('div');
  menu.className = 'timeout-menu';
  menu.innerHTML = options.map(o => `<button class="timeout-opt" data-secs="${o.secs}">${o.label}</button>`).join('');
  document.body.appendChild(menu);
  _timeoutMenu = menu;
  const rect = btn.getBoundingClientRect();
  menu.style.top  = `${rect.bottom + 4}px`;
  menu.style.left = `${rect.left}px`;
  menu.querySelectorAll('.timeout-opt').forEach(opt =>
    opt.addEventListener('click', () => {
      timeoutUser(userId, login, parseInt(opt.dataset.secs));
      menu.remove(); _timeoutMenu = null;
    })
  );
  setTimeout(() => {
    const away = (e) => { if (!menu.contains(e.target)) { menu.remove(); _timeoutMenu = null; document.removeEventListener('click', away); } };
    document.addEventListener('click', away);
  }, 0);
}

// ═══════════════════════════════════════════════════════════════
// USER INSPECTOR
// ═══════════════════════════════════════════════════════════════

async function openUserInspector(login, userId, displayName, color) {
  const panel   = $('userInspector');
  const content = $('inspectorContent');
  panel.classList.remove('hidden');
  content.innerHTML = '<div class="inspector-loading">Cargando...</div>';
  try {
    let userData = userId ? S.userCache.get(userId) : null;
    if (!userData && userId) {
      const res = await helix(`users?id=${userId}`);
      userData  = res.data?.[0] || null;
      if (userData) S.userCache.set(userId, userData);
    }
    const createdAt = userData?.created_at ? new Date(userData.created_at) : null;
    const ageDays   = createdAt ? Math.floor((Date.now() - createdAt.getTime()) / 86400000) : null;
    const ageColor  = ageDays === null ? '' : ageDays < 1 ? 'var(--danger)' : ageDays < 7 ? '#DAA520' : 'var(--text)';
    const ageLabel  = ageDays === null ? '—' : ageDays === 0 ? '⚠️ Hoy' : ageDays === 1 ? '1 día' : `${ageDays} días`;
    const history   = S.messageHistory.get(login) || [];
    content.innerHTML = `
      <div class="inspector-avatar-section">
        <img class="inspector-avatar" src="${userData?.profile_image_url || ''}" alt="" onerror="this.style.display='none'">
        <div>
          <div class="inspector-name" style="color:${color}">${esc(displayName)}</div>
          <div class="muted small-text">@${esc(login)}</div>
        </div>
      </div>
      <div class="inspector-stats">
        <div class="inspector-stat">
          <div class="inspector-stat-val" style="color:${ageColor}">${ageLabel}</div>
          <div class="inspector-stat-lbl">Antigüedad</div>
        </div>
        <div class="inspector-stat">
          <div class="inspector-stat-val">${history.length}</div>
          <div class="inspector-stat-lbl">Mensajes hoy</div>
        </div>
      </div>
      <div class="inspector-history-label">Mensajes recientes</div>
      <div class="inspector-history">
        ${history.length === 0
          ? '<p class="muted small-text" style="padding:4px 0">Sin mensajes en esta sesión</p>'
          : history.slice(-20).reverse().map(m =>
              `<div class="inspector-msg">
                <span class="inspector-msg-time">${m.time}</span>
                <span class="inspector-msg-text">${esc(m.text)}</span>
              </div>`
            ).join('')
        }
      </div>`;
  } catch(e) {
    content.innerHTML = '<p class="muted small-text" style="padding:12px">Error al cargar usuario</p>';
  }
}

// ═══════════════════════════════════════════════════════════════
// ANTI-BOT FILTER
// ═══════════════════════════════════════════════════════════════

function setupAntiBotSettings() {
  document.querySelectorAll('.antibot-opt').forEach(btn =>
    btn.addEventListener('click', () => {
      document.querySelectorAll('.antibot-opt').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    })
  );
  $('antibotApplyBtn').addEventListener('click', applyAntiBotSettings);
}

async function applyAntiBotSettings() {
  const active = document.querySelector('.antibot-opt.active');
  S.antiBotThreshold           = active ? parseInt(active.dataset.hours) : 0;
  S.antiBotSources.seguidores  = $('antibotSeg').checked;
  S.antiBotSources.suscriptores= $('antibotSub').checked;
  S.antiBotSources.chat        = $('antibotChat').checked;

  // Persist to store
  await window.api.storeSet('antibot_settings', {
    threshold:  S.antiBotThreshold,
    seguidores: S.antiBotSources.seguidores,
    suscriptores: S.antiBotSources.suscriptores,
    chat:       S.antiBotSources.chat,
  });

  const msg = S.antiBotThreshold === 0 ? 'Filtro desactivado' : `Filtrando cuentas < ${active.textContent}`;
  $('antibotStatus').textContent = `✅ ${msg}`;
  showToast(`🤖 Anti-bots: ${msg}`, 'info');
  setTimeout(() => { $('antibotStatus').textContent = ''; }, 4000);
}

async function filterByAccountAge(logins) {
  const filtered = new Set();
  if (!S.antiBotThreshold || !logins.length) return filtered;
  const threshold = S.antiBotThreshold * 3600000;
  const now = Date.now();
  for (let i = 0; i < logins.length; i += 100) {
    const batch = logins.slice(i, i + 100);
    try {
      const qs  = batch.map(l => `login=${encodeURIComponent(l)}`).join('&');
      const res = await fetch(`${HELIX}/users?${qs}`, {
        headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID }
      });
      const data = await res.json();
      (data.data || []).forEach(u => {
        if (u.created_at) {
          S.userCache.set(u.id, u);
          if (now - new Date(u.created_at).getTime() < threshold) filtered.add(u.login);
        }
      });
    } catch(e) { console.error('Anti-bot batch:', e); }
  }
  return filtered;
}

// ─── LOAD SAVED SETTINGS ──────────────────────────────────────
async function loadSavedSettings() {
  // ── Anti-bot settings ────────────────────────────────────────
  const antibot = await window.api.storeGet('antibot_settings');
  if (antibot) {
    // Restore threshold: activate matching button
    const hours = antibot.threshold ?? 0;
    document.querySelectorAll('.antibot-opt').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.hours) === hours);
    });
    // Restore checkboxes
    if ($('antibotSeg'))  $('antibotSeg') .checked = antibot.seguidores   ?? true;
    if ($('antibotSub'))  $('antibotSub') .checked = antibot.suscriptores ?? true;
    if ($('antibotChat')) $('antibotChat').checked = antibot.chat         ?? true;
    // Apply to state
    S.antiBotThreshold           = hours;
    S.antiBotSources.seguidores  = antibot.seguidores   ?? true;
    S.antiBotSources.suscriptores= antibot.suscriptores ?? true;
    S.antiBotSources.chat        = antibot.chat         ?? true;
    // Show persisted label
    if (hours > 0) {
      const btn = document.querySelector('.antibot-opt.active');
      if (btn) $('antibotStatus').textContent = `✅ Filtrando cuentas < ${btn.textContent}`;
      setTimeout(() => { $('antibotStatus').textContent = ''; }, 3500);
    }
  }

  // ── Chat filter settings ─────────────────────────────────────
  const chat = await window.api.storeGet('chat_settings');
  if (chat) {
    if ($('autoScroll')) $('autoScroll').checked = chat.autoScroll ?? true;
  }
}

// ═══════════════════════════════════════════════════════════════
// WEIGHTS (MULTIPLICADORES DE PROBABILIDAD)
// ═══════════════════════════════════════════════════════════════

function setupWeights() {
  $('weightsEnabled').addEventListener('change', () => { S.weightsEnabled = $('weightsEnabled').checked; });
  ['T1','T2','T3'].forEach(t => {
    const key = { T1:'1000', T2:'2000', T3:'3000' }[t];
    $(`weight${t}`).addEventListener('input', () => {
      S.weightTier[key] = Math.max(1, parseInt($(`weight${t}`).value) || 1);
    });
  });
}

function applyWeights(participants) {
  if (!S.weightsEnabled) return participants;
  const result = [];
  participants.forEach(p => {
    const weight = p._tierKey ? (S.weightTier[p._tierKey] || 1) : 1;
    for (let i = 0; i < weight; i++) result.push(p);
  });
  return result;
}

// ═══════════════════════════════════════════════════════════════
// VOD MARKERS
// ═══════════════════════════════════════════════════════════════

function setupMarker() {
  $('markerBtn').addEventListener('click', createStreamMarker);
}

async function createStreamMarker() {
  const desc = $('markerDesc').value.trim() || 'Marker';
  const btn  = $('markerBtn');
  btn.disabled = true;
  try {
    const res = await fetch(`${HELIX}/streams/markers`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${S.token}`, 'Client-Id': CLIENT_ID, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: S.user.id, description: desc }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || res.status);
    const pos    = data.data?.[0]?.position_seconds;
    const posStr = pos != null ? ` en ${formatDuration(pos * 1000)}` : '';
    showToast(`🎯 Marker creado${posStr}`, 'success');
    $('markerDesc').value = '';
    S.session.markerCount++;
  } catch(e) { showToast(`❌ Marker fallido: ${e.message}`, 'error'); }
  finally { btn.disabled = false; }
}

// ═══════════════════════════════════════════════════════════════
// SESSION TRACKING & POST-STREAM SUMMARY
// ═══════════════════════════════════════════════════════════════

function setupPostStream() {
  $('closePostStream').addEventListener('click', () => $('postStreamOverlay').classList.add('hidden'));
  $('summaryBtn')     .addEventListener('click', showPostStreamSummary);
  $('pssExport')      .addEventListener('click', exportSessionSummary);
}

function startSessionPoll() {
  if (S.sessionPollTimer) return;
  pollStreamStatus();
  S.sessionPollTimer = setInterval(pollStreamStatus, 60000);
}

async function pollStreamStatus() {
  try {
    const streamRes = await helix(`streams?user_id=${S.user.id}`);
    const stream    = streamRes.data?.[0] || null;
    const isLive    = !!stream;

    if (isLive && !S.session.active) {
      // Acaba de ponerse en directo
      const [fRes, sRes] = await Promise.all([
        helix(`channels/followers?broadcaster_id=${S.user.id}&first=1`).catch(() => ({ total: 0 })),
        helix(`subscriptions?broadcaster_id=${S.user.id}&first=1`).catch(()  => ({ total: 0 })),
      ]);
      S.session = {
        active: true, startTime: new Date(stream.started_at),
        startFollowers: fRes.total || 0, startSubs: sRes.total || 0,
        peakViewers: stream.viewer_count, sorteoCount: 0, markerCount: 0,
      };
      $('liveIndicator').classList.remove('hidden');
      $('markerArea')   .classList.remove('hidden');
      $('markerBtn')    .disabled = false;
      $('summaryBtn')   .classList.remove('hidden');
      showToast('🔴 ¡Stream detectado! Sesión iniciada', 'success');

    } else if (isLive && S.session.active) {
      if (stream.viewer_count > S.session.peakViewers) S.session.peakViewers = stream.viewer_count;
      $('sidebarViewers').textContent = stream.viewer_count.toLocaleString();

    } else if (!isLive && S.session.active) {
      // Stream finalizado
      S.session.active = false;
      $('liveIndicator').classList.add('hidden');
      $('markerArea')   .classList.add('hidden');
      $('markerBtn')    .disabled = true;
      showToast('📤 Stream finalizado. Generando resumen...', 'info');
      setTimeout(showPostStreamSummary, 1500);

    } else {
      $('liveIndicator').classList.add('hidden');
      $('markerArea')   .classList.add('hidden');
    }
  } catch(e) { console.error('Session poll:', e); }
}

async function showPostStreamSummary() {
  if (!S.session.startTime) { showToast('ℹ️ No hay sesión registrada todavía', 'info'); return; }
  let currentFollowers = S.session.startFollowers, currentSubs = S.session.startSubs;
  try {
    const [fRes, sRes] = await Promise.all([
      helix(`channels/followers?broadcaster_id=${S.user.id}&first=1`).catch(() => null),
      helix(`subscriptions?broadcaster_id=${S.user.id}&first=1`).catch(()  => null),
    ]);
    if (fRes?.total != null) currentFollowers = fRes.total;
    if (sRes?.total != null) currentSubs      = sRes.total;
  } catch(e) {}
  const duration     = formatDuration(Date.now() - S.session.startTime.getTime());
  const newFollowers = Math.max(0, currentFollowers - S.session.startFollowers);
  const newSubs      = Math.max(0, currentSubs      - S.session.startSubs);
  $('pssDuration')    .textContent = duration;
  $('pssPeakViewers') .textContent = S.session.peakViewers.toLocaleString();
  $('pssNewFollowers').textContent = `+${newFollowers.toLocaleString()}`;
  $('pssNewSubs')     .textContent = `+${newSubs.toLocaleString()}`;
  $('pssSorteos')     .textContent = S.session.sorteoCount;
  $('pssMarkers')     .textContent = S.session.markerCount;
  $('postStreamOverlay').classList.remove('hidden');
}

function exportSessionSummary() {
  const lines = [
    `📊 Resumen de sesión — Vik's Streamer Tools`,
    `⏱️  Duración:           ${$('pssDuration').textContent}`,
    `👁️  Pico de viewers:   ${$('pssPeakViewers').textContent}`,
    `❤️  Nuevos seguidores: ${$('pssNewFollowers').textContent}`,
    `⭐  Nuevos subs:       ${$('pssNewSubs').textContent}`,
    `🎉 Sorteos realizados: ${$('pssSorteos').textContent}`,
    `🎯 Markers creados:   ${$('pssMarkers').textContent}`,
  ];
  navigator.clipboard.writeText(lines.join('\n'))
    .then(() => showToast('📋 Resumen copiado al portapapeles', 'success'))
    .catch(() => showToast('❌ Error al copiar', 'error'));
}

function formatDuration(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

// ─── Helpers ────────────────────────────────────────────────────────
function $(id)   { return document.getElementById(id); }
function show(id){ $(id).classList.remove('hidden'); }
function hide(id){ $(id).classList.add('hidden'); }
function esc(str){
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
