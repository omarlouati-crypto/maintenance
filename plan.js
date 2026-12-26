/* Plan d'action : entretiens préventifs (écran chef) + PDF */
(function () {
  'use strict';
  if (document.documentElement.classList.contains('team')) return;

  var FREQ = { 'Hebdomadaire': { d: 7 }, 'Mensuel': { m: 1 }, 'Trimestriel': { m: 3 }, 'Semestriel': { m: 6 }, 'Annuel': { m: 12 }, 'Une fois': {} };
  var DOMAINS = HO_DOMAINS;
  var MODELS = [ // fréquences indicatives, à ajuster
    ['Nettoyage des filtres des climatiseurs', 'CVC & Froid', 'Mensuel', 'Filtres, évacuation des condensats'],
    ['Contrôle complet des climatiseurs', 'CVC & Froid', 'Semestriel', 'Échangeurs, pressions, intensité absorbée'],
    ['Chambres froides et frigos : condenseurs', 'CVC & Froid', 'Trimestriel', 'Dépoussiérage, joints, température'],
    ['Extincteurs : contrôle visuel', 'Incendie & Sécurité', 'Mensuel', 'Présence, pression, accès dégagé'],
    ['Extincteurs : vérification par un organisme', 'Incendie & Sécurité', 'Annuel', 'Conserver le certificat'],
    ['Détection incendie : essai', 'Incendie & Sécurité', 'Trimestriel', 'Détecteurs, déclencheurs, alarme'],
    ['Éclairage de secours : essai', 'Électricité', 'Mensuel', 'Autonomie, blocs défaillants'],
    ['Tableaux électriques : contrôle', 'Électricité', 'Semestriel', 'Hors tension : serrage, échauffement, différentiels'],
    ['Pompes et surpresseur : contrôle', 'Plomberie', 'Trimestriel', 'Fuites, pression, bruit'],
    ['Sonorisation : contrôle du matériel', 'Sonorisation & soirées', 'Mensuel', 'Micros, câbles, enceintes']
  ];

  function plans() { if (!Array.isArray(state.plans)) state.plans = []; return state.plans; }
  function uid() { return 'pl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
  function parse(iso) { var p = String(iso).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addPeriod(iso, freq, n) {
    var f = FREQ[freq] || {}, d = parse(iso);
    if (f.d) { d.setDate(d.getDate() + f.d * n); return localIso(d); }
    var day = d.getDate(), r = new Date(d.getFullYear(), d.getMonth() + f.m * n, 1);
    r.setDate(Math.min(day, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
    return localIso(r);
  }
  function status(p) {
    if (!p.next) return { t: 'Terminé', c: 'b-ok', rank: 4 };
    var days = Math.round((parse(p.next) - parse(localIso())) / 86400000);
    if (days < 0) return { t: 'En retard', c: 'b-err', rank: 0 };
    if (days <= 7) return { t: 'Cette semaine', c: 'b-warn', rank: 1 };
    if (days <= 30) return { t: 'Sous 30 jours', c: 'b-trade', rank: 2 };
    return { t: 'Planifié', c: 'b-off', rank: 3 };
  }
  function sorted() {
    return plans().slice().sort(function (a, b) { return String(a.next || '9999').localeCompare(String(b.next || '9999')); });
  }
  function save(msg) { persistAllData({ stampTime: true, showConfirmation: false }); if (msg) showToast(msg); }
  function $(id) { return document.getElementById(id); }
  var esc = escapeHtml;

  // ------------------------------------------------------------- écran
  function render() {
    var box = $('plan-list');
    if (!box) return;
    var late = plans().filter(function (p) { return status(p).rank === 0; }).length;
    var week = plans().filter(function (p) { return status(p).rank === 1; }).length;
    $('count-plan').textContent = plans().length;
    $('plan-summary').textContent = plans().length + ' tâche(s) • ' + late + ' en retard • ' + week + ' cette semaine';
    var alertBtn = $('plan-alert');
    if (alertBtn) {
      alertBtn.style.display = late + week ? '' : 'none';
      alertBtn.textContent = '🛠️ Préventif : ' + late + ' en retard, ' + week + ' cette semaine';
    }
    $('plan-models').style.display = plans().length ? 'none' : '';
    box.innerHTML = plans().length ? sorted().map(function (p) {
      var s = status(p), last = (p.done || [])[0];
      return '<div class="card-white">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;"><strong style="font-size:14px;">' + esc(p.title) + '</strong>' +
        '<span class="badge ' + s.c + '">' + s.t + '</span></div>' +
        '<div style="font-size:12px;color:var(--text-secondary);margin:6px 0 10px;">' +
        (p.next ? '📅 <strong>' + esc(fmtDateFr(p.next)) + '</strong> • ' : '') + esc(p.freq) + ' • ' + esc(p.domain) +
        (p.equipment ? '<br>Équipement : ' + esc(p.equipment) : '') + (p.who ? '<br>Responsable : ' + esc(p.who) : '') +
        (p.notes ? '<br>' + esc(p.notes) : '') +
        (last ? '<br>✔ Fait le ' + esc(fmtDateFr(last.date)) + (last.by ? ' par ' + esc(last.by) : '') : '') + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
        (p.next ? '<button type="button" class="btn btn-save btn-sm" data-act="done" data-id="' + esc(p.id) + '">✔ Fait</button>' : '') +
        '<button type="button" class="btn btn-light btn-sm" data-act="edit" data-id="' + esc(p.id) + '">Modifier</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-id="' + esc(p.id) + '">Supprimer</button></div></div>';
    }).join('') : '<div class="empty-box" style="grid-column:1/-1;"><div class="empty-desc" style="margin:0;">Aucun entretien planifié.</div></div>';
  }
  window.renderPlan = render;

  function openEdit(id) {
    var p = plans().filter(function (x) { return x.id === id; })[0];
    $('form-plan').reset();
    $('pl-id').value = p ? p.id : '';
    $('pl-equipment-list').innerHTML = state.machines.map(function (m) { return '<option value="' + esc(m.code + ' — ' + m.name) + '"></option>'; }).join('');
    $('pl-title').value = p ? p.title : '';
    $('pl-equipment').value = p ? p.equipment || '' : '';
    $('pl-domain').value = p ? p.domain : DOMAINS[0];
    $('pl-freq').value = p ? p.freq : 'Mensuel';
    $('pl-next').value = p ? p.next : localIso();
    $('pl-who').value = p ? p.who || '' : '';
    $('pl-notes').value = p ? p.notes || '' : '';
    openModal('modal-plan');
  }

  function markDone(p) {
    var before = JSON.parse(JSON.stringify(p));
    p.done = [{ date: localIso(), by: p.who || '' }].concat(p.done || []).slice(0, 24);
    p.next = p.freq === 'Une fois' ? '' : addPeriod(localIso(), p.freq, 1);
    save();
    showToast(p.next ? 'Fait. Prochaine date : ' + fmtDateFr(p.next) : 'Fait.', function () {
      var i = plans().findIndex(function (x) { return x.id === before.id; });
      if (i >= 0) state.plans[i] = before;
      save();
    });
  }

  // ------------------------------------------------------------- PDF (A4 paysage)
  function buildPlanPdfBytes() {
    var PW = 842, PH = 595, ML = 30, W = 782;
    var pages = [], ops = [], y = 0, now = new Date();
    var n2 = function (n) { return Number(n).toFixed(2); };
    var NAVY = '0.08 0.13 0.24', WHITE = '1 1 1', BLACK = '0 0 0', GREY = '0.35 0.35 0.35';
    var rect = function (x, yy, w, h, rgb) { ops.push(rgb + ' rg ' + n2(x) + ' ' + n2(yy) + ' ' + n2(w) + ' ' + n2(h) + ' re f'); };
    var line = function (x1, y1, x2, y2) { ops.push('0.75 G 0.5 w ' + n2(x1) + ' ' + n2(y1) + ' m ' + n2(x2) + ' ' + n2(y2) + ' l S'); };
    var text = function (x, yy, s, size, bold, rgb) { ops.push((rgb || BLACK) + ' rg BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + n2(x) + ' ' + n2(yy) + ' Td (' + pdfEsc(s) + ') Tj ET'); };
    var wrap = function (s, size, max) {
      var out = [], cur = '';
      String(s || '').split(/\s+/).filter(Boolean).forEach(function (w) {
        while (pdfTextWidth(w, size) * 1.1 > max && w.length > 1) { // mot trop long
          var k = Math.max(1, Math.floor(w.length * max / (pdfTextWidth(w, size) * 1.1)));
          if (cur) { out.push(cur); cur = ''; }
          out.push(w.slice(0, k)); w = w.slice(k);
        }
        var t = cur ? cur + ' ' + w : w;
        if (pdfTextWidth(t, size) * 1.1 > max && cur) { out.push(cur); cur = w; } else cur = t;
      });
      if (cur) out.push(cur);
      return out.length ? out : [''];
    };
    var months = [];
    for (var i = 0; i < 12; i++) months.push(new Date(now.getFullYear(), now.getMonth() + i, 1));
    var MN = ['Janv', 'Févr', 'Mars', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'];
    var list = sorted().filter(function (p) { return p.next; });
    var late = list.filter(function (p) { return status(p).rank === 0; }).length;

    var header = function (subtitle) {
      rect(0, PH - 62, PW, 62, NAVY); rect(0, PH - 66, PW, 4, '0.96 0.62 0.04');
      text(ML, PH - 28, "PLAN D'ACTION - ENTRETIEN PRÉVENTIF", 16, true, WHITE);
      text(ML, PH - 47, 'Business Hotel Sfax - Service technique', 10, false, WHITE);
      text(PW - 230, PH - 28, 'Édité le ' + fmtDateFr(localIso()), 9, false, WHITE);
      text(PW - 230, PH - 47, list.length + ' tâche(s) planifiée(s), ' + late + ' en retard', 9, false, WHITE);
      text(ML, PH - 86, subtitle, 11, true, NAVY);
      y = PH - 98;
    };
    var newPage = function () { if (ops.length) pages.push(ops); ops = []; };
    var table = function (subtitle, cols, rows) {
      var head = function () {
        header(subtitle);
        rect(ML, y - 16, W, 16, NAVY);
        var x = ML;
        cols.forEach(function (c) { text(x + 3, y - 11, c[0], 8, true, WHITE); x += c[1]; });
        y -= 16;
      };
      newPage(); head();
      rows.forEach(function (r, ri) {
        var cells = r.cells.map(function (v, ci) { return wrap(v, 8, cols[ci][1] - 7); });
        var h = Math.max.apply(null, cells.map(function (c) { return c.length; })) * 10 + 6;
        if (y - h < 40) { newPage(); head(); }
        if (ri % 2) rect(ML, y - h, W, h, '0.95 0.96 0.98');
        if (r.late) rect(ML, y - h, 3, h, '0.8 0.1 0.1');
        var x = ML;
        cells.forEach(function (c, ci) {
          c.forEach(function (l, li) { text(x + 3, y - 10 - li * 10, l, 8, ci === 1, BLACK); });
          line(x, y, x, y - h); x += cols[ci][1];
        });
        line(x, y, x, y - h); line(ML, y - h, ML + W, y - h);
        y -= h;
      });
    };

    table('1. Liste des actions', [['N°', 24], ['Action', 184], ['Consignes / points de contrôle', 176], ['Domaine', 88], ['Fréquence', 68], ['Échéance', 58], ['Responsable', 92], ['Statut', 92]],
      list.map(function (p, i) {
        return { late: status(p).rank === 0, cells: [String(i + 1), p.title + (p.equipment ? ' (' + p.equipment + ')' : ''), p.notes || '', p.domain, p.freq, fmtDateFr(p.next), p.who || '', status(p).t] };
      }));

    var cal = [['N°', 24], ['Action', 254]].concat(months.map(function (m) { return [MN[m.getMonth()] + ' ' + String(m.getFullYear()).slice(2), 42]; }));
    table('2. Calendrier prévisionnel sur 12 mois (jour prévu dans le mois)', cal, list.map(function (p, i) {
      var slots = months.map(function () { return []; });
      for (var k = 0; k < 60; k++) {
        var iso = k ? addPeriod(p.next, p.freq, k) : p.next, d = parse(iso);
        var idx = (d.getFullYear() - now.getFullYear()) * 12 + d.getMonth() - now.getMonth();
        if (idx > 11) break;
        if (idx >= 0) slots[idx].push(d.getDate());
        if (p.freq === 'Une fois') break;
      }
      return { late: status(p).rank === 0, cells: [String(i + 1), p.title].concat(slots.map(function (s) { return s.join(' '); })) };
    }));

    if (y < 130) { newPage(); header('Validation'); }
    y -= 20;
    text(ML, y, 'Sécurité : consignation obligatoire avant tout travail électrique. Fluides frigorigènes : personnel habilité.', 8.5, false, GREY);
    text(ML, y - 12, 'Les fréquences sont à valider selon les notices des fabricants et la réglementation applicable. Barre rouge : action en retard.', 8.5, false, GREY);
    y -= 32;
    var who = function (role) { var m = TEAM_MEMBERS.filter(function (t) { return t.role === role; })[0]; return m ? m.name : ''; };
    [["Établi par - Chef d'équipe", who("Chef d'équipe")], ['Validé par - Responsable maintenance', who('Responsable maintenance')]].forEach(function (s, i) {
      var x = ML + i * 400;
      text(x, y, s[0], 9, true, NAVY); text(x, y - 14, s[1], 9);
      text(x, y - 30, 'Date :                         Signature :', 9, false, GREY);
      line(x, y - 56, x + 340, y - 56);
    });
    newPage();

    var objs = ['<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [' + pages.map(function (_, i) { return (5 + i * 2) + ' 0 R'; }).join(' ') + '] /Count ' + pages.length + ' >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
    pages.forEach(function (po, i) {
      po.push('0.4 0.4 0.4 rg BT /F1 8 Tf ' + (PW - 80) + ' 18 Td (Page ' + (i + 1) + ' / ' + pages.length + ') Tj ET');
      var st = po.join('\n');
      objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (6 + i * 2) + ' 0 R >>');
      objs.push('<< /Length ' + st.length + ' >>\nstream\n' + st + '\nendstream');
    });
    return pdfAssemble(objs);
  }
  window.buildPlanPdfBytes = buildPlanPdfBytes;

  document.addEventListener('DOMContentLoaded', function () {
    var opt = function (a) { return a.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join(''); };
    var m = document.createElement('div');
    m.id = 'modal-plan'; m.className = 'modal-backdrop';
    var field = function (id, label, html) { return '<div class="field-group"><label class="field-label" for="' + id + '">' + label + '</label>' + html + '</div>'; };
    m.innerHTML = '<div class="modal-box"><div class="modal-head"><h3 class="modal-title">Entretien préventif</h3>' +
      '<button type="button" class="btn btn-light btn-sm" id="pl-close">✕</button></div><form class="modal-body" id="form-plan">' +
      '<input type="hidden" id="pl-id">' +
      field('pl-title', 'Action *', '<input id="pl-title" class="input" required>') +
      field('pl-equipment', 'Équipement ou lieu', '<input id="pl-equipment" class="input" list="pl-equipment-list"><datalist id="pl-equipment-list"></datalist>') +
      field('pl-domain', 'Domaine', '<select id="pl-domain" class="select">' + opt(DOMAINS) + '</select>') +
      field('pl-freq', 'Fréquence', '<select id="pl-freq" class="select">' + opt(Object.keys(FREQ)) + '</select>') +
      field('pl-next', 'Prochaine date 📅 *', '<input id="pl-next" type="date" class="input" required>') +
      field('pl-who', 'Responsable', '<input id="pl-who" class="input"><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">' +
        TEAM_MEMBERS.map(function (t) { return '<button type="button" class="btn btn-light btn-sm" data-who="' + esc(t.name) + '">' + esc(t.name) + '</button>'; }).join('') + '</div>') +
      field('pl-notes', 'Consignes / points de contrôle', '<textarea id="pl-notes" class="textarea" maxlength="400"></textarea>') +
      '<button type="submit" class="btn btn-primary">Enregistrer</button></form></div>';
    document.body.appendChild(m);
    $('pl-close').addEventListener('click', function () { closeModal('modal-plan'); });
    m.querySelectorAll('[data-who]').forEach(function (b) { b.addEventListener('click', function () { $('pl-who').value = b.getAttribute('data-who'); }); });
    $('form-plan').addEventListener('submit', function (e) {
      e.preventDefault();
      var data = { title: $('pl-title').value.trim(), equipment: $('pl-equipment').value.trim(), domain: $('pl-domain').value,
        freq: $('pl-freq').value, next: $('pl-next').value, who: $('pl-who').value.trim(), notes: $('pl-notes').value.trim() };
      var p = plans().filter(function (x) { return x.id === $('pl-id').value; })[0];
      if (p) Object.assign(p, data); else plans().push(Object.assign({ id: uid(), done: [] }, data));
      closeModal('modal-plan');
      save('Entretien enregistré');
    });
    $('plan-new').addEventListener('click', function () { openEdit(); });
    $('plan-models').addEventListener('click', function () {
      if (!confirm('Ajouter 10 entretiens types d\'hôtel ? Les dates et fréquences sont indicatives : vérifie-les et supprime ce qui ne te concerne pas.')) return;
      MODELS.forEach(function (x, i) {
        var d = new Date(); d.setDate(d.getDate() + 3 + i * 3);
        plans().push({ id: uid() + i, title: x[0], equipment: '', domain: x[1], freq: x[2], next: localIso(d), who: '', notes: x[3], done: [] });
      });
      save('Modèles ajoutés');
    });
    $('plan-pdf').addEventListener('click', function () {
      if (!plans().some(function (p) { return p.next; })) { showToast('Ajoute d\'abord un entretien'); return; }
      saveFileToDevice('plan_preventif_' + localIso() + '.pdf', new Blob([buildPlanPdfBytes()], { type: 'application/pdf' }))
        .then(function (ok) { if (ok) showToast('PDF créé'); });
    });
    $('plan-list').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var p = plans().filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (!p) return;
      var act = b.getAttribute('data-act');
      if (act === 'edit') openEdit(p.id);
      else if (act === 'done') markDone(p);
      else if (confirm('Supprimer « ' + p.title + ' » ?')) { state.plans = plans().filter(function (x) { return x !== p; }); save('Entretien supprimé'); }
    });
    var host = $('sec-dashboard');
    if (host) {
      var a = document.createElement('button');
      a.type = 'button'; a.id = 'plan-alert'; a.className = 'btn btn-light';
      a.style.cssText = 'width:100%;margin-bottom:14px;display:none;';
      a.addEventListener('click', function () { switchSection('plan'); });
      host.insertBefore(a, host.firstChild);
    }
    render();
  });
})();
