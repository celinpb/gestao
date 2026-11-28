// =============================================================================
// ocorrencias-comum.js — partes de ocorrências usadas em mais de uma tela
// SGE · CELINPB — etapa 34
// -----------------------------------------------------------------------------
// Carregado pelo index.html depois do api.js. Usado pela ficha do aluno
// (f4-alunos.html) e pelo Início (dashboard.html):
//   SGE_OCO.seletor(caixa, cfg)        → escolha de destinatários
//   SGE_OCO.enviadaPara(caixa, id)     → "Enviada para…" + quem já viu
//   SGE_OCO.encaminhar(caixa, info, f) → caixa "Encaminhar para"
//   SGE_OCO.abrirAluno(alunoId, ocoId) → abre a ficha do aluno na ocorrência
//   SGE_OCO.atualizarContador()        → número no item "Início" do menu
// Quem pode o quê é sempre conferido no banco; aqui é só a tela.
// =============================================================================
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }
  function avisar(msg, tipo) { if (typeof toast === 'function') toast(msg, tipo || 'info'); }
  function dataCurta(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    return d.toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit' }) + ' ' +
           d.toLocaleTimeString('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });
  }

  // ── Estilos (injetados uma vez) ──────────────────────────────────────────────
  var CSS =
    '.sgeo-sel{display:flex;flex-direction:column;gap:8px;font-size:13px;}' +
    '.sgeo-linha{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}' +
    '.sgeo-rot{font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--c-text-3,#9898B0);min-width:96px;}' +
    '.sgeo-sel select{height:32px;border:1.5px solid var(--c-border,#E8E7E2);border-radius:6px;padding:0 8px;font-family:inherit;font-size:13px;background:#fff;flex:1;min-width:180px;}' +
    '.sgeo-chips{display:flex;flex-wrap:wrap;gap:6px;}' +
    '.sgeo-chip{display:inline-flex;align-items:center;gap:5px;border:1.5px solid var(--c-border,#E8E7E2);border-radius:16px;padding:3px 10px 3px 7px;cursor:pointer;background:#fff;font-size:12.5px;color:var(--c-text-1,#1A1A2E);user-select:none;}' +
    '.sgeo-chip input{accent-color:#E63946;width:14px;height:14px;margin:0;}' +
    '.sgeo-chip.on{border-color:#E63946;background:rgba(230,57,70,0.05);}' +
    '.sgeo-chip small{color:var(--c-text-3,#9898B0);font-size:11px;}' +
    '.sgeo-dica{font-size:11.5px;color:var(--c-text-3,#9898B0);line-height:1.45;}' +
    '.sgeo-vazio{font-size:12px;color:var(--c-text-3,#9898B0);}' +
    '.sgeo-env{display:flex;align-items:flex-start;gap:6px;font-size:12px;color:var(--c-text-2,#5C5C7A);line-height:1.45;}' +
    '.sgeo-env .material-icons-round{font-size:14px;color:var(--c-text-3,#9898B0);margin-top:1px;flex-shrink:0;}' +
    '.sgeo-env-txt{flex:1;min-width:0;}' +
    '.sgeo-link{border:none;background:none;padding:0;color:#185FA5;font-size:12px;cursor:pointer;font-family:inherit;text-decoration:underline;white-space:nowrap;}' +
    '.sgeo-env-lista{margin:6px 0 0 20px;border:1px solid var(--c-border,#E8E7E2);border-radius:6px;max-height:180px;overflow-y:auto;background:#fff;}' +
    '.sgeo-env-item{display:flex;justify-content:space-between;gap:8px;padding:5px 9px;border-top:1px solid var(--c-border,#E8E7E2);font-size:12px;}' +
    '.sgeo-env-item:first-child{border-top:none;}' +
    '.sgeo-env-item small{display:block;color:var(--c-text-3,#9898B0);font-size:10.5px;}' +
    '.sgeo-env-est{white-space:nowrap;color:var(--c-text-3,#9898B0);}' +
    '.sgeo-env-est.viu{color:#1A6E65;}' +
    '.sgeo-enc{border:1px solid var(--c-border,#E8E7E2);border-radius:8px;padding:10px 12px;background:#FAFAF8;margin:0 0 12px;}' +
    '.sgeo-enc-tit{font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--c-text-2,#5C5C7A);margin-bottom:8px;}' +
    '.sgeo-enc-bot{display:flex;gap:6px;justify-content:flex-end;margin-top:10px;}' +
    '.sgeo-btn{height:28px;padding:0 10px;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer;border:1.5px solid var(--c-border,#E8E7E2);background:#fff;font-family:inherit;color:var(--c-text-2,#5C5C7A);display:inline-flex;align-items:center;gap:4px;}' +
    '.sgeo-btn.pri{background:#E63946;border-color:#E63946;color:#fff;}' +
    '.sgeo-btn:disabled{opacity:.55;cursor:wait;}' +
    '.sgeo-btn .material-icons-round{font-size:14px;}' +
    '.nav-badge-oco{margin-left:auto;min-width:18px;height:18px;padding:0 6px;border-radius:9px;background:var(--c-accent,#E63946);color:#fff;font-size:10.5px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;}';

  function garantirCss() {
    if (document.getElementById('sgeo-css')) return;
    var st = document.createElement('style');
    st.id = 'sgeo-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  garantirCss();

  // ── Seletor de destinatários ────────────────────────────────────────────────
  // cfg = { alunoId, turmaId?, restrita?, coordPadrao? ('' | 'todos' | 'idioma' | 'pessoas'), semDica? }
  // Devolve { pronto (Promise), ler(), definirTurma(id), definirRestrita(bool, veioDoClique) }.
  // ler() → lista para o banco: 'coordenacao-role', 'coordenacao_idioma-role',
  //         'secretaria-role', 'admin-role' e ids de pessoas.
  var _contSel = 0;
  function meuId() {
    return (typeof App !== 'undefined' && App.usuario) ? (App.usuario.id || '') : '';
  }
  function seletor(container, cfg) {
    cfg = cfg || {};
    var st = {
      opcoes: null,
      turmaId: cfg.turmaId || '',
      restrita: !!cfg.restrita,
      coord: cfg.coordPadrao || '',
      coordPessoas: {},
      sec: false,
      admin: false,
      profs: {},         // id → true | false | 'auto' (marcado pela turma escolhida)
      profAuto: null,
    };
    _contSel++;
    container.innerHTML = '<div class="sgeo-vazio">Carregando destinatários…</div>';

    function turmas() { return (st.opcoes && st.opcoes.turmas) || []; }
    function idiomasAlvo() {
      var lista = turmas();
      if (st.turmaId) lista = lista.filter(function(t) { return t.turma_id === st.turmaId; });
      var ids = {}, nomes = [];
      lista.forEach(function(t) {
        if (t.idioma_id && !ids[t.idioma_id]) { ids[t.idioma_id] = true; nomes.push(t.idioma || ''); }
      });
      return { ids: ids, nomes: nomes.filter(Boolean) };
    }
    function professores() {
      var mapa = {}, ordem = [];
      turmas().forEach(function(t) {
        if (!t.professor_id || t.professor_id === meuId()) return;   // a própria pessoa não aparece
        if (!mapa[t.professor_id]) { mapa[t.professor_id] = { id: t.professor_id, nome: t.professor || '—', turmas: [] }; ordem.push(t.professor_id); }
        if (t.turma) mapa[t.professor_id].turmas.push(t.turma);
      });
      return ordem.map(function(id) { return mapa[id]; });
    }
    function marcarProfDaTurma() {
      if (st.profAuto && st.profs[st.profAuto] === 'auto') delete st.profs[st.profAuto];
      st.profAuto = null;
      if (!st.turmaId) return;
      var t = turmas().filter(function(x) { return x.turma_id === st.turmaId; })[0];
      if (t && t.professor_id && t.professor_id !== meuId() && st.profs[t.professor_id] === undefined) {
        st.profs[t.professor_id] = 'auto';
        st.profAuto = t.professor_id;
      }
    }

    function render() {
      if (!st.opcoes) return;
      var idi = idiomasAlvo();
      var temIdioma = idi.nomes.length > 0;
      if (st.coord === 'idioma' && !temIdioma) st.coord = 'todos';
      var h = '<div class="sgeo-sel">';
      h += '<div class="sgeo-linha"><span class="sgeo-rot">Coordenação</span><select data-k="coord">' +
        '<option value=""' + (st.coord === '' ? ' selected' : '') + '>Não avisar</option>' +
        '<option value="todos"' + (st.coord === 'todos' ? ' selected' : '') + '>Toda a coordenação</option>' +
        (temIdioma ? '<option value="idioma"' + (st.coord === 'idioma' ? ' selected' : '') + '>Coordenação de ' + esc(idi.nomes.join(' / ')) + '</option>' : '') +
        '<option value="pessoas"' + (st.coord === 'pessoas' ? ' selected' : '') + '>Escolher pessoas…</option>' +
        '</select></div>';
      if (st.coord === 'pessoas') {
        var coords = (st.opcoes.coordenacao || []).filter(function(c) { return c.id !== meuId(); });
        h += '<div class="sgeo-chips">' + (coords.length ? coords.map(function(c) {
          var doIdioma = (c.idiomas || []).some(function(i) { return idi.ids[i]; });
          var on = !!st.coordPessoas[c.id];
          return '<label class="sgeo-chip' + (on ? ' on' : '') + '"><input type="checkbox" data-k="cp" value="' + esc(c.id) + '"' + (on ? ' checked' : '') + '>' +
            esc(c.nome) + (doIdioma ? ' <small>· ' + esc(idi.nomes.join(' / ')) + '</small>' : '') + '</label>';
        }).join('') : '<span class="sgeo-vazio">Nenhuma pessoa na coordenação.</span>') + '</div>';
      }
      h += '<div class="sgeo-linha"><span class="sgeo-rot">Outros</span><div class="sgeo-chips">';
      if (!st.restrita) {
        h += '<label class="sgeo-chip' + (st.sec ? ' on' : '') + '"><input type="checkbox" data-k="sec"' + (st.sec ? ' checked' : '') + '>Secretaria' +
          (st.opcoes.secretaria_qtd ? ' <small>(' + esc(st.opcoes.secretaria_qtd) + ')</small>' : '') + '</label>';
      }
      h += '<label class="sgeo-chip' + (st.admin ? ' on' : '') + '"><input type="checkbox" data-k="admin"' + (st.admin ? ' checked' : '') + '>Admin</label>';
      h += '</div></div>';
      if (!st.restrita) {
        var profs = professores();
        h += '<div class="sgeo-linha"><span class="sgeo-rot">Professor(a)</span><div class="sgeo-chips">' +
          (profs.length ? profs.map(function(p) {
            var on = !!st.profs[p.id];
            return '<label class="sgeo-chip' + (on ? ' on' : '') + '"><input type="checkbox" data-k="prof" value="' + esc(p.id) + '"' + (on ? ' checked' : '') + '>' +
              esc(p.nome) + (p.turmas.length ? ' <small>' + esc(p.turmas.join(', ')) + '</small>' : '') + '</label>';
          }).join('') : '<span class="sgeo-vazio">O aluno não tem turma ativa neste semestre.</span>') +
          '</div></div>';
      } else {
        h += '<div class="sgeo-dica">Ocorrência restrita: só a coordenação e o admin podem ser avisados.</div>';
      }
      if (!cfg.semDica) {
        h += '<div class="sgeo-dica">Opcional. Sem destinatário, a ocorrência fica registrada na ficha do aluno' +
          ' (e aparece para admin e coordenação em "Todas pendentes", no Início).</div>';
      }
      h += '</div>';
      container.innerHTML = h;
    }

    container.addEventListener('change', function(e) {
      var t = e.target, k = t && t.getAttribute && t.getAttribute('data-k');
      if (!k) return;
      if (k === 'coord') st.coord = t.value;
      else if (k === 'cp') st.coordPessoas[t.value] = t.checked;
      else if (k === 'sec') st.sec = t.checked;
      else if (k === 'admin') st.admin = t.checked;
      else if (k === 'prof') st.profs[t.value] = t.checked;
      render();
    });

    var pronto = postApi('ocorrencias.opcoesDestinatarios', { aluno_id: cfg.alunoId })
      .then(function(res) {
        st.opcoes = (res && res.sucesso && res.dados) ? res.dados : { coordenacao: [], turmas: [] };
        if (!res || !res.sucesso) avisar('Não foi possível carregar a lista de destinatários: ' + ((res && res.mensagem) || ''), 'error');
        marcarProfDaTurma();
        render();
      })
      .catch(function() {
        st.opcoes = { coordenacao: [], turmas: [] };
        render();
      });

    return {
      pronto: pronto,
      ler: function() {
        var d = [];
        if (st.coord === 'todos') d.push('coordenacao-role');
        else if (st.coord === 'idioma') d.push('coordenacao_idioma-role');
        else if (st.coord === 'pessoas') Object.keys(st.coordPessoas).forEach(function(id) { if (st.coordPessoas[id]) d.push(id); });
        if (!st.restrita && st.sec) d.push('secretaria-role');
        if (st.admin) d.push('admin-role');
        if (!st.restrita) Object.keys(st.profs).forEach(function(id) { if (st.profs[id]) d.push(id); });
        return d.filter(function(v, i) { return d.indexOf(v) === i; });
      },
      definirTurma: function(turmaId) {
        st.turmaId = turmaId || '';
        marcarProfDaTurma();
        render();
      },
      definirRestrita: function(restrita, veioDoClique) {
        st.restrita = !!restrita;
        if (st.restrita && veioDoClique && !st.coord) st.coord = 'todos';
        render();
      },
    };
  }

  // ── "Enviada para…" + quem já viu ───────────────────────────────────────────
  var ROTULO_VIA = { coordenacao: 'Coordenação', coordenacao_idioma: 'Coordenação do idioma', secretaria: 'Secretaria', admin: 'Admin' };
  var ROTULO_PAPEL = { coordenacao: 'Coordenação', secretaria: 'Secretaria', admin: 'Admin', professor: 'Professor(a)' };

  function enviadaPara(container, ocorrenciaId) {
    if (!container) return;
    container.innerHTML = '<div class="sgeo-env"><span class="material-icons-round">send</span><span class="sgeo-env-txt">Carregando destinatários…</span></div>';
    postApi('ocorrencias.destinatarios', { id: ocorrenciaId }).then(function(res) {
      var lista = (res && res.sucesso && Array.isArray(res.dados)) ? res.dados : [];
      if (!lista.length) {
        container.innerHTML = '<div class="sgeo-env"><span class="material-icons-round">send</span>' +
          '<span class="sgeo-env-txt">Sem destinatários — só registrada.</span></div>';
        return;
      }
      // Agrupa: quem recebeu por papel vira "Coordenação (3)"; pessoas, pelo nome.
      var grupos = [], porChave = {};
      lista.forEach(function(d) {
        var chave, rotulo;
        if (ROTULO_VIA[d.via]) { chave = 'via:' + d.via; rotulo = ROTULO_VIA[d.via]; }
        else if (!d.via && d.papel !== 'professor') { chave = 'papel:' + d.papel; rotulo = ROTULO_PAPEL[d.papel] || d.papel; }
        else { chave = 'p:' + d.usuario_id; rotulo = d.nome; }
        if (!porChave[chave]) { porChave[chave] = { rotulo: rotulo, n: 0, pessoa: chave.indexOf('p:') === 0 }; grupos.push(porChave[chave]); }
        porChave[chave].n++;
      });
      var partes = grupos.map(function(g) { return esc(g.rotulo) + (!g.pessoa && g.n > 1 ? ' (' + g.n + ')' : ''); });
      var viram = lista.filter(function(d) { return d.visto_em; }).length;
      var itens = lista.map(function(d) {
        var origem = ROTULO_VIA[d.via] ? 'via ' + ROTULO_VIA[d.via] : (ROTULO_PAPEL[d.papel] || d.papel || '');
        if (!d.pelo_autor && d.incluido_por) origem += ' · encaminhada por ' + d.incluido_por + ' em ' + dataCurta(d.incluido_em);
        return '<div class="sgeo-env-item"><span>' + esc(d.nome) + '<small>' + esc(origem) + '</small></span>' +
          (d.visto_em
            ? '<span class="sgeo-env-est viu">✓ viu ' + esc(dataCurta(d.visto_em)) + '</span>'
            : '<span class="sgeo-env-est">não abriu</span>') + '</div>';
      }).join('');
      container.innerHTML =
        '<div class="sgeo-env"><span class="material-icons-round">send</span>' +
          '<span class="sgeo-env-txt">Enviada para: ' + partes.join(' · ') + '</span>' +
          '<button type="button" class="sgeo-link">' + viram + ' de ' + lista.length + ' viram</button></div>' +
        '<div class="sgeo-env-lista" style="display:none;">' + itens + '</div>';
      var btn = container.querySelector('.sgeo-link'), caixa = container.querySelector('.sgeo-env-lista');
      btn.addEventListener('click', function() {
        var abrir = caixa.style.display === 'none';
        caixa.style.display = abrir ? 'block' : 'none';
      });
    }).catch(function() { container.innerHTML = ''; });
  }

  // ── Encaminhar ──────────────────────────────────────────────────────────────
  // info = { ocorrenciaId, alunoId, turmaId, restrita }; aoTerminar() depois de encaminhar.
  function encaminhar(container, info, aoTerminar) {
    if (!container) return;
    if (container.getAttribute('data-aberto') === '1') { fecharEncaminhar(container); return; }
    container.setAttribute('data-aberto', '1');
    container.innerHTML =
      '<div class="sgeo-enc"><div class="sgeo-enc-tit">Encaminhar para</div>' +
        '<div class="sgeo-enc-sel"></div>' +
        '<div class="sgeo-dica" style="margin-top:8px;">Quem já tinha recebido e for escolhido de novo volta a ver a ocorrência no painel.</div>' +
        '<div class="sgeo-enc-bot">' +
          '<button type="button" class="sgeo-btn" data-a="cancelar">Cancelar</button>' +
          '<button type="button" class="sgeo-btn pri" data-a="ok"><span class="material-icons-round">forward</span>Encaminhar</button>' +
        '</div></div>';
    var sel = seletor(container.querySelector('.sgeo-enc-sel'), {
      alunoId: info.alunoId, turmaId: info.turmaId, restrita: info.restrita, semDica: true,
    });
    container.querySelector('[data-a="cancelar"]').addEventListener('click', function() { fecharEncaminhar(container); });
    container.querySelector('[data-a="ok"]').addEventListener('click', function() {
      var btn = this, dests = sel.ler();
      if (!dests.length) { avisar('Escolha pelo menos um destinatário.', 'error'); return; }
      btn.disabled = true;
      postApi('ocorrencias.encaminhar', { id: info.ocorrenciaId, destinatarios: dests }).then(function(res) {
        btn.disabled = false;
        if (!res || !res.sucesso) { avisar((res && res.mensagem) || 'Erro ao encaminhar.', 'error'); return; }
        var n = res.dados && res.dados.destinatarios;
        avisar('Ocorrência encaminhada' + (n ? ' (' + n + (n === 1 ? ' pessoa)' : ' pessoas)') : '') + '.', 'success');
        fecharEncaminhar(container);
        if (typeof aoTerminar === 'function') aoTerminar();
      }).catch(function() { btn.disabled = false; avisar('Erro de comunicação.', 'error'); });
    });
  }
  function fecharEncaminhar(container) {
    container.removeAttribute('data-aberto');
    container.innerHTML = '';
  }

  // ── Abrir a ficha do aluno já na ocorrência ─────────────────────────────────
  // f4-alunos.html lê window.SGE_ABRIR_ALUNO ao carregar.
  function abrirAluno(alunoId, ocorrenciaId) {
    if (!alunoId || typeof navegarPara !== 'function') return;
    window.SGE_ABRIR_ALUNO = { aluno_id: alunoId, ocorrencia_id: ocorrenciaId || null };
    navegarPara('alunos', 'Alunos');
  }

  // ── Número no item "Início" do menu ─────────────────────────────────────────
  // Quantas ocorrências estão no painel "Para mim". Atualizado ao trocar de
  // tela e depois das ações no Início (não fica consultando sozinho, para não
  // segurar a sessão aberta).
  var contagem = 0;
  function aplicarBadge() {
    var item = document.querySelector('.nav-item[data-id="dashboard"]');
    if (!item) return;
    var b = item.querySelector('.nav-badge-oco');
    if (!contagem) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'nav-badge-oco'; item.appendChild(b); }
    b.textContent = contagem > 99 ? '99+' : String(contagem);
    b.title = contagem + (contagem === 1 ? ' ocorrência' : ' ocorrências') + ' no seu painel';
  }
  function atualizarContador() {
    return postApi('ocorrencias.minhaContagem', {}).then(function(res) {
      if (res && res.sucesso && res.dados) contagem = Number(res.dados.na_caixa) || 0;
      aplicarBadge();
      return contagem;
    }).catch(function() { return contagem; });
  }

  window.SGE_OCO = {
    seletor: seletor,
    enviadaPara: enviadaPara,
    encaminhar: encaminhar,
    abrirAluno: abrirAluno,
    aplicarBadge: aplicarBadge,
    atualizarContador: atualizarContador,
    dataCurta: dataCurta,
  };
}());
