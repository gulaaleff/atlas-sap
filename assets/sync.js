/* Atlas SAP · sincronização opcional por e-mail (Cloudflare Workers + D1).
 * Mantém o app 100% offline-first: sem URL da API ou sem login, nada muda no uso local.
 * Metadados e token ficam em chave separada ('atlas-sap-sync'), preservando 'atlas-sap-v1'. */
(function(){
  const SYNC_KEY = 'atlas-sap-sync';
  const DEBOUNCE_MS = 2500;
  const SCHEMA_VER = 2;

  const defaultMeta = () => ({
    token: null,
    syncEmail: null,
    syncRev: 0,
    lastSyncAt: null,
    dirty: false,
    prefUpdatedAt: 0
  });

  let meta = defaultMeta();
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    if (raw) meta = Object.assign(defaultMeta(), JSON.parse(raw));
  } catch (e) {}

  let uiState = {
    step: 'email',     // 'email' | 'code'
    pendingEmail: '',
    busy: false,
    statusKey: '',     // chave de i18n (sy_st_*)
    errorKey: '',      // chave de i18n (sy_err_*)
    errorText: ''
  };

  let pushTimer = null;
  let syncing = false;
  let queuedPush = false;
  let hooks = null;

  const apiBase = () => {
    const raw = (typeof window !== 'undefined' && window.ATLAS_SYNC_API) ? String(window.ATLAS_SYNC_API) : '';
    return raw.trim().replace(/\/+$/, '');
  };

  function saveMeta() {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(meta)); } catch (e) {}
  }

  function tr(k, v) {
    if (hooks && hooks.t) return hooks.t(k, v);
    return k;
  }

  function escHtml(s) {
    return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function setStatus(statusKey, errorKey, errorText) {
    uiState.statusKey = statusKey || '';
    uiState.errorKey = errorKey || '';
    uiState.errorText = errorText || '';
    updatePanelUI();
    updateRailDot();
  }

  /* ===== MERGE DETERMINÍSTICO ===== */
  function mergeState(local, remote, localPrefAt, remotePrefAt) {
    const a = local || {};
    const b = remote || {};
    const out = Object.assign({}, a);

    out.v = SCHEMA_VER;
    out.xp = Math.max(Number(a.xp) || 0, Number(b.xp) || 0);

    // days: união ordenada
    const daysSet = new Set([
      ...(Array.isArray(a.days) ? a.days : []),
      ...(Array.isArray(b.days) ? b.days : [])
    ]);
    out.days = Array.from(daysSet).filter(d => typeof d === 'string').sort();

    // ch: união por chave (done: a || b, preservar notas não vazias e atividades)
    const ch = {};
    const aCh = (a.ch && typeof a.ch === 'object') ? a.ch : {};
    const bCh = (b.ch && typeof b.ch === 'object') ? b.ch : {};
    const chKeys = new Set([...Object.keys(aCh), ...Object.keys(bCh)]);
    for (const k of chKeys) {
      const ca = aCh[k] || {};
      const cb = bCh[k] || {};
      const na = typeof ca.note === 'string' ? ca.note.trim() : '';
      const nb = typeof cb.note === 'string' ? cb.note.trim() : '';
      let note = '';
      if (na && !nb) note = ca.note;
      else if (nb && !na) note = cb.note;
      else if (na && nb) {
        if (na === nb) note = ca.note;
        else if (na.includes(nb)) note = ca.note;
        else if (nb.includes(na)) note = cb.note;
        else note = ca.note + '\n---\n' + cb.note;
      }
      const act = Object.assign({}, cb.act || {}, ca.act || {});
      ch[k] = {
        done: !!(ca.done || cb.done),
        act,
        note
      };
    }
    out.ch = ch;

    // tq: união por tema e questão (preservar respondidas)
    const tq = {};
    const aTq = (a.tq && typeof a.tq === 'object') ? a.tq : {};
    const bTq = (b.tq && typeof b.tq === 'object') ? b.tq : {};
    const tqKeys = new Set([...Object.keys(aTq), ...Object.keys(bTq)]);
    for (const k of tqKeys) {
      const qa = (aTq[k] && typeof aTq[k] === 'object') ? aTq[k] : {};
      const qb = (bTq[k] && typeof bTq[k] === 'object') ? bTq[k] : {};
      const mergedQ = Object.assign({}, qb);
      for (const qk of Object.keys(qa)) {
        if (qa[qk] !== undefined) mergedQ[qk] = qa[qk];
      }
      tq[k] = mergedQ;
    }
    out.tq = tq;

    // tqSeen, chalSeen, order: união booleana
    for (const mapKey of ['tqSeen', 'chalSeen', 'order']) {
      const ma = (a[mapKey] && typeof a[mapKey] === 'object') ? a[mapKey] : {};
      const mb = (b[mapKey] && typeof b[mapKey] === 'object') ? b[mapKey] : {};
      const res = {};
      const keys = new Set([...Object.keys(ma), ...Object.keys(mb)]);
      for (const k of keys) {
        if (ma[k] || mb[k]) res[k] = true;
      }
      out[mapKey] = res;
    }

    // chal: união preservando módulos concluídos
    const chal = {};
    const aChal = (a.chal && typeof a.chal === 'object') ? a.chal : {};
    const bChal = (b.chal && typeof b.chal === 'object') ? b.chal : {};
    const chalKeys = new Set([...Object.keys(bChal), ...Object.keys(aChal)]);
    for (const k of chalKeys) {
      if (aChal[k] !== undefined && aChal[k] !== null) chal[k] = aChal[k];
      else if (bChal[k] !== undefined && bChal[k] !== null) chal[k] = bChal[k];
    }
    out.chal = chal;

    // cards: maior box; em empate, data `last` mais recente (depois `due`)
    const cards = {};
    const aCards = (a.cards && typeof a.cards === 'object') ? a.cards : {};
    const bCards = (b.cards && typeof b.cards === 'object') ? b.cards : {};
    const cardKeys = new Set([...Object.keys(aCards), ...Object.keys(bCards)]);
    for (const k of cardKeys) {
      const ca = aCards[k];
      const cb = bCards[k];
      if (ca && !cb) { cards[k] = ca; continue; }
      if (cb && !ca) { cards[k] = cb; continue; }
      const boxA = Number(ca.box) || 0;
      const boxB = Number(cb.box) || 0;
      if (boxA > boxB) cards[k] = ca;
      else if (boxB > boxA) cards[k] = cb;
      else {
        const lastA = String(ca.last || '');
        const lastB = String(cb.last || '');
        if (lastA > lastB) cards[k] = ca;
        else if (lastB > lastA) cards[k] = cb;
        else {
          const dueA = String(ca.due || '');
          const dueB = String(cb.due || '');
          cards[k] = dueA >= dueB ? ca : cb;
        }
      }
    }
    out.cards = cards;

    // preferências: dispositivo com prefUpdatedAt mais recente
    const tLocal = Number(localPrefAt || a.prefUpdatedAt || 0);
    const tRemote = Number(remotePrefAt || b.prefUpdatedAt || 0);
    const prefSrc = tRemote > tLocal ? b : a;
    out.theme = prefSrc.theme || a.theme || 'system';
    out.lang = prefSrc.lang || a.lang || 'pt';
    out.curMod = prefSrc.curMod || a.curMod || 'sd';
    out.seenVer = prefSrc.seenVer !== undefined ? prefSrc.seenVer : (a.seenVer !== undefined ? a.seenVer : null);
    out.prefUpdatedAt = Math.max(tLocal, tRemote);

    return out;
  }

  /* ===== HTTP ===== */
  async function apiFetch(path, options) {
    const base = apiBase();
    if (!base) throw Object.assign(new Error('API not configured'), { code: 'no_api' });
    const headers = Object.assign({ 'Content-Type': 'application/json' }, (options && options.headers) || {});
    if (meta.token) headers.Authorization = 'Bearer ' + meta.token;
    const res = await fetch(base + path, Object.assign({}, options, { headers }));
    let data = null;
    try { data = await res.json(); } catch (e) {}
    return { status: res.status, ok: res.ok, data };
  }

  function buildPayloadState(state) {
    const copy = Object.assign({}, state);
    if (meta.prefUpdatedAt) copy.prefUpdatedAt = meta.prefUpdatedAt;
    return copy;
  }

  function applyMerged(merged) {
    meta.prefUpdatedAt = merged.prefUpdatedAt || Date.now();
    saveMeta();
    if (hooks && hooks.applyState) hooks.applyState(merged);
  }

  /* ===== FLUXO DE SINCRONIZAÇÃO ===== */
  async function pullAndMerge(isFirstLogin) {
    if (!hooks || !meta.token || !apiBase()) return;
    if (!navigator.onLine) {
      setStatus('sy_st_offline');
      return;
    }

    syncing = true;
    setStatus('sy_st_syncing');
    try {
      const res = await apiFetch('/progress', { method: 'GET' });
      if (res.status === 401) {
        clearSession(false);
        setStatus('', 'sy_err_session');
        return;
      }
      if (!res.ok) {
        setStatus('', 'sy_err_generic');
        return;
      }

      const remote = res.data || { revision: 0, state: null };
      const localState = hooks.getState();

      if (!remote.state) {
        meta.syncRev = 0;
        saveMeta();
        await pushNow(false);
        return;
      }

      const merged = mergeState(localState, remote.state, meta.prefUpdatedAt, remote.state.prefUpdatedAt);
      const localJson = JSON.stringify(buildPayloadState(localState));
      const remoteJson = JSON.stringify(remote.state);
      const mergedJson = JSON.stringify(merged);

      meta.syncRev = Number(remote.revision) || 0;
      meta.lastSyncAt = new Date().toISOString();

      if (mergedJson !== localJson) {
        applyMerged(merged);
      }

      if (mergedJson !== remoteJson || isFirstLogin || meta.dirty) {
        saveMeta();
        await pushNow(mergedJson !== localJson && !isFirstLogin);
      } else {
        meta.dirty = false;
        saveMeta();
        setStatus('sy_st_synced');
      }
    } catch (e) {
      setStatus(navigator.onLine ? '' : 'sy_st_offline', navigator.onLine ? 'sy_err_network' : '');
    } finally {
      syncing = false;
    }
  }

  async function pushNow(resolvedConflict) {
    if (!hooks || !meta.token || !apiBase()) return;
    if (!navigator.onLine) {
      meta.dirty = true;
      saveMeta();
      setStatus('sy_st_offline');
      return;
    }

    const state = buildPayloadState(hooks.getState());
    try {
      const res = await apiFetch('/progress', {
        method: 'PUT',
        body: JSON.stringify({
          schemaVersion: SCHEMA_VER,
          baseRevision: meta.syncRev || 0,
          state
        })
      });

      if (res.status === 401) {
        clearSession(false);
        setStatus('', 'sy_err_session');
        return;
      }

      if (res.status === 409 && res.data && res.data.current) {
        const cur = res.data.current;
        if (cur.state) {
          const merged = mergeState(state, cur.state, meta.prefUpdatedAt, cur.state.prefUpdatedAt);
          meta.syncRev = Number(cur.revision) || 0;
          applyMerged(merged);
          const retry = await apiFetch('/progress', {
            method: 'PUT',
            body: JSON.stringify({
              schemaVersion: SCHEMA_VER,
              baseRevision: meta.syncRev,
              state: buildPayloadState(merged)
            })
          });
          if (retry.ok && retry.data) {
            meta.syncRev = Number(retry.data.revision) || meta.syncRev;
            meta.lastSyncAt = retry.data.updatedAt || new Date().toISOString();
            meta.dirty = false;
            saveMeta();
            setStatus('sy_st_conflict');
            return;
          }
        }
        setStatus('', 'sy_err_conflict');
        return;
      }

      if (res.status === 413) {
        setStatus('', 'sy_err_too_large');
        return;
      }

      if (!res.ok) {
        meta.dirty = true;
        saveMeta();
        setStatus('', 'sy_err_generic');
        return;
      }

      meta.syncRev = Number(res.data.revision) || (meta.syncRev + 1);
      meta.lastSyncAt = res.data.updatedAt || new Date().toISOString();
      meta.dirty = false;
      saveMeta();
      setStatus(resolvedConflict ? 'sy_st_conflict' : 'sy_st_synced');
    } catch (e) {
      meta.dirty = true;
      saveMeta();
      setStatus(navigator.onLine ? '' : 'sy_st_offline', navigator.onLine ? 'sy_err_network' : '');
    }
  }

  function schedulePush(isPrefChange) {
    if (isPrefChange) {
      meta.prefUpdatedAt = Date.now();
    }
    if (!meta.token || !apiBase()) {
      if (isPrefChange) saveMeta();
      return;
    }

    meta.dirty = true;
    saveMeta();

    if (!navigator.onLine) {
      setStatus('sy_st_offline');
      return;
    }

    clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      if (syncing) {
        queuedPush = true;
        return;
      }
      syncing = true;
      setStatus('sy_st_syncing');
      try {
        await pushNow(false);
      } finally {
        syncing = false;
        if (queuedPush) {
          queuedPush = false;
          schedulePush(false);
        }
      }
    }, DEBOUNCE_MS);
  }

  async function requestCode(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      setStatus('', 'sy_err_email');
      return;
    }
    uiState.busy = true;
    uiState.errorKey = '';
    updatePanelUI();
    try {
      const res = await apiFetch('/auth/request', {
        method: 'POST',
        body: JSON.stringify({ email: clean })
      });
      if (res.ok) {
        uiState.step = 'code';
        uiState.pendingEmail = clean;
        setStatus('sy_st_code_sent');
      } else if (res.status === 429) {
        setStatus('', 'sy_err_rate');
      } else if (res.status === 400) {
        setStatus('', 'sy_err_email');
      } else {
        setStatus('', 'sy_err_generic');
      }
    } catch (e) {
      setStatus(navigator.onLine ? '' : 'sy_st_offline', navigator.onLine ? 'sy_err_network' : '');
    } finally {
      uiState.busy = false;
      updatePanelUI();
    }
  }

  async function verifyCode(code) {
    const clean = String(code || '').trim();
    if (!/^\d{6}$/.test(clean)) {
      setStatus('', 'sy_err_code_fmt');
      return;
    }
    uiState.busy = true;
    uiState.errorKey = '';
    updatePanelUI();
    try {
      const res = await apiFetch('/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ email: uiState.pendingEmail, code: clean })
      });
      if (res.ok && res.data && res.data.token) {
        meta.token = res.data.token;
        meta.syncEmail = res.data.email || uiState.pendingEmail;
        meta.syncRev = 0;
        meta.dirty = false;
        saveMeta();
        uiState.step = 'email';
        uiState.pendingEmail = '';
        await pullAndMerge(true);
      } else if (res.status === 401) {
        setStatus('', 'sy_err_code_invalid');
      } else {
        setStatus('', 'sy_err_generic');
      }
    } catch (e) {
      setStatus(navigator.onLine ? '' : 'sy_st_offline', navigator.onLine ? 'sy_err_network' : '');
    } finally {
      uiState.busy = false;
      updatePanelUI();
    }
  }

  function clearSession(keepStatus) {
    clearTimeout(pushTimer);
    meta.token = null;
    meta.syncEmail = null;
    meta.syncRev = 0;
    meta.lastSyncAt = null;
    meta.dirty = false;
    saveMeta();
    uiState.step = 'email';
    uiState.pendingEmail = '';
    if (!keepStatus) setStatus('');
    updateRailDot();
  }

  async function logout() {
    if (meta.token && apiBase() && navigator.onLine) {
      try { await apiFetch('/auth/logout', { method: 'POST' }); } catch (e) {}
    }
    clearSession(false);
    setStatus('sy_st_logged_out');
  }

  async function forceSync() {
    if (!meta.token || syncing) return;
    await pullAndMerge(false);
  }

  /* ===== UI ===== */
  function formatTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString(hooks ? hooks.locale() : undefined, {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function statusSummary() {
    if (!navigator.onLine) return { text: tr('sy_st_offline'), cls: '' };
    if (uiState.statusKey === 'sy_st_conflict') return { text: tr('sy_st_conflict'), cls: 'on' };
    if (uiState.statusKey === 'sy_st_syncing') return { text: tr('sy_st_syncing'), cls: 'on' };
    if (uiState.statusKey === 'sy_st_synced') return { text: tr('sy_st_synced'), cls: 'good' };
    if (uiState.statusKey === 'sy_st_code_sent') return { text: tr('sy_st_code_sent'), cls: 'on' };
    if (uiState.statusKey === 'sy_st_logged_out') return { text: tr('sy_st_logged_out'), cls: '' };
    if (meta.token && meta.dirty) return { text: tr('sy_st_pending'), cls: 'xp' };
    if (meta.token && meta.lastSyncAt) return { text: tr('sy_st_last', { t: formatTime(meta.lastSyncAt) }), cls: 'good' };
    return { text: '', cls: '' };
  }

  function renderPanel() {
    if (!apiBase()) {
      return `<div class="panel sync-box">
        <div class="row" style="justify-content:space-between"><h3>${tr('sy_title')}</h3><span class="chip">${tr('sy_optional')}</span></div>
        <p class="muted">${tr('sy_not_cfg')}</p>
      </div>`;
    }

    const st = statusSummary();
    const errMsg = uiState.errorKey ? `<p class="sync-err">${escHtml(tr(uiState.errorKey))}</p>` : '';

    if (meta.token && meta.syncEmail) {
      return `<div class="panel sync-box">
        <div class="row" style="justify-content:space-between">
          <h3>${tr('sy_title')}</h3>
          ${st.text ? `<span class="chip ${st.cls}">${escHtml(st.text)}</span>` : ''}
        </div>
        <p class="muted">${tr('sy_signed_in', { e: '<b>' + escHtml(meta.syncEmail) + '</b>' })}</p>
        ${errMsg}
        <div class="row">
          <button class="btn" type="button" id="syncNowBtn" ${syncing ? 'disabled' : ''}>${tr('sy_sync_now')}</button>
          <button class="btn ghost" type="button" id="syncOutBtn">${tr('sy_logout')}</button>
        </div>
      </div>`;
    }

    if (uiState.step === 'code') {
      return `<div class="panel sync-box">
        <div class="row" style="justify-content:space-between">
          <h3>${tr('sy_title')}</h3>
          ${st.text ? `<span class="chip ${st.cls}">${escHtml(st.text)}</span>` : ''}
        </div>
        <p class="muted">${tr('sy_code_lead', { e: '<b>' + escHtml(uiState.pendingEmail) + '</b>' })}</p>
        <form id="syncCodeForm" class="row">
          <label class="sr" for="syncCodeInp">${tr('sy_code_ph')}</label>
          <input id="syncCodeInp" class="sync-inp mono" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" required>
          <button class="btn" type="submit" ${uiState.busy ? 'disabled' : ''}>${tr('sy_verify')}</button>
          <button class="btn ghost" type="button" id="syncBackBtn">${tr('sy_change_email')}</button>
        </form>
        ${errMsg}
      </div>`;
    }

    return `<div class="panel sync-box">
      <div class="row" style="justify-content:space-between">
        <h3>${tr('sy_title')}</h3>
        <span class="chip">${tr('sy_optional')}</span>
      </div>
      <p class="muted">${tr('sy_lead')}</p>
      <form id="syncEmailForm" class="row">
        <label class="sr" for="syncEmailInp">${tr('sy_email_ph')}</label>
        <input id="syncEmailInp" class="sync-inp" type="email" autocomplete="email" placeholder="${tr('sy_email_ph')}" value="${escHtml(uiState.pendingEmail)}" required>
        <button class="btn" type="submit" ${uiState.busy ? 'disabled' : ''}>${tr('sy_send')}</button>
      </form>
      ${st.text ? `<p class="muted small">${escHtml(st.text)}</p>` : ''}
      ${errMsg}
    </div>`;
  }

  function wirePanel() {
    const emailForm = document.getElementById('syncEmailForm');
    if (emailForm) {
      emailForm.onsubmit = ev => {
        ev.preventDefault();
        const inp = document.getElementById('syncEmailInp');
        requestCode(inp ? inp.value : '');
      };
    }
    const codeForm = document.getElementById('syncCodeForm');
    if (codeForm) {
      codeForm.onsubmit = ev => {
        ev.preventDefault();
        const inp = document.getElementById('syncCodeInp');
        verifyCode(inp ? inp.value : '');
      };
    }
    const backBtn = document.getElementById('syncBackBtn');
    if (backBtn) {
      backBtn.onclick = () => {
        uiState.step = 'email';
        uiState.errorKey = '';
        updatePanelUI();
      };
    }
    const nowBtn = document.getElementById('syncNowBtn');
    if (nowBtn) nowBtn.onclick = () => forceSync();
    const outBtn = document.getElementById('syncOutBtn');
    if (outBtn) outBtn.onclick = () => logout();
  }

  function updatePanelUI() {
    const host = document.getElementById('syncSlot');
    if (!host) return;
    host.innerHTML = renderPanel();
    wirePanel();
  }

  function updateRailDot() {
    const el = document.getElementById('syncRailStatus');
    if (!el) return;
    if (!apiBase() || !meta.token) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    let label = tr('sy_rail_on');
    let cls = 'ok';
    if (!navigator.onLine) { label = tr('sy_rail_off'); cls = 'off'; }
    else if (syncing) { label = tr('sy_st_syncing'); cls = 'busy'; }
    else if (meta.dirty) { label = tr('sy_st_pending'); cls = 'busy'; }
    el.className = 'sync-pill ' + cls;
    el.textContent = label;
  }

  function init(appHooks) {
    hooks = appHooks;
    updateRailDot();

    window.addEventListener('online', () => {
      updateRailDot();
      updatePanelUI();
      if (meta.token && apiBase()) {
        if (meta.dirty) pullAndMerge(false);
        else updatePanelUI();
      }
    });

    window.addEventListener('offline', () => {
      updateRailDot();
      if (meta.token) setStatus('sy_st_offline');
    });

    // Sincronização inicial silenciosa ao abrir o app logado e online
    if (meta.token && apiBase() && navigator.onLine) {
      setTimeout(() => { pullAndMerge(false); }, 600);
    }
  }

  if (typeof window !== 'undefined') {
    window.AtlasSync = {
      init,
      onSave: (isPrefChange) => schedulePush(!!isPrefChange),
      renderSlot: () => `<div id="syncSlot">${renderPanel()}</div>`,
      wireSlot: () => wirePanel(),
      updateRail: () => updateRailDot(),
      mergeState
    };
  }
})();
