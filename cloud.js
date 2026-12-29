/* Gestion Maintenance : synchronisation cloud (Firebase Firestore)
 *
 * - Les données restent aussi dans le téléphone (mode hors ligne conservé).
 * - Les modifications sont fusionnées par enregistrement (id), pas écrasées :
 *   deux personnes peuvent travailler en même temps.
 * - Les QR "en direct" (#stock=live et #m=<id>) lisent des documents publics
 *   (public/stock et pub_machines/<id>) sans connexion.
 */
(function (root) {
  'use strict';

  var KEYS = ['machines', 'interventions', 'stock', 'movements', 'closures', 'handovers', 'purchases'];

  // ------------------------------------------------------------------
  // Fonctions pures (testées avec Node)
  // ------------------------------------------------------------------
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  function isEmptyVal(v) {
    if (v === undefined || v === null || v === '') return true;
    if (typeof v === 'object') return Object.keys(v).every(function (k) { return isEmptyVal(v[k]); });
    return false;
  }

  // Fusion à trois voies d'une liste d'enregistrements ayant un champ id.
  // bArr = dernier état connu du cloud, lArr = état local, rArr = état actuel du cloud.
  function mergeList(bArr, lArr, rArr) {
    bArr = bArr || []; lArr = lArr || []; rArr = rArr || [];
    var b = {}, l = {}, r = {};
    bArr.forEach(function (x) { b[x.id] = canon(x); });
    lArr.forEach(function (x) { l[x.id] = x; });
    rArr.forEach(function (x) { r[x.id] = x; });
    var out = [];
    // nouveautés locales d'abord
    lArr.forEach(function (x) {
      if (!(x.id in b) && !(x.id in r)) out.push(x);
    });
    // éléments du cloud
    rArr.forEach(function (x) {
      var inL = x.id in l, inB = x.id in b;
      if (inB && !inL) {
        // supprimé ici : on supprime sauf si quelqu'un l'a modifié entre-temps
        if (canon(x) === b[x.id]) return;
        out.push(x);
        return;
      }
      if (inL && inB && canon(l[x.id]) !== b[x.id]) { out.push(l[x.id]); return; } // modifié ici
      out.push(x);
    });
    // modifié ici mais supprimé dans le cloud : on garde la modification
    lArr.forEach(function (x) {
      if ((x.id in b) && !(x.id in r) && canon(x) !== b[x.id]) out.push(x);
    });
    return out;
  }

  function mergeValue(b, l, r) {
    if (b !== undefined && canon(l) !== canon(b)) return l;      // modifié ici
    if (!isEmptyVal(r)) return r;                                 // sinon valeur du cloud
    return l;
  }

  // Partie de l'état partagée dans le cloud
  function cloudView(s) {
    var v = {};
    KEYS.forEach(function (k) { v[k] = JSON.parse(JSON.stringify((s && s[k]) || [])); });
    v.purchaseContact = JSON.parse(JSON.stringify((s && s.purchaseContact) || { name: '', phone: '', email: '' }));
    v.settings = {
      stockPeriodStart: (s && s.settings && s.settings.stockPeriodStart) || '',
      directorBaseUrl: (s && s.settings && s.settings.directorBaseUrl) || ''
    };
    return v;
  }

  function mergeStates(base, local, remote) {
    var out = {};
    KEYS.forEach(function (k) {
      out[k] = mergeList(base && base[k], local && local[k], remote && remote[k]);
    });
    out.purchaseContact = mergeValue(base && base.purchaseContact, local && local.purchaseContact, remote && remote.purchaseContact);
    var bs = (base && base.settings) || {}, ls = (local && local.settings) || {}, rs = (remote && remote.settings) || {};
    out.settings = {
      stockPeriodStart: mergeValue(base ? bs.stockPeriodStart : undefined, ls.stockPeriodStart, rs.stockPeriodStart) || '',
      directorBaseUrl: mergeValue(base ? bs.directorBaseUrl : undefined, ls.directorBaseUrl, rs.directorBaseUrl) || ''
    };
    return cloudView(out);
  }

  var api = { canon: canon, mergeList: mergeList, mergeStates: mergeStates, cloudView: cloudView, KEYS: KEYS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ------------------------------------------------------------------
  // Partie navigateur
  // ------------------------------------------------------------------
  var CFG = {
    apiKey: 'AIzaSyCG3eZ6dZQDSoLk9_luqSZp6SrEtFIhGU4',
    authDomain: 'maintenance-hotel.firebaseapp.com',
    projectId: 'maintenance-hotel',
    storageBucket: 'maintenance-hotel.firebasestorage.app',
    messagingSenderId: '907029224253',
    appId: '1:907029224253:web:10170466c4ec0711018354'
  };
  var EMAIL = 'equipe@maintenance-hotel.app';
  var SDK = window.__GM_SDK || 'https://www.gstatic.com/firebasejs/10.14.1/';
  var LS_STATE = 'gestion_maintenance_v4_data';

  var DEVICE = (function () {
    try {
      var d = localStorage.getItem('gm_device');
      if (!d) { d = 'd' + Math.random().toString(36).slice(2, 10); localStorage.setItem('gm_device', d); }
      return d;
    } catch (e) { return 'd' + Math.random().toString(36).slice(2, 10); }
  })();

  var S = { fb: null, app: null, authI: null, db: null, user: null, base: null, rev: 0, timer: null,
            pushing: false, dirty: false, applying: false, unsub: null, liveUnsub: null,
            pub: {}, started: false, loginShown: false };

  window.__gmCloud = { live: false };
  try { if (localStorage.getItem('gm_cloud_live') === '1') window.__gmCloud.live = true; } catch (e) {}

  function hhmm() {
    var d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function isViewerHash() { return /^#(stock=|achat=|m=|dir=|directeur=)/.test(window.location.hash || ''); }

  // ---- pastille de statut
  function pill(txt, warn) {
    var el = document.getElementById('cloud-pill');
    if (!el) {
      var host = document.querySelector('.brand-sub');
      if (!host) return;
      el = document.createElement('span');
      el.id = 'cloud-pill';
      el.className = 'save-pill';
      el.style.cursor = 'pointer';
      el.addEventListener('click', onPillClick);
      host.appendChild(el);
    }
    el.textContent = txt;
    el.style.background = warn ? 'rgba(245,158,11,0.18)' : '';
    el.style.color = warn ? '#fcd34d' : '';
    el.style.borderColor = warn ? 'rgba(252,211,77,0.35)' : '';
  }

  function onPillClick() {
    if (!S.started) { window.gmCloudInit(); return; }
    if (!S.user) { showLogin(''); return; }
    schedule(true);
  }

  // ---- connexion équipe
  function showLogin(msg) {
    var el = document.getElementById('gm-login');
    if (!el) {
      el = document.createElement('div');
      el.id = 'gm-login';
      el.className = 'modal-backdrop';
      el.innerHTML =
        '<div class="modal-box" style="max-width:420px;">' +
        '<div class="modal-head"><h3 class="modal-title">Connexion équipe</h3>' +
        '<button type="button" class="btn btn-light btn-sm" id="gm-login-skip">✕</button></div>' +
        '<form class="modal-body" id="gm-login-form">' +
        '<p style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">Entre le code équipe pour partager les données avec tous les téléphones. Sans connexion, l\'application garde ses données sur ce téléphone seulement.</p>' +
        '<div class="field-group"><label class="field-label" for="gm-code">Code équipe</label>' +
        '<input type="password" id="gm-code" class="input" autocomplete="current-password" required /></div>' +
        '<div id="gm-login-msg" style="font-size:12px;color:var(--red);margin-bottom:8px;"></div>' +
        '<div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">Se connecter</button></div>' +
        '</form></div>';
      document.body.appendChild(el);
      el.querySelector('#gm-login-skip').addEventListener('click', function () { el.classList.remove('open'); });
      el.querySelector('#gm-login-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var code = document.getElementById('gm-code').value;
        document.getElementById('gm-login-msg').textContent = 'Connexion…';
        S.fb.auth.signInWithEmailAndPassword(S.authI, EMAIL, code).then(function () {
          document.getElementById('gm-code').value = '';
        }).catch(function (err) {
          var c = err && err.code;
          var m = 'Connexion impossible.';
          if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found' || c === 'auth/invalid-login-credentials') m = 'Code incorrect.';
          else if (c === 'auth/operation-not-allowed') m = 'La connexion par e-mail n\'est pas activée dans Firebase.';
          else if (c === 'auth/network-request-failed') m = 'Pas de connexion internet.';
          else if (c === 'auth/too-many-requests') m = 'Trop d\'essais. Réessaie dans quelques minutes.';
          document.getElementById('gm-login-msg').textContent = m;
        });
      });
    }
    document.getElementById('gm-login-msg').textContent = msg || '';
    el.classList.add('open');
  }
  function hideLogin() {
    var el = document.getElementById('gm-login');
    if (el) el.classList.remove('open');
  }

  // ---- SDK Firebase (chargé à la demande)
  async function loadSdk() {
    if (S.fb) return S.fb;
    var m = await Promise.all([
      import(SDK + 'firebase-app.js'),
      import(SDK + 'firebase-auth.js'),
      import(SDK + 'firebase-firestore.js')
    ]);
    S.fb = { app: m[0], auth: m[1], fs: m[2] };
    S.app = S.fb.app.initializeApp(CFG);
    S.authI = S.fb.auth.getAuth(S.app);
    S.db = S.fb.fs.getFirestore(S.app);
    return S.fb;
  }

  // ---- base locale (dernier état connu du cloud)
  function loadBase() {
    try { var raw = localStorage.getItem('gm_cloud_base'); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function saveBase() {
    try { localStorage.setItem('gm_cloud_base', JSON.stringify(S.base)); } catch (e) {}
  }
  function backupOnce() {
    try {
      if (!localStorage.getItem('gm_backup_before_cloud')) {
        var raw = localStorage.getItem(LS_STATE);
        if (raw) localStorage.setItem('gm_backup_before_cloud', raw);
      }
    } catch (e) {}
  }

  // ---- appliquer une vue cloud à l'état local
  function adopt(view) {
    KEYS.forEach(function (k) { state[k] = JSON.parse(JSON.stringify(view[k] || [])); });
    state.purchaseContact = JSON.parse(JSON.stringify(view.purchaseContact || { name: '', phone: '', email: '' }));
    state.settings.stockPeriodStart = (view.settings && view.settings.stockPeriodStart) || state.settings.stockPeriodStart || '';
    state.settings.directorBaseUrl = (view.settings && view.settings.directorBaseUrl) || '';
    try { state.stock.forEach(function (it) { syncItemQty(it); }); } catch (e) {}
    S.applying = true;
    try { persistAllData({ stampTime: false, showConfirmation: false }); } finally { S.applying = false; }
    var inp = document.getElementById('director-base-url-input');
    if (inp) inp.value = state.settings.directorBaseUrl || '';
  }

  function errPill(e) {
    var c = e && e.code;
    console.warn('[cloud]', e);
    if (c === 'permission-denied') pill('☁️ Accès refusé (règles Firebase)', true);
    else if (c === 'failed-precondition' || c === 'not-found') pill('☁️ Base Firestore non créée', true);
    else pill('☁️ Hors ligne : données gardées ici', true);
  }

  // ---- envoi + fusion (transaction)
  async function push() {
    if (!S.user || !S.fb) return;
    if (S.pushing) { S.dirty = true; return; }
    S.pushing = true;
    var fs = S.fb.fs, ref = fs.doc(S.db, 'shared', 'state'), out = null, localUsed = null;
    try {
      pill('☁️ Synchronisation…', true);
      await fs.runTransaction(S.db, async function (tx) {
        var snap = await tx.get(ref);
        var remote = null, rv = 0;
        if (snap.exists()) { var d = snap.data(); remote = JSON.parse(d.data); rv = d.rev || 0; }
        var local = cloudView(state);
        localUsed = local;
        var merged = remote ? mergeStates(S.base, local, remote) : local;
        if (remote && canon(merged) === canon(remote)) { out = { merged: remote, rv: rv }; return; }
        rv += 1;
        tx.set(ref, { data: JSON.stringify(merged), rev: rv, by: DEVICE, updatedAt: fs.serverTimestamp() });
        out = { merged: merged, rv: rv };
      });
      S.rev = out.rv;
      S.base = out.merged;
      saveBase();
      var cur = cloudView(state);
      var target = canon(cur) === canon(localUsed) ? out.merged : mergeStates(localUsed, cur, out.merged);
      if (canon(target) !== canon(cur)) adopt(target);
      if (canon(target) !== canon(out.merged)) S.dirty = true;
      window.__gmCloud.live = true;
      try { localStorage.setItem('gm_cloud_live', '1'); } catch (e) {}
      pill('☁️ Synchronisé ' + hhmm(), false);
      pushPublic().catch(function (e) { console.warn('[cloud] public', e); });
    } catch (e) {
      errPill(e);
    } finally {
      S.pushing = false;
      if (S.dirty) { S.dirty = false; schedule(); }
    }
  }

  function schedule(force) {
    if (!S.user || S.applying) return;
    clearTimeout(S.timer);
    S.timer = setTimeout(function () {
      if (force || !S.base || canon(cloudView(state)) !== canon(S.base)) push();
      if (force || canon(state.plans || []) !== canon(plansBase())) pushPlans();
    }, force ? 50 : 1500);
  }

  // ---- réception des changements des autres téléphones
  function onRemote(snap) {
    if (!snap.exists()) return;
    var d = snap.data();
    if (d.by === DEVICE && (d.rev || 0) <= S.rev) return;
    if (S.pushing) { S.dirty = true; return; }
    var remote;
    try { remote = JSON.parse(d.data); } catch (e) { return; }
    var local = cloudView(state);
    var merged = mergeStates(S.base, local, remote);
    S.base = remote;
    S.rev = d.rev || 0;
    saveBase();
    if (canon(merged) !== canon(local)) adopt(merged);
    if (canon(merged) !== canon(remote)) schedule();
    pill('☁️ Synchronisé ' + hhmm(), false);
  }

  function achatKey() {
    var r = crypto.getRandomValues(new Uint8Array(16));
    return window.__gmCloud.config('achat', Array.from(r, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''));
  }
  window.__gmCloud.achatLink = async function () {
    if (!S.user) return '';
    var key = await achatKey();
    if (!key) return '';
    await pushPublic();
    return window.location.origin + window.location.pathname.replace(/[^/]*$/, '') + 'achat.html#' + key;
  };

  // ---- documents publics pour les QR en direct
  async function pushPublic() {
    var fs = S.fb.fs, db = S.db;
    var rows = buildStockRows();
    var ordered = rows.filter(function (r) { return r.status !== 'OK'; }).concat(rows.filter(function (r) { return r.status === 'OK'; }));
    var cut = function (t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
    var stockDoc = JSON.stringify({
      d: localIso(), t: rows.length,
      i: ordered.map(function (r) { return [r.ref, cut(r.name, 40), r.unit, r.final, r.min]; })
    });
    if (S.pub.stock !== stockDoc) {
      await fs.setDoc(fs.doc(db, 'public', 'stock'), { data: stockDoc, updatedAt: fs.serverTimestamp() });
      S.pub.stock = stockDoc;
    }
    // page du service achat : document au nom impossible à deviner, sans noms ni notes internes
    var key = await achatKey();
    var achatDoc = JSON.stringify({
      p: (state.purchases || []).filter(function (p) { return p.status === 'Demandée' || p.status === 'Validée' || p.status === 'Commandée'; })
        .map(function (p) { return [p.code, p.date, cut(p.item, 80), p.qty, p.unit || '', p.priority === 'Urgente' ? 1 : 0, p.status, cut(p.supplier, 60), cut(p.reason, 120)]; })
    });
    if (key && S.pub.achat !== achatDoc) {
      await fs.setDoc(fs.doc(db, 'pub_machines', 'achat-' + key), { data: achatDoc, updatedAt: fs.serverTimestamp() });
      S.pub.achat = achatDoc;
    }
    var seen = {};
    for (var i = 0; i < state.machines.length; i++) {
      var m = state.machines[i];
      var p = buildDirectorPayloadForMachine(m);
      var all = (p.interventions || []).slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
      p.total = all.length;
      p.interventions = all.slice(0, 60).map(function (x) {
        return { code: x.code, date: x.date, status: x.status, priority: x.priority, zone: x.zone, technician: x.technician, description: cut(x.description, 400), parts: cut(x.parts, 200) };
      });
      var js = JSON.stringify(p);
      seen['m_' + m.id] = 1;
      if (S.pub['m_' + m.id] !== js) {
        await fs.setDoc(fs.doc(db, 'pub_machines', m.id), { data: js, updatedAt: fs.serverTimestamp() });
        S.pub['m_' + m.id] = js;
      }
    }
    for (var key in S.pub) {
      if (key.indexOf('m_') === 0 && !seen[key]) {
        try { await fs.deleteDoc(fs.doc(db, 'pub_machines', key.slice(2))); } catch (e) {}
        delete S.pub[key];
      }
    }
  }

  // ---- plan préventif : document séparé, pour qu'un téléphone resté sur une
  // ancienne version ne puisse pas l'effacer
  function isTeam() { return document.documentElement.classList.contains('team'); }
  function plansBase() { try { return JSON.parse(localStorage.getItem('gm_plans_base')) || []; } catch (e) { return []; } }
  function clone(v) { return JSON.parse(JSON.stringify(v || [])); }
  function adoptPlans(base, remote) {
    var cur = clone(state.plans);
    var target = mergeList(base, cur, remote);
    try { localStorage.setItem('gm_plans_base', JSON.stringify(remote)); } catch (e) {}
    if (canon(target) !== canon(cur)) {
      state.plans = target;
      S.applying = true;
      try { persistAllData({ stampTime: false, showConfirmation: false }); } finally { S.applying = false; }
    }
    return canon(target) !== canon(remote);
  }
  async function pushPlans() {
    if (!S.user || !S.fb || isTeam()) return;
    var fs = S.fb.fs, ref = fs.doc(S.db, 'shared', 'plans'), base = plansBase(), local = clone(state.plans), merged = local;
    try {
      await fs.runTransaction(S.db, async function (tx) {
        var snap = await tx.get(ref);
        var remote = snap.exists() ? JSON.parse(snap.data().data) : null;
        merged = remote ? mergeList(base, local, remote) : local;
        if (canon(merged) !== canon(remote || [])) tx.set(ref, { data: JSON.stringify(merged), updatedAt: fs.serverTimestamp() });
      });
      adoptPlans(local, merged);
    } catch (e) { errPill(e); }
  }
  function onPlans(snap) {
    if (!snap.exists()) return;
    var remote;
    try { remote = JSON.parse(snap.data().data); } catch (e) { return; }
    if (adoptPlans(plansBase(), remote)) schedule();
  }

  // preuve de connexion demandée par le relais de notification
  window.__gmCloud.idToken = async function () { return S.user && S.user.getIdToken ? S.user.getIdToken() : ''; };

  // ---- réglage partagé (document shared/config) : lit la valeur, ou enregistre "def" si absente
  window.__gmCloud.config = async function (key, def) {
    if (!S.user || !S.fb) return '';
    var fs = S.fb.fs, ref = fs.doc(S.db, 'shared', 'config'), value = '';
    await fs.runTransaction(S.db, async function (tx) {
      var snap = await tx.get(ref);
      var data = snap.exists() ? snap.data() : {};
      value = data[key] || '';
      if (!value && def) { value = def; var next = Object.assign({}, data); next[key] = def; tx.set(ref, next); }
    });
    return value;
  };

  // ---- démarrage de la synchronisation une fois connecté
  async function startSync() {
    try {
      backupOnce();
      S.base = loadBase();
      await push();
      if (S.unsub) { S.unsub(); S.unsub = null; }
      var fs = S.fb.fs;
      S.unsub = fs.onSnapshot(fs.doc(S.db, 'shared', 'state'), onRemote, errPill);
      if (!isTeam()) {
        await pushPlans();
        if (S.unsubPlans) S.unsubPlans();
        S.unsubPlans = fs.onSnapshot(fs.doc(S.db, 'shared', 'plans'), onPlans, errPill);
      }
    } catch (e) { errPill(e); }
  }
  function stopSync() {
    if (S.unsub) { S.unsub(); S.unsub = null; }
    if (S.unsubPlans) { S.unsubPlans(); S.unsubPlans = null; }
    clearTimeout(S.timer);
  }

  window.gmCloudInit = async function () {
    if (S.started || isViewerHash()) return;
    S.started = true;
    pill('☁️ Connexion…', true);
    try {
      await loadSdk();
      S.fb.auth.onAuthStateChanged(S.authI, function (u) {
        S.user = u;
        window.__gmCloud.signedIn = !!u;
        // garder le canal de notification en mémoire dès la connexion
        if (u) window.__gmCloud.config('ntfy').then(function (t) { if (t) localStorage.setItem('gm_ntfy_topic', t); }).catch(function () {});
        if (u) { hideLogin(); startSync(); }
        else {
          stopSync();
          pill('☁️ Non connecté : touche ici', true);
          if (!S.loginShown) { S.loginShown = true; showLogin(''); }
        }
      });
    } catch (e) {
      S.started = false;
      console.warn('[cloud] init', e);
      pill('☁️ Hors ligne : données gardées ici', true);
    }
  };

  // ---- vues publiques en direct (QR)
  window.gmLoadLive = async function (kind, id) {
    var box = document.getElementById('dir-view-content');
    var fail = function (t) { box.innerHTML = '<div class="empty-box"><div class="empty-desc" style="margin:0;">' + t + '</div></div>'; };
    try {
      await loadSdk();
      var fs = S.fb.fs;
      var ref = kind === 'stock' ? fs.doc(S.db, 'public', 'stock') : fs.doc(S.db, 'pub_machines', (kind === 'achat' ? 'achat-' : '') + id);
      if (S.liveUnsub) S.liveUnsub();
      S.liveUnsub = fs.onSnapshot(ref, function (snap) {
        if (!snap.exists()) { fail('Données introuvables. Ouvre l\'application sur un téléphone connecté pour les synchroniser.'); return; }
        var data = JSON.parse(snap.data().data);
        var live = '<div style="font-size:11px;color:var(--text-muted);margin-bottom:8px;">● Données en direct</div>';
        if (kind === 'achat') {
          box.innerHTML = live + window.renderAchatViewerHtml(data);
        } else if (kind === 'stock') {
          box.innerHTML = live + renderStockViewerHtml(data);
        } else {
          document.getElementById('dir-view-title').textContent = (data.code || '') + ' — ' + (data.name || 'Équipement');
          box.innerHTML = live + buildDirectorReportHtml(data);
        }
      }, function () { fail('Connexion impossible. Vérifie ton réseau puis recharge la page.'); });
    } catch (e) { fail('Connexion impossible. Vérifie ton réseau puis recharge la page.'); }
  };

  // ---- liens QR en direct
  if (typeof window.buildStockLink === 'function') {
    var origStock = window.buildStockLink;
    window.buildStockLink = async function () {
      if (window.__gmCloud.live) {
        var rows = buildStockRows();
        return { url: stockBaseUrl() + '#stock=live', used: rows.length, total: rows.length };
      }
      return origStock.apply(this, arguments);
    };
  }
  if (typeof window.buildDirectorUrlForMachine === 'function') {
    var origDir = window.buildDirectorUrlForMachine;
    window.buildDirectorUrlForMachine = function (m) {
      if (window.__gmCloud.live && m && m.id) {
        var base = (state.settings.directorBaseUrl || (window.location.origin + window.location.pathname)).replace(/#.*$/, '');
        return base + '#m=' + encodeURIComponent(m.id);
      }
      return origDir.apply(this, arguments);
    };
  }

  // ---- enregistrement local => envoi cloud
  if (typeof window.persistAllData === 'function') {
    var origPersist = window.persistAllData;
    window.persistAllData = function () {
      var r = origPersist.apply(this, arguments);
      if (!S.applying) schedule();
      return r;
    };
  }

  window.addEventListener('online', function () {
    if (!S.started) window.gmCloudInit(); else schedule(true);
  });
  window.addEventListener('hashchange', function () {
    if (!S.started && !isViewerHash()) window.gmCloudInit();
  });
})(typeof window !== 'undefined' ? window : this);
