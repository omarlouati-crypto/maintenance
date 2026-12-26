/* Notifications gratuites avec ntfy.sh.
 * Le nom du canal vaut mot de passe : il n'est jamais écrit dans ce code, il est créé
 * au hasard et gardé dans Firestore (shared/config), lisible après connexion seulement.
 * Seul le téléphone qui enregistre envoie la notification. */
(function () {
  'use strict';
  var SERVER = 'https://ntfy.sh';
  var team = document.documentElement.classList.contains('team');
  function $(id) { return document.getElementById(id); }
  function cached() { try { return localStorage.getItem('gm_ntfy_topic') || ''; } catch (e) { return ''; } }

  function newTopic() {
    var abc = 'abcdefghijkmnpqrstuvwxyz23456789', r = crypto.getRandomValues(new Uint8Array(20));
    return 'bhs-' + Array.from(r, function (x) { return abc[x % abc.length]; }).join('');
  }

  // lit le canal partagé ; l'écran chef le crée s'il n'existe pas
  async function getTopic() {
    var c = window.__gmCloud;
    if (!c || !c.signedIn || !c.config) return cached();
    try {
      var t = await c.config('ntfy', team ? null : newTopic());
      if (t) localStorage.setItem('gm_ntfy_topic', t);
      return t || cached();
    } catch (e) { console.warn('[notif]', e); return cached(); }
  }

  var lastError = '';

  async function send(title, message, priority, tag) {
    var topic = await getTopic();
    if (!topic) return false;
    // deux façons d'envoyer (documentation ntfy) : JSON à la racine, puis adresse du canal
    var tries = [
      [SERVER, JSON.stringify({ topic: topic, title: title, message: message, priority: priority || 3, tags: [tag || 'wrench'] })],
      [SERVER + '/' + encodeURIComponent(topic) + '?' + new URLSearchParams({ title: title, priority: String(priority || 3), tags: tag || 'wrench' }), message]
    ];
    var errors = [];
    for (var k = 0; k < tries.length; k++) {
      try {
        var r = await fetch(tries[k][0], { method: 'POST', body: tries[k][1] });
        if (r.ok) return true;
        errors.push('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
        if (r.status === 429) break;
      } catch (e) {
        errors.push(String(e && e.message || e));
      }
    }
    lastError = errors.join(' | ');
    console.warn('[notif]', lastError);
    showToast('La notification n\'est pas partie');
    return false;
  }

  // ---- événements (les noms et les descriptions ne sont pas envoyés)
  var origInt = window.saveIntervention;
  window.saveIntervention = function (e) {
    var n = state.interventions.length, r = origInt.apply(this, arguments);
    if (state.interventions.length > n) {
      var i = state.interventions[0], urgent = i.priority === 'Urgente';
      send(urgent ? 'Panne URGENTE' : 'Nouvelle intervention', [i.code, i.trade, i.zone].filter(Boolean).join(' - '), urgent ? 5 : 3, urgent ? 'rotating_light' : 'wrench');
    }
    return r;
  };
  var origHo = window.saveHandover;
  window.saveHandover = function (e) {
    var n = state.handovers.length, r = origHo.apply(this, arguments);
    if (state.handovers.length > n) {
      var h = state.handovers[0], open = (h.items || []).filter(function (i) { return i.status !== 'Terminé'; });
      var u = open.filter(function (i) { return i.prio === 'Urgente'; }).length;
      send('Nouvelle passation', h.from + ' vers ' + h.to + ' : ' + open.length + ' point(s) en suspens, dont ' + u + ' urgent(s)', u ? 4 : 3, 'clipboard');
    }
    return r;
  };
  var origMv = window.addStockMovement;
  window.addStockMovement = function (itemId) {
    var it = state.stock.find(function (x) { return x.id === itemId; });
    var before = it ? stockStatusOf(it) : '';
    var res = origMv.apply(this, arguments);
    if (res && res.ok) {
      var after = stockStatusOf(res.item);
      if (after !== before && after !== 'OK') {
        send(after === 'Rupture' ? 'Rupture de stock' : 'Stock bas', res.item.ref + ' - ' + res.item.name + ' : ' + fmtQty(res.item.qty) + ' ' + (res.item.unit || ''), after === 'Rupture' ? 4 : 3, 'package');
      }
    }
    return res;
  };

  // ---- écran d'abonnement
  document.addEventListener('DOMContentLoaded', function () {
    var m = document.createElement('div');
    m.id = 'modal-notif'; m.className = 'modal-backdrop';
    m.innerHTML = '<div class="modal-box"><div class="modal-head"><h3 class="modal-title">🔔 Notifications</h3>' +
      '<button type="button" class="btn btn-light btn-sm" id="nt-close">✕</button></div><div class="modal-body">' +
      '<div style="font-size:12px;margin-bottom:8px;">Nom du canal de l\'équipe (à garder privé) :</div>' +
      '<input id="nt-topic" class="input" readonly>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">' +
      '<button type="button" class="btn btn-primary btn-sm" id="nt-copy">Copier le nom</button>' +
      '<button type="button" class="btn btn-save btn-sm" id="nt-test">Envoyer un test</button></div>' +
      '<div style="font-size:12px;margin-top:12px;line-height:1.6;">Dans l\'application <strong>ntfy</strong> : bouton <strong>+</strong>, colle le nom, puis <strong>S\'abonner</strong>.</div>' +
      '<div id="nt-msg" style="font-size:12px;margin-top:10px;"></div></div></div>';
    document.body.appendChild(m);
    $('nt-close').addEventListener('click', function () { closeModal('modal-notif'); });
    $('nt-copy').addEventListener('click', function () {
      if (!$('nt-topic').value) return;
      navigator.clipboard.writeText($('nt-topic').value).then(function () { $('nt-msg').textContent = 'Nom copié.'; }, function () { $('nt-topic').select(); $('nt-msg').textContent = 'Copie le texte sélectionné.'; });
    });
    $('nt-test').addEventListener('click', async function () {
      $('nt-msg').textContent = 'Envoi…';
      var ok = await send('Test', 'Les notifications de maintenance fonctionnent.', 3, 'white_check_mark');
      $('nt-msg').textContent = ok ? 'Envoyé. Regarde ton téléphone.' : 'Échec : ' + (lastError || 'aucun canal, connecte-toi avec le code équipe.');
    });
    var host = $('sec-dashboard');
    if (host) {
      var b = document.createElement('button');
      b.type = 'button'; b.id = 'nt-open'; b.className = 'btn btn-light';
      b.style.cssText = 'width:100%;margin-bottom:14px;';
      b.textContent = '🔔 Notifications';
      b.addEventListener('click', async function () {
        openModal('modal-notif');
        $('nt-msg').textContent = 'Chargement…';
        var t = await getTopic();
        $('nt-topic').value = t;
        $('nt-msg').textContent = t ? '' : (team ? 'Le chef doit d\'abord ouvrir cet écran. Connecte-toi aussi avec le code équipe.' : 'Connecte-toi d\'abord avec le code équipe (pastille ☁️).');
      });
      host.appendChild(b);
    }
  });
})();
