// =============================================================================
// api.js — Comunicação com o Supabase (substitui Apps Script)
// SGE · CELINPB — GitHub Pages
// =============================================================================
// MUDANÇAS EM RELAÇÃO À VERSÃO ANTERIOR:
//   • Sem URL do Apps Script — chamadas diretas ao Supabase JS SDK
//   • Autenticação via Supabase Auth (email + senha) em vez de token manual
//   • Permissões aplicadas pelo RLS do banco — não mais pelo M3_Permissoes.gs
//   • Formato de resposta mantido: { sucesso, dados, mensagem } para
//     compatibilidade com todos os módulos HTML existentes (f2 a f9)
//   • Função postApi() mantida como wrapper para facilitar migração gradual
//     de cada módulo HTML sem reescrever tudo de uma vez
// =============================================================================

// ── Configuração do Supabase ─────────────────────────────────────────────────
var SUPABASE_URL  = 'https://kolomiisespdgaoukvbj.supabase.co';
var SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtvbG9taWlzZXNwZGdhb3VrdmJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkxNDEyMTQsImV4cCI6MjEwNDcxNzIxNH0.CTCd_cdbubaQ6ei2tf-tqeokpPfVW9Qft7BfHI6yB34';

// Inicializar cliente Supabase (SDK carregado via CDN no index.html)
// window._supabase é o cliente global acessível por todos os módulos
function _initSupabase() {
  if (!window._supabase) {
    window._supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON, {
      auth: {
        persistSession:    true,
        autoRefreshToken:  true,
        detectSessionInUrl: false,
      }
    });
  }
  return window._supabase;
}

// ── Resposta padronizada (compatível com formato anterior do Apps Script) ────
function _ok(dados, mensagem) {
  Auth.renovar();
  return { sucesso: true,  dados: dados || null, mensagem: mensagem || '' };
}
function _err(mensagem, codigo) {
  return { sucesso: false, dados: null, mensagem: mensagem || 'Erro desconhecido', codigo: codigo || 500 };
}

// =============================================================================
// _buscarTodas() — leitura completa, em partes (revisão de 06/10)
// -----------------------------------------------------------------------------
// O Supabase entrega no máximo "Max Rows" linhas por consulta (neste projeto:
// 1000) e CORTA O RESTO SEM AVISAR. Toda listagem que pode passar disso
// (matrículas de um semestre, frequências, notas, turmas/calendário de vários
// semestres…) usa este helper: pede a 1ª parte já com a contagem exata e
// continua pedindo até juntar tudo. Como se guia pela contagem, funciona com
// qualquer valor de Max Rows.
//
// `construir(opcoes)` deve devolver a consulta (sb.from(...).select(colunas,
// opcoes) + filtros) SEMPRE com uma ordenação que termine numa coluna (ou
// combinação) única — sem isso, as partes podem repetir ou pular linhas.
// Devolve { data, error } como o próprio Supabase.
// =============================================================================
var LOTE_LEITURA = 1000;

async function _buscarTodas(construir) {
  var primeira = await construir({ count: 'exact' }).range(0, LOTE_LEITURA - 1);
  if (primeira.error) return { data: null, error: primeira.error };
  var dados = (primeira.data || []).slice();
  var total = (typeof primeira.count === 'number') ? primeira.count : null;
  var ultimoLote = dados.length;
  for (var volta = 0; volta < 500; volta++) {
    var falta = (total !== null) ? dados.length < total : ultimoLote === LOTE_LEITURA;
    if (!falta || ultimoLote === 0) break;
    var res = await construir().range(dados.length, dados.length + LOTE_LEITURA - 1);
    if (res.error) return { data: null, error: res.error };
    var lote = res.data || [];
    ultimoLote = lote.length;
    for (var i = 0; i < lote.length; i++) dados.push(lote[i]);
  }
  return { data: dados, error: null };
}

// Divide uma lista em pedaços (para filtros .in() com muitos ids, que
// estourariam o tamanho máximo do endereço da requisição).
function _pedacos(lista, tamanho) {
  var saida = [];
  for (var i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

// =============================================================================
// postApi() — wrapper principal (mantém assinatura idêntica ao sistema anterior)
// Todos os módulos HTML chamam postApi(acao, dados) e recebem { sucesso, dados, mensagem }
// =============================================================================
async function postApi(acao, dados) {
  try {
    var sb = _initSupabase();
    dados = dados || {};

    // ── AUTENTICAÇÃO ──────────────────────────────────────────────────────────
    if (acao === 'auth.login') {
      return await _login(sb, dados);
    }
    if (acao === 'auth.logout') {
      return await _logout(sb);
    }
    if (acao === 'auth.verificarSessao') {
      return await _verificarSessao(sb);
    }
    if (acao === 'auth.definirNovaSenha') {
      return await _definirNovaSenha(sb, dados);
    }
    // "Esqueci minha senha" — pública (sem sessão); o servidor só envia o
    // link para o e-mail cadastrado e responde sempre a mesma mensagem. O link
    // leva ao "Site URL" configurado no Supabase.
    if (acao === 'auth.solicitarRecuperacao') {
      return await _usuariosAdmin(sb, 'recuperarSenha', {
        login_ou_email: dados.loginOuEmail || dados.login_ou_email || '',
      });
    }

    // ── VERIFICAR SESSÃO ANTES DE QUALQUER OPERAÇÃO ───────────────────────────
    var sessao = await sb.auth.getSession();
    if (!sessao.data || !sessao.data.session) {
      return _err('Sessão expirada. Faça login novamente.', 401);
    }

    // ── USUÁRIOS ──────────────────────────────────────────────────────────────
    // Tudo que mexe na conta de acesso passa pela Edge Function usuarios-admin
    // (etapa 10). Só a listagem e a exclusão continuam direto no banco.
    if (acao === 'usuarios.listar')     return await _usuariosListar(sb, dados);
    if (acao === 'usuarios.criar')      return await _usuariosAdmin(sb, 'criar', Object.assign({}, dados, { redirect_to: _urlApp() }));
    if (acao === 'usuarios.atualizar')  return await _usuariosAdmin(sb, 'atualizar', _camposUsuario(dados));
    if (acao === 'usuarios.inativar')   return await _usuariosAdmin(sb, 'alterarSituacao', { id: dados.id || dados.usuarioId, ativo: false });
    if (acao === 'usuarios.ativar')     return await _usuariosAdmin(sb, 'alterarSituacao', { id: dados.id || dados.usuarioId, ativo: true });
    if (acao === 'usuarios.reenviarAcesso' || acao === 'usuarios.redefinirSenha')
                                        return await _usuariosAdmin(sb, 'reenviarAcesso', { id: dados.id || dados.usuarioId, redirect_to: _urlApp() });
    if (acao === 'usuarios.senhaProvisoria')   return await _usuariosAdmin(sb, 'senhaProvisoria', { id: dados.id || dados.usuarioId });
    if (acao === 'usuarios.statusAcesso')      return await _usuariosAdmin(sb, 'statusAcesso', {});
    if (acao === 'usuarios.convidarPendentes') return await _usuariosAdmin(sb, 'convidarPendentes', { redirect_to: _urlApp() });
    // Excluir usuário deixaria a conta de acesso solta (e o histórico sem
    // dono); o caminho certo é inativar.
    if (acao === 'usuarios.deletar')    return _err('Usuários não são excluídos: use "Inativar".', 400);

    // ── CADASTRO AMPLIADO (etapa 24) ──────────────────────────────────────────
    // Quem pode ver/alterar o quê é conferido no banco (usuario_cadastro_*).
    // usuario_id vazio = o próprio usuário logado.
    if (acao === 'cadastro.ler')      return await _rpcTransicao(sb, 'usuario_cadastro_ler', { p_usuario_id: (dados && dados.usuario_id) || null });
    if (acao === 'cadastro.salvar')   return await _rpcTransicao(sb, 'usuario_cadastro_salvar', { p_usuario_id: (dados && dados.usuario_id) || null, p: (dados && dados.dados) || {} }, 'Cadastro salvo.');
    if (acao === 'cadastro.contatos') return await _rpcTransicao(sb, 'usuarios_contatos', {});
    // Idiomas que leciona (etapa 25): validar/recusar e pendências do dashboard
    if (acao === 'idiomas.validar')   return await _rpcTransicao(sb, 'usuario_idioma_validar', { p_usuario_id: dados && dados.usuario_id, p_idioma_id: dados && dados.idioma_id, p_aprovar: !!(dados && dados.aprovar) }, (dados && dados.aprovar) ? 'Idioma validado.' : 'Idioma recusado.');
    if (acao === 'idiomas.pendentes') return await _rpcTransicao(sb, 'usuarios_idiomas_pendentes', {});
    // Pedido de completar cadastro (etapa 26)
    if (acao === 'cadastro.pedidoEstado') return await _rpcTransicao(sb, 'cad_pedido_estado', {});
    if (acao === 'cadastro.pedidoAdiar')  return await _rpcTransicao(sb, 'cad_pedido_adiar', {});
    if (acao === 'cadastro.pedidoMarcar') return await _rpcTransicao(sb, 'cad_pedidos_marcar', { p_ids: (dados && dados.ids) || [], p_marcar: !!(dados && dados.marcar) });
    if (acao === 'cadastro.pedidosLista') return await _rpcTransicao(sb, 'cad_pedidos_lista', {});
    // Troca de senha com a senha atual: Edge Function minha-conta
    if (acao === 'conta.trocarSenha') return await _minhaConta(sb, 'trocarSenha', { senha_atual: dados.senhaAtual || '', nova_senha: dados.novaSenha || '' });

    // ── ALUNOS ────────────────────────────────────────────────────────────────
    if (acao === 'alunos.listar')    return await _alunosListar(sb, dados);
    if (acao === 'alunos.buscar')    return await _alunosBuscar(sb, dados);
    if (acao === 'alunos.criar')     return await _alunosCriar(sb, dados);
    if (acao === 'alunos.atualizar') return await _alunosAtualizar(sb, dados);
    if (acao === 'alunos.inativar')  return await _alunosInativar(sb, dados);
    if (acao === 'alunos.ativar')    return await _alunosAtivar(sb, dados);
    if (acao === 'alunos.inativarAluno') return await _alunosInativar(sb, dados);
    if (acao === 'alunos.ativarAluno')   return await _alunosAtivar(sb, dados);
    if (acao === 'alunos.buscarSensiveis') return await _alunosSensiveisBuscar(sb, dados);
    if (acao === 'alunos.buscarPorCpf')    return await _alunosBuscarPorCpf(sb, dados);
    if (acao === 'alunos.porId')           return await _alunosPorId(sb, dados);

    // ── CURSOS ────────────────────────────────────────────────────────────────
    if (acao === 'cursos.listar')    return await _cursosListar(sb, dados);
    if (acao === 'cursos.criar')     return await _cursosCriar(sb, dados);
    if (acao === 'cursos.atualizar') return await _cursosAtualizar(sb, dados);
    if (acao === 'cursos.salvarVinculos') return await _cursosSalvarVinculos(sb, dados);
    if (acao === 'idiomas.listar')        return await _idiomasListar(sb);

    // ── AVALIAÇÕES ────────────────────────────────────────────────────────────
    if (acao === 'avaliacoes.listar')    return await _avaliacoesListar(sb);
    if (acao === 'avaliacoes.criar')     return await _avaliacoesCriar(sb, dados);
    if (acao === 'avaliacoes.atualizar') return await _avaliacoesAtualizar(sb, dados);

    // ── SEMESTRES ─────────────────────────────────────────────────────────────
    if (acao === 'semestres.listar')     return await _semestresListar(sb, dados);
    if (acao === 'semestres.registrar')  return await _semestresRegistrar(sb, dados);
    if (acao === 'semestres.atualizar')  return await _semestresAtualizar(sb, dados);
    if (acao === 'semestres.getAtual')   return await _semestresGetAtual(sb);

    // ── CALENDÁRIO LETIVO ─────────────────────────────────────────────────────
    if (acao === 'calendario.listar')  return await _calendarioListar(sb, dados);
    if (acao === 'calendario.salvar')  return await _calendarioSalvar(sb, dados);

    // ── TURMAS ────────────────────────────────────────────────────────────────
    if (acao === 'turmas.listar')    return await _turmasListar(sb, dados);
    if (acao === 'turmas.criar')     return await _turmasCriar(sb, dados);
    if (acao === 'turmas.atualizar') return await _turmasAtualizar(sb, dados);

    // ── MATRÍCULAS ────────────────────────────────────────────────────────────
    if (acao === 'matriculas.listar')            return await _matriculasListar(sb, dados);
    if (acao === 'matriculas.criar')             return await _matriculasCriar(sb, dados);
    if (acao === 'matriculas.atualizarSituacao') return await _matriculasAtualizarSituacao(sb, dados);
    if (acao === 'matriculas.transferir')        return await _matriculasTransferir(sb, dados);

    // ── FREQUÊNCIAS ───────────────────────────────────────────────────────────
    if (acao === 'frequencias.listar')   return await _frequenciasListar(sb, dados);
    if (acao === 'frequencias.salvar')   return await _frequenciasSalvar(sb, dados);

    // ── CONTEÚDO ──────────────────────────────────────────────────────────────
    if (acao === 'conteudo.listar')  return await _conteudoListar(sb, dados);
    if (acao === 'conteudo.salvar')  return await _conteudoSalvar(sb, dados);

    // ── NOTAS ─────────────────────────────────────────────────────────────────
    if (acao === 'notas.listar')  return await _notasListar(sb, dados);
    if (acao === 'notas.salvar')  return await _notasSalvar(sb, dados);

    // ── OCORRÊNCIAS ───────────────────────────────────────────────────────────
    if (acao === 'ocorrencias.listar')   return await _ocorrenciasListar(sb, dados);
    if (acao === 'ocorrencias.criar')    return await _ocorrenciasCriar(sb, dados);
    if (acao === 'ocorrencias.responder') return await _ocorrenciasResponder(sb, dados);
    if (acao === 'ocorrencias.resolverStatus') return await _ocorrenciasResolverStatus(sb, dados);
    // Etapa 34: painel "Para mim", encaminhar e destinatários. As regras
    // (quem pode o quê) ficam nas funções do banco.
    if (acao === 'ocorrencias.marcarVista')   return await _rpcTransicao(sb, 'ocorrencia_marcar_vista', { p_ocorrencia_id: dados.id || dados.ocorrenciaId });
    if (acao === 'ocorrencias.marcarCiente')  return await _rpcTransicao(sb, 'ocorrencia_marcar_ciente', { p_ocorrencia_id: dados.id || dados.ocorrenciaId }, 'Ocorrência retirada do seu painel.');
    if (acao === 'ocorrencias.encaminhar')    return await _rpcTransicao(sb, 'ocorrencia_encaminhar', { p_ocorrencia_id: dados.id || dados.ocorrenciaId, p_destinatarios: dados.destinatarios || [] }, 'Ocorrência encaminhada.');
    if (acao === 'ocorrencias.destinatarios') return await _rpcTransicao(sb, 'ocorrencia_destinatarios_lista', { p_ocorrencia_id: dados.id || dados.ocorrenciaId });
    if (acao === 'ocorrencias.opcoesDestinatarios') return await _rpcTransicao(sb, 'oco_destinatarios_opcoes', { p_aluno_id: dados.aluno_id || dados.alunoId });
    if (acao === 'ocorrencias.minhaContagem') return await _rpcTransicao(sb, 'oco_minha_caixa_contagem', {});
    // Etapa 41: adiar ocorrências no "Para mim" (regras no banco).
    if (acao === 'ocorrencias.adiar')               return await _rpcTransicao(sb, 'ocorrencia_adiar', { p_ocorrencia_id: dados.id || dados.ocorrenciaId, p_ate: dados.ate });
    if (acao === 'ocorrencias.desfazerAdiamento')   return await _rpcTransicao(sb, 'ocorrencia_desfazer_adiamento', { p_ocorrencia_id: dados.id || dados.ocorrenciaId }, 'Ocorrência de volta ao seu painel.');
    if (acao === 'ocorrencias.adiamentosHistorico') return await _rpcTransicao(sb, 'ocorrencia_adiamentos_historico', { p_ocorrencia_id: dados.id || dados.ocorrenciaId });

    // ── CONFIG ────────────────────────────────────────────────────────────────
    if (acao === 'config.get')   return await _configGet(sb);
    if (acao === 'config.salvar') return await _configSalvar(sb, dados);

    // ── PÚBLICO-ALVO (tipos) ──────────────────────────────────────────────────
    if (acao === 'publicoAlvo.listar') return await _publicoAlvoListar(sb, dados);
    if (acao === 'publicoAlvo.salvar') return await _publicoAlvoSalvar(sb, dados);

    // ── AUDITORIA (leitura — só admin, pelo RLS) ──────────────────────────────
    if (acao === 'auditoria.listar') return await _auditoriaListar(sb, dados);

    // ── TRANSIÇÃO DE SEMESTRE (etapa 17) ─────────────────────────────────────
    if (acao === 'ciclo.estado')               return await _cicloEstado(sb);
    if (acao === 'ciclo.criarProximo')         return await _cicloCriarProximo(sb);
    if (acao === 'ciclo.salvarFases')          return await _cicloSalvarFases(sb, dados);
    if (acao === 'ciclo.salvarConfig')         return await _cicloSalvarConfig(sb, dados);
    if (acao === 'ciclo.alterarFaseSemestre')  return await _cicloAlterarFaseSemestre(sb, dados);

    // ── TRANSIÇÃO: TURMAS DO PRÓXIMO SEMESTRE (etapa 18) ────────────────────
    if (acao === 'transicao.viradaCandidatas') return await _rpcTransicao(sb, 'turmas_virada_candidatas', { p_idioma_id: dados && dados.idioma_id });
    if (acao === 'transicao.virar')            return await _rpcTransicao(sb, 'turmas_virar', { p_turma_ids: (dados && dados.turma_ids) || [] }, 'Virada concluída.');
    if (acao === 'transicao.turmaSalvar')      return await _rpcTransicao(sb, 'turmas_proximo_salvar', { p: dados || {} }, 'Turma salva.');
    if (acao === 'transicao.turmaAtribuir')    return await _rpcTransicao(sb, 'turmas_proximo_atribuir', { p_turma_id: dados && dados.turma_id, p_professor_id: (dados && dados.professor_id) || null, p_forcar: !!(dados && dados.forcar) }, 'Professor atualizado.');
    if (acao === 'transicao.turmaExcluir')     return await _rpcTransicao(sb, 'turmas_proximo_excluir', { p_turma_id: dados && dados.turma_id }, 'Turma excluída.');
    if (acao === 'transicao.renumerar')        return await _rpcTransicao(sb, 'turmas_renumerar', { p_semestre_id: dados && dados.semestre_id }, 'Turmas renumeradas.');

    // ── TRANSIÇÃO: ENCERRAMENTO DAS TURMAS (etapa 20) ───────────────────────
    if (acao === 'enc.turma')     return await _rpcTransicao(sb, 'encerramento_turma', { p_turma_id: dados && dados.turma_id });
    // Etapa 39: painel filtrado por idioma e/ou professor (vazio = todas as
    // turmas) e as opções desses filtros (idiomas e professores com turma).
    if (acao === 'enc.painel')    return await _rpcTransicao(sb, 'encerramento_painel', { p_idioma_id: (dados && dados.idioma_id) || null, p_professor_id: (dados && dados.professor_id) || null });
    if (acao === 'enc.filtros')   return await _rpcTransicao(sb, 'encerramento_filtros', {});
    if (acao === 'enc.entregar')  return await _rpcTransicao(sb, 'turma_entregar', { p_turma_id: dados && dados.turma_id }, 'Turma entregue.');
    if (acao === 'enc.devolver')  return await _rpcTransicao(sb, 'turma_devolver', { p_turma_id: dados && dados.turma_id }, 'Turma devolvida ao professor.');
    if (acao === 'enc.concluir')  return await _rpcTransicao(sb, 'turma_concluir', { p_turma_id: dados && dados.turma_id, p_forcar: !!(dados && dados.forcar) }, 'Turma concluída.');
    if (acao === 'enc.reabrir')   return await _rpcTransicao(sb, 'turma_reabrir', { p_turma_id: dados && dados.turma_id }, 'Turma reaberta.');
    if (acao === 'enc.sugerir')   return await _rpcTransicao(sb, 'encaminhamento_sugerir', { p_matricula_id: dados && dados.matricula_id, p_curso_id: (dados && dados.curso_id) || null, p_tipo: (dados && dados.tipo) || null, p_motivo: (dados && dados.motivo) || null }, 'Sugestão registrada.');
    if (acao === 'enc.definir')   return await _rpcTransicao(sb, 'encaminhamento_definir', { p_matricula_id: dados && dados.matricula_id, p_curso_id: (dados && dados.curso_id) || null, p_tipo: dados && dados.tipo, p_motivo: (dados && dados.motivo) || null, p_bypass_idade: !!(dados && dados.bypass_idade) }, 'Destino salvo.');
    if (acao === 'enc.recusar')   return await _rpcTransicao(sb, 'encaminhamento_recusar', { p_matricula_id: dados && dados.matricula_id, p_motivo: (dados && dados.motivo) || null }, 'Sugestão recusada.');

    // ── TRANSIÇÃO: DISPONIBILIDADE DOS PROFESSORES (etapa 19) ───────────────
    // Rematrícula (etapa 21 — Fase 5). Os papéis são conferidos no banco.
    if (acao === 'remat.painel')      return await _rpcTransicao(sb, 'rematricula_painel', {});
    // Etapa 49: painel paginado no banco (50 por página).
    if (acao === 'remat.resumo')      return await _rpcTransicao(sb, 'rematricula_painel_resumo', {});
    if (acao === 'remat.solicitacoes') return await _rpcTransicao(sb, 'rematricula_solicitacoes_pagina', {
      p_situacao: (dados && dados.situacao) || '', p_idioma: (dados && dados.idioma) || null, p_busca: (dados && dados.busca) || null,
      p_pagina: (dados && dados.pagina) || 1, p_por_pagina: (dados && dados.por_pagina) || 50 });
    if (acao === 'remat.semSolicitacao') return await _rpcTransicao(sb, 'rematricula_sem_solicitacao_pagina', {
      p_idioma: (dados && dados.idioma) || null, p_busca: (dados && dados.busca) || null,
      p_pagina: (dados && dados.pagina) || 1, p_por_pagina: (dados && dados.por_pagina) || 50 });
    if (acao === 'remat.cruzar')      return await _rpcTransicao(sb, 'rematricula_cruzar', {}, 'Cruzamento concluído.');
    if (acao === 'remat.deferir')     return await _rpcTransicao(sb, 'rematricula_deferir', { p_id: dados && dados.id, p_forcar: !!(dados && dados.forcar), p_motivo: (dados && dados.motivo) || null }, 'Rematrícula deferida.');
    if (acao === 'remat.indeferir')   return await _rpcTransicao(sb, 'rematricula_indeferir', { p_id: dados && dados.id, p_motivo: (dados && dados.motivo) || null }, 'Rematrícula indeferida.');
    if (acao === 'remat.reavaliar')   return await _rpcTransicao(sb, 'rematricula_reavaliar', { p_id: dados && dados.id }, 'Devolvida para a análise automática.');
    if (acao === 'remat.aluno')       return await _rpcTransicao(sb, 'rematricula_aluno', { p_codigo: (dados && dados.codigo) || '' });
    if (acao === 'remat.registrar')   return await _rpcTransicao(sb, 'rematricula_registrar', { p_origem_id: dados && dados.matricula_id, p_turma_id: dados && dados.turma_id }, 'Rematrícula registrada.');
    if (acao === 'remat.liberarModalidade') return await _rpcTransicao(sb, 'rematricula_liberar_modalidade', { p_origem_id: dados && dados.matricula_id, p_liberar: !!(dados && dados.liberar), p_motivo: (dados && dados.motivo) || null }, 'Exceção de modalidade salva.');

    // Nivelamento (etapa 22 — Fase 6). Os papéis são conferidos no banco.
    if (acao === 'niv.painel')        return await _rpcTransicao(sb, 'nivel_painel', {});
    if (acao === 'niv.provas')        return await _rpcTransicao(sb, 'nivel_provas', { p_data: dados && dados.data });
    if (acao === 'niv.vagasGerar')    return await _rpcTransicao(sb, 'nivel_vagas_gerar', { p: dados || {} }, 'Vagas criadas.');
    if (acao === 'niv.vagaSalvar')    return await _rpcTransicao(sb, 'nivel_vaga_salvar', { p_id: dados && dados.id, p_capacidade: dados && dados.capacidade != null && dados.capacidade !== '' ? Number(dados.capacidade) : null, p_observacao: (dados && dados.observacao) || null }, 'Vaga salva.');
    if (acao === 'niv.vagaExcluir')   return await _rpcTransicao(sb, 'nivel_vaga_excluir', { p_id: dados && dados.id }, 'Vaga excluída.');
    if (acao === 'niv.inscrever')     return await _rpcTransicao(sb, 'nivel_inscrever', { p: dados || {} }, 'Inscrição feita.');
    if (acao === 'niv.cancelar')      return await _rpcTransicao(sb, 'nivel_cancelar', { p_id: dados && dados.id, p_motivo: (dados && dados.motivo) || null }, 'Inscrição cancelada.');
    if (acao === 'niv.remarcar')      return await _rpcTransicao(sb, 'nivel_remarcar', { p_id: dados && dados.id, p_vaga_id: dados && dados.vaga_id }, 'Horário trocado.');
    if (acao === 'niv.oral')          return await _rpcTransicao(sb, 'nivel_oral_registrar', { p: dados || {} }, 'Prova oral registrada.');
    if (acao === 'niv.final')         return await _rpcTransicao(sb, 'nivel_final_registrar', { p: dados || {} }, 'Resultado final lançado.');
    if (acao === 'niv.finalLimpar')   return await _rpcTransicao(sb, 'nivel_final_limpar', { p_id: dados && dados.id, p_motivo: (dados && dados.motivo) || null }, 'Resultado final retirado.');

    // Matrícula de novatos (etapa 23 — Fase 7). Os papéis são conferidos no banco.
    if (acao === 'mat.painel')        return await _rpcTransicao(sb, 'mat_painel', { p_idioma_id: (dados && dados.idioma_id) || null });
    if (acao === 'mat.detalhe')       return await _rpcTransicao(sb, 'mat_detalhe', { p_id: dados && dados.id });
    if (acao === 'mat.importar')      return await _rpcTransicao(sb, 'mat_importar', { p_idioma_id: (dados && dados.idioma_id) || null, p_arquivo: (dados && dados.arquivo) || null, p_linhas: (dados && dados.linhas) || [], p_importacao_id: (dados && dados.importacao_id) || null });
    if (acao === 'mat.reverificar')   return await _rpcTransicao(sb, 'mat_reverificar', { p_idioma_id: (dados && dados.idioma_id) || null });
    if (acao === 'mat.validar')       return await _rpcTransicao(sb, 'mat_validar', { p_id: dados && dados.id, p_publico_tipo: (dados && dados.publico_tipo) || null }, 'Solicitação validada.');
    if (acao === 'mat.indeferir')     return await _rpcTransicao(sb, 'mat_indeferir', { p_id: dados && dados.id, p_motivo: (dados && dados.motivo) || null }, 'Solicitação indeferida.');
    if (acao === 'mat.reabrir')       return await _rpcTransicao(sb, 'mat_reabrir', { p_id: dados && dados.id }, 'Solicitação voltou para "a validar".');
    if (acao === 'mat.classificar')   return await _rpcTransicao(sb, 'mat_classificar', { p_idioma_id: (dados && dados.idioma_id) || null });
    if (acao === 'mat.efetivar')      return await _rpcTransicao(sb, 'mat_efetivar', { p_idioma_id: (dados && dados.idioma_id) || null });
    if (acao === 'mat.cursosIniciantes') return await _rpcTransicao(sb, 'cursos_iniciantes', { p_idioma_id: (dados && dados.idioma_id) || null });
    if (acao === 'mat.iniciantesSalvar') return await _rpcTransicao(sb, 'cursos_iniciantes_salvar', { p_curso_id: dados && dados.curso_id, p_aceita: !!(dados && dados.aceita) });

    if (acao === 'disp.painel')              return await _rpcTransicao(sb, 'disp_painel', {});
    if (acao === 'disp.slotsGerar')          return await _rpcTransicao(sb, 'disp_slots_gerar', {}, 'Slots gerados.');
    if (acao === 'disp.slotSalvar')          return await _rpcTransicao(sb, 'disp_slot_salvar', { p: dados || {} }, 'Slot salvo.');
    if (acao === 'disp.slotExcluir')         return await _rpcTransicao(sb, 'disp_slot_excluir', { p_slot_id: dados && dados.slot_id }, 'Slot excluído.');
    if (acao === 'disp.minimoPadrao')        return await _rpcTransicao(sb, 'disp_minimo_padrao_salvar', { p_minimo: dados && dados.minimo }, 'Mínimo padrão salvo.');
    if (acao === 'disp.minimoProfessor')     return await _rpcTransicao(sb, 'disp_minimo_professor_salvar', { p_professor_id: dados && dados.professor_id, p_minimo: (dados && dados.minimo != null && dados.minimo !== '') ? Number(dados.minimo) : null }, 'Mínimo salvo.');
    if (acao === 'disp.minimoSabado')        return await _rpcTransicao(sb, 'disp_minimo_sabado_salvar', { p_professor_id: dados && dados.professor_id, p_minimo: (dados && dados.minimo != null && dados.minimo !== '') ? Number(dados.minimo) : null }, 'Sábado salvo.');
    if (acao === 'disp.professoresTurma')    return await _rpcTransicao(sb, 'disp_professores_turma', { p_turma_id: dados && dados.turma_id });
    if (acao === 'disp.minha')               return await _rpcTransicao(sb, 'disp_minha', {});
    if (acao === 'disp.marcar')              return await _rpcTransicao(sb, 'disp_marcar', { p_slot_ids: (dados && dados.slot_ids) || [], p_professor_id: (dados && dados.professor_id) || null }, 'Disponibilidade salva.');
    // Etapa 27: envio com senha (Edge Function), registro pela coordenação,
    // comprovante, histórico e EAD de cada docente
    if (acao === 'disp.enviar')              return await _minhaConta(sb, 'enviarDisponibilidade', { senha: (dados && dados.senha) || '', slot_ids: (dados && dados.slot_ids) || [], ead: dados ? dados.ead : null, comentario: (dados && dados.comentario) || '' });
    if (acao === 'disp.registrarPor')        return await _rpcTransicao(sb, 'disp_registrar_por', { p_professor_id: dados && dados.professor_id, p_slot_ids: (dados && dados.slot_ids) || [], p_ead: dados ? dados.ead : null, p_comentario: (dados && dados.comentario) || null }, 'Disponibilidade registrada.');
    if (acao === 'disp.comprovante')         return await _rpcTransicao(sb, 'disp_comprovante', { p_envio_id: (dados && dados.envio_id) || null, p_professor_id: (dados && dados.professor_id) || null });
    if (acao === 'disp.envios')              return await _rpcTransicao(sb, 'disp_envios', { p_professor_id: (dados && dados.professor_id) || null });
    if (acao === 'disp.eadDocentes')         return await _rpcTransicao(sb, 'disp_ead_docentes', {});

    // ── RELATÓRIOS ────────────────────────────────────────────────────────────
    // ── COMENTÁRIOS ───────────────────────────────────────────────────────────
    if (acao === 'comentarios.listar') return await _comentariosListar(sb, dados);
    if (acao === 'comentarios.salvar') return await _comentariosSalvar(sb, dados);

    if (acao === 'relatorios.frequencia')  return await _relatoriosFrequencia(sb, dados);
    if (acao === 'relatorios.boletim')     return await _relatoriosBoletim(sb, dados);

    // ── ALIASES DE COMPATIBILIDADE (ações do sistema Apps Script) ───────────────
    if (acao === 'sistema.semestreAtual') return await _semestresGetAtual(sb);
    if (acao === 'sistema.config')        return await _configGet(sb);
    if (acao === 'sistema.menu')          return _ok([]);

    // ── ALIASES OCORRÊNCIAS ────────────────────────────────────────────────────
    if (acao === 'ocorrencias.listarRespostas')      return await _ocorrenciasListarRespostas(sb, dados);
    if (acao === 'ocorrencias.adicionarResposta')    return await _ocorrenciasResponder(sb, dados);
    if (acao === 'ocorrencias.atualizarStatus')      return await _ocorrenciasResolverStatus(sb, Object.assign({}, dados, { id: dados.ocorrenciaId, status: dados.novoStatus }));
    if (acao === 'ocorrencias.excluir')              return await _ocorrenciasExcluir(sb, dados);
    if (acao === 'ocorrencias.corrigir')             return await _ocorrenciasCorrigir(sb, dados);
    if (acao === 'ocorrencias.professoresDasTurmas') return await _ocorrenciasProfessoresDasTurmas(sb, dados);
    if (acao === 'ocorrencias.turmasAtivasDoAluno')  return await _ocorrenciasTurmasAtivasDoAluno(sb, dados);

    // ── ALIASES ALUNOS ────────────────────────────────────────────────────────
    if (acao === 'alunos.inativarCadastro') return await _alunosInativar(sb, Object.assign({}, dados, { id: dados.alunoId }));
    if (acao === 'alunos.ativarCadastro')   return await _alunosAtivar(sb, Object.assign({}, dados, { id: dados.alunoId }));
    if (acao === 'alunos.atualizar')        return await _alunosAtualizar(sb, Object.assign({}, dados, { id: dados.alunoId || dados.id }));

    return _err('Ação desconhecida: ' + acao, 404);

  } catch (e) {
    console.error('postApi erro [' + acao + ']:', e);
    return _err(e.message || 'Erro interno', 500);
  }
}

// =============================================================================
// AUTENTICAÇÃO
// =============================================================================

async function _login(sb, dados) {
  // Aceita tanto { email, senha } quanto { loginOuEmail, senha } (compatibilidade com f2-login.html)
  var emailOuLogin = dados.email || dados.loginOuEmail || '';
  var senha = dados.senha || '';
  if (!emailOuLogin || !senha) {
    return _err('E-mail e senha são obrigatórios.', 400);
  }

  // Login (ou e-mail) + senha → sessão, pela Edge Function `login` (17/10).
  // A resolução login→e-mail acontece no servidor, então o e-mail de outras
  // contas nunca chega ao navegador. Substitui a antiga RPC `login_para_email`,
  // que era chamável sem login. A função já devolve as mensagens em português.
  var fn = await sb.functions.invoke('login', {
    body: { login: emailOuLogin, senha: senha },
  });
  var r = fn.data;
  if (fn.error || !r) {
    return _err('Não foi possível conectar ao servidor de login. Tente novamente.', 500);
  }
  if (!r.sucesso) {
    return _err(r.erro || 'Usuário ou senha incorretos.', r.status || 401);
  }

  var res = await sb.auth.setSession({
    access_token:  r.access_token,
    refresh_token: r.refresh_token,
  });
  if (res.error || !res.data || !res.data.user) {
    return _err('Não foi possível iniciar a sessão. Tente novamente.', 500);
  }

  // Buscar perfil SGE do usuário na tabela usuarios
  var perfil = await sb
    .from('usuarios')
    .select('id, external_id, login, nome, email, papel, situacao_ativo')
    .eq('auth_user_id', res.data.user.id)
    .single();

  if (perfil.error || !perfil.data) {
    await sb.auth.signOut();
    return _err('Usuário não encontrado no sistema. Contate o administrador.', 403);
  }
  if (!perfil.data.situacao_ativo) {
    await sb.auth.signOut();
    return _err('Usuário inativo. Contate o administrador.', 403);
  }

  Auth.salvar(perfil.data);
  // Entrou com senha provisória (gerada pelo admin): precisa criar a própria
  // antes de usar o sistema. A tela de login mostra o passo "Defina sua senha".
  var deveTrocar = !!(res.data.user.user_metadata && res.data.user.user_metadata.deve_trocar_senha);
  var resposta = _ok({
    usuario:          perfil.data,
    primeiroAcesso:   deveTrocar,
    duracaoSegundos:  Auth.SESSAO_SEGUNDOS,
  }, 'Login realizado com sucesso.');
  resposta.primeirAcesso = deveTrocar; // nome que o f2-login.html confere
  return resposta;
}

async function _logout(sb) {
  await sb.auth.signOut();
  Auth.limpar();
  return _ok(null, 'Logout realizado.');
}

async function _verificarSessao(sb) {
  var res = await sb.auth.getSession();
  if (!res.data || !res.data.session) {
    return _err('Sessão inválida ou expirada.', 401);
  }
  // Sempre relê o perfil no banco: se o usuário foi inativado ou mudou de
  // papel, isso vale já no próximo carregamento da página.
  var sessUser = res.data.session.user;
  var perfil = await sb
    .from('usuarios')
    .select('id, external_id, login, nome, email, papel, situacao_ativo')
    .eq('auth_user_id', sessUser.id)
    .maybeSingle();
  if (perfil.error) {
    // Falha de rede/servidor: segue com o perfil guardado, se houver
    var local = Auth.getUsuario();
    if (local) return _ok({ usuario: local, duracaoSegundos: Auth.SESSAO_SEGUNDOS });
    return _err(perfil.error.message, 500);
  }
  if (!perfil.data) {
    await sb.auth.signOut();
    Auth.limpar();
    return _err('Usuário não encontrado no sistema. Contate o administrador.', 403);
  }
  if (!perfil.data.situacao_ativo) {
    await sb.auth.signOut();
    Auth.limpar();
    return _err('Usuário inativo. Contate a coordenação.', 403);
  }
  if (Auth.getUsuario()) {
    // Atualiza o perfil guardado sem reiniciar o contador de sessão
    try { localStorage.setItem('sge_usuario', JSON.stringify(perfil.data)); } catch (e) {}
  } else {
    Auth.salvar(perfil.data);
  }
  return _ok({
    usuario:         perfil.data,
    deveTrocarSenha: !!(sessUser.user_metadata && sessUser.user_metadata.deve_trocar_senha),
    duracaoSegundos: Auth.SESSAO_SEGUNDOS,
  });
}

// Usada no primeiro acesso (convite ou senha provisória) e na recuperação de
// senha. Em todos os casos já existe uma sessão: a do login com a senha
// provisória, ou a aberta pelo link do e-mail (index.html).
async function _definirNovaSenha(sb, dados) {
  if (!dados.novaSenha) return _err('Nova senha é obrigatória.', 400);
  var sessao = await sb.auth.getSession();
  if (!sessao.data || !sessao.data.session) {
    return _err('O link expirou ou já foi usado. Volte ao login e use "Esqueci minha senha" para receber outro.', 401);
  }
  var res = await sb.auth.updateUser({ password: dados.novaSenha, data: { deve_trocar_senha: false } });
  if (res.error) {
    var msg = res.error.message || '';
    if (msg.includes('different from the old')) return _err('A nova senha precisa ser diferente da anterior.', 400);
    if (msg.toLowerCase().includes('weak') || msg.includes('at least')) return _err('Senha fraca: siga as regras indicadas.', 400);
    return _err(msg, 400);
  }
  var perfil = await sb
    .from('usuarios')
    .select('id, external_id, login, nome, email, papel, situacao_ativo')
    .eq('auth_user_id', sessao.data.session.user.id)
    .maybeSingle();
  if (perfil.error || !perfil.data) {
    await sb.auth.signOut();
    return _err('Senha definida, mas o seu cadastro não foi encontrado no sistema. Contate a coordenação.', 403);
  }
  if (!perfil.data.situacao_ativo) {
    await sb.auth.signOut();
    return _err('Usuário inativo. Contate a coordenação.', 403);
  }
  Auth.salvar(perfil.data);
  return _ok({ usuario: perfil.data, duracaoSegundos: Auth.SESSAO_SEGUNDOS }, 'Senha definida com sucesso.');
}

// =============================================================================
// USUÁRIOS
// =============================================================================

async function _usuariosListar(sb, dados) {
  var res = await _buscarTodas(function(opcoes) {
    return sb.from('usuarios')
      .select('id, external_id, login, nome, email, papel, situacao_ativo, criado_em', opcoes)
      .order('nome').order('id');
  });
  if (res.error) return _err(res.error.message);
  var lista = res.data || [];
  // A tela de Usuários pede também a situação da conta de acesso (convite
  // pendente, último acesso...). Se a Edge Function falhar, lista sem isso.
  if (dados && dados.comAcesso) {
    var st = await _usuariosAdmin(sb, 'statusAcesso', {});
    if (st.sucesso && st.dados) {
      lista.forEach(function(u) { u.acesso = st.dados[u.id] || null; });
    }
  }
  return _ok(lista);
}

// Endereço desta página — para onde os links dos e-mails (convite e nova
// senha) devem levar. Precisa estar em Authentication → URL Configuration →
// Redirect URLs no painel do Supabase.
function _urlApp() {
  return window.location.origin + window.location.pathname;
}

function _camposUsuario(dados) {
  var c = { id: dados.id || dados.usuarioId };
  ['nome', 'login', 'email', 'papel'].forEach(function(k) {
    if (dados[k] !== undefined && dados[k] !== null) c[k] = dados[k];
  });
  return c;
}

// Chama a Edge Function usuarios-admin. Ela responde sempre
// { sucesso, dados, mensagem } com a mensagem já em português.
async function _usuariosAdmin(sb, acao, corpo) {
  try {
    var res = await sb.functions.invoke('usuarios-admin', {
      body: Object.assign({ acao: acao }, corpo || {}),
    });
    if (res.error) {
      console.error('usuarios-admin [' + acao + ']:', res.error);
      return _err('Não foi possível falar com o servidor de usuários (Edge Function "usuarios-admin"). ' +
        'Confira se ela foi publicada. Detalhe: ' + (res.error.message || ''), 502);
    }
    var d = res.data || {};
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
    if (!d.sucesso) return _err(d.mensagem || 'Operação não concluída.', 400);
    return _ok(d.dados, d.mensagem);
  } catch (e) {
    return _err(e.message || 'Erro ao chamar o servidor de usuários.', 500);
  }
}

// Chama a Edge Function minha-conta (etapa 24): ações do próprio usuário
// sobre a conta de acesso. Mesmo formato de resposta da usuarios-admin.
async function _minhaConta(sb, acao, corpo) {
  try {
    var res = await sb.functions.invoke('minha-conta', {
      body: Object.assign({ acao: acao }, corpo || {}),
    });
    if (res.error) {
      console.error('minha-conta [' + acao + ']:', res.error);
      return _err('Não foi possível falar com o servidor (Edge Function "minha-conta"). ' +
        'Confira se ela foi publicada. Detalhe: ' + (res.error.message || ''), 502);
    }
    var d = res.data || {};
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
    if (!d.sucesso) return _err(d.mensagem || 'Operação não concluída.', 400);
    return _ok(d.dados, d.mensagem);
  } catch (e) {
    return _err(e.message || 'Erro ao chamar o servidor.', 500);
  }
}

// -----------------------------------------------------------------------------
// _nomesPublicos() — resolve nomes de usuários via a view `usuarios_publico`
// (id, nome, external_id), que qualquer autenticado pode ler mesmo com a
// tabela `usuarios` travada para admin/coordenação. Usada em todo lugar que
// antes fazia join direto com `usuarios!fk(nome)` — esse join deixou de
// funcionar para professor/secretaria depois que a leitura de `usuarios` foi
// restrita (etapa 4 do plano de migração — revisão de RLS por papel).
// -----------------------------------------------------------------------------
async function _nomesPublicos(sb, ids) {
  var unicos = (ids || []).filter(function(v) { return !!v; })
    .filter(function(v, i, arr) { return arr.indexOf(v) === i; });
  if (!unicos.length) return {};
  // `usuarios_publico` é uma function (não uma view — o Supabase Advisor
  // bloqueia views SECURITY DEFINER), então a chamada é via rpc().
  var res = await sb.rpc('usuarios_publico', { ids: unicos });
  if (res.error) {
    console.error('_nomesPublicos erro:', res.error);
    return {};
  }
  var mapa = {};
  (res.data || []).forEach(function(u) { mapa[u.id] = u; });
  return mapa;
}

// =============================================================================
// ALUNOS
// =============================================================================

async function _alunosListar(sb, dados) {
  dados = dados || {};
  var pagina = parseInt(dados.pagina, 10) || 1;
  var tamanhoPagina = parseInt(dados.tamanhoPagina, 10) || 20;
  var de = (pagina - 1) * tamanhoPagina;
  var ate = de + tamanhoPagina - 1;

  var query = sb.from('alunos')
    .select('id, external_id, nome_completo, nome_social, nascimento, nascimento_uf, nascimento_municipio, genero, raca, estado_civil, estrangeiro, telefone, email, municipio, uf, bairro, pcd, pcd_tipo, situacao_ativo, inscricao_data_hora', { count: 'exact' })
    .order('nome_completo').order('id'); // 'id' desempata nomes iguais (senão a paginação repete/pula alunos)
  if (dados.somenteAtivos) query = query.eq('situacao_ativo', true);
  if (dados.busca) query = query.or('nome_completo.ilike.%' + dados.busca + '%,nome_social.ilike.%' + dados.busca + '%');
  query = query.range(de, ate);

  var res = await query;
  if (res.error) return _err(res.error.message);
  var totalRegistros = typeof res.count === 'number' ? res.count : (res.data || []).length;
  var totalPaginas = Math.max(1, Math.ceil(totalRegistros / tamanhoPagina));
  return _ok({ dados: res.data || [], totalRegistros: totalRegistros, totalPaginas: totalPaginas });
}

// Normaliza um registro de aluno do banco (snake_case) para o formato dos módulos HTML (PascalCase)
function _normalizarAluno(a) {
  if (!a) return a;
  var nomeSocial = a.nome_social || '';
  var nomeExibicao = nomeSocial || a.nome_completo || '';
  return {
    // IDs
    AlunoID:            a.external_id || a.id,
    id:                 a.id,
    external_id:        a.external_id,
    // Nomes
    NomeCompleto:       a.nome_completo || '',
    NomeSocial:         nomeSocial,
    NomeSocialBoolean:  !!nomeSocial,
    NomeExibicao:       nomeExibicao,
    // Dados pessoais
    Nascimento:         a.nascimento || '',
    NascimentoUF:       a.nascimento_uf || '',
    NascimentoMunicipio: a.nascimento_municipio || '',
    Genero:             a.genero || '',
    Raca:               a.raca || '',
    EstadoCivil:        a.estado_civil || '',
    Estrangeiro:        a.estrangeiro || false,
    // Contato
    Telefone:           a.telefone || '',
    email:              a.email || '',
    // Endereço
    Municipio:          a.municipio || '',
    UF:                 a.uf || '',
    Bairro:             a.bairro || '',
    // PcD
    PcDBoolean:         a.pcd || false,
    PcDTipo:            a.pcd_tipo || '',
    // Situação
    SituacaoAluno:      a.situacao_ativo !== false,
    InscricaoDataHora:  a.inscricao_data_hora || '',
    // snake_case também (para compatibilidade futura)
    nome_completo:      a.nome_completo,
    nome_social:        a.nome_social,
    situacao_ativo:     a.situacao_ativo,
    pcd:                a.pcd,
    pcd_tipo:           a.pcd_tipo,
  };
}

async function _alunosBuscar(sb, dados) {
  if (!dados.termo) return _err('Termo de busca é obrigatório.', 400);
  var res = await sb.from('alunos')
    .select('id, external_id, nome_completo, nome_social, telefone, email, municipio, uf, bairro, pcd, pcd_tipo, situacao_ativo, nascimento, nascimento_uf, nascimento_municipio, genero, raca, estado_civil, estrangeiro, inscricao_data_hora')
    .or('nome_completo.ilike.%' + dados.termo + '%,nome_social.ilike.%' + dados.termo + '%')
    .order('nome_completo')
    .limit(100);
  if (res.error) return _err(res.error.message);
  return _ok(res.data || []);
}

// Um aluno pelo id (etapa 34: "Ver aluno" no Início abre a ficha certa).
// Mesmas colunas de _alunosListar; o RLS de `alunos` decide se a pessoa vê.
async function _alunosPorId(sb, dados) {
  var id = dados.id || dados.aluno_id;
  if (!id) return _err('ID do aluno é obrigatório.', 400);
  var res = await sb.from('alunos')
    .select('id, external_id, nome_completo, nome_social, nascimento, nascimento_uf, nascimento_municipio, genero, raca, estado_civil, estrangeiro, telefone, email, municipio, uf, bairro, pcd, pcd_tipo, situacao_ativo, inscricao_data_hora')
    .eq('id', id).maybeSingle();
  if (res.error) return _err(res.error.message);
  if (!res.data) return _err('Aluno não encontrado ou sem permissão para vê-lo.', 404);
  return _ok(res.data);
}

// Procura cadastro(s) com o mesmo CPF (aluno que volta). A comparação é
// feita no banco, pela função alunos_buscar_por_cpf (etapa 11), que só
// responde para admin/coordenação/secretaria e devolve os dados públicos do
// aluno — nunca o CPF. Só dígitos; CPF incompleto devolve lista vazia.
async function _alunosBuscarPorCpf(sb, dados) {
  var cpf = String(dados.cpf || '').replace(/\D/g, '');
  if (cpf.length !== 11) return _ok([]);
  var res = await sb.rpc('alunos_buscar_por_cpf', { p_cpf: cpf });
  if (res.error) return _err(res.error.message);
  return _ok(res.data || []);
}

async function _alunosCriar(sb, dados) {
  if (!dados.nome_completo) return _err('Nome completo é obrigatório.', 400);
  // Separar campos sensíveis dos campos públicos
  var camposPublicos = {
    nome_completo:        dados.nome_completo,
    nome_social:          dados.nome_social || null,
    nascimento:           dados.nascimento || null,
    nascimento_uf:        dados.nascimento_uf || null,
    nascimento_municipio: dados.nascimento_municipio || null,
    genero:               dados.genero || null,
    raca:                 dados.raca || null,
    estado_civil:         dados.estado_civil || null,
    estrangeiro:          dados.estrangeiro || false,
    telefone:             dados.telefone || null,
    email:                dados.email || null,
    municipio:            dados.municipio || null,
    uf:                   dados.uf || null,
    bairro:               dados.bairro || null,
    pcd:                  dados.pcd || false,
    pcd_tipo:             dados.pcd_tipo || null,
    situacao_ativo:       true,
  };
  var res = await sb.from('alunos').insert(camposPublicos).select().single();
  if (res.error) return _err(res.error.message);

  // Inserir dados sensíveis via Edge Function (alunos-sensiveis)
  var avisoSensiveis = '';
  var temCamposSensiveis = dados.cpf_ou_cin || dados.cep || dados.endereco || dados.pcd_laudo_url ||
    dados.menor || dados.responsavel1_nome || dados.publico_alvo || dados.povo_tradicional;
  if (temCamposSensiveis) {
    var resSens = await _salvarSensiveis(sb, res.data.id, dados);
    if (!resSens.sucesso) {
      avisoSensiveis = ' Atenção: dados sensíveis (CPF/endereço/responsável) NÃO foram salvos — ' + resSens.mensagem;
    }
  }
  return _ok(res.data, 'Aluno cadastrado com sucesso.' + avisoSensiveis);
}

async function _alunosAtualizar(sb, dados) {
  if (!dados.id) return _err('ID do aluno é obrigatório.', 400);
  var camposPublicos = {};
  var camposSensiveis = {};
  var publicosKeys = ['nome_completo','nome_social','nascimento','nascimento_uf',
    'nascimento_municipio','genero','raca','estado_civil','estrangeiro',
    'telefone','email','municipio','uf','bairro','pcd','pcd_tipo'];
  var sensiveisKeys = ['cpf_ou_cin','passaporte','cep','endereco','numero',
    'complemento','pcd_laudo_url','povo_tradicional','povo_tradicional_nome',
    'menor','responsavel1_nome','responsavel1_telefone','responsavel1_email',
    'responsavel1_parentesco','responsavel2_nome','responsavel2_parentesco',
    'responsavel2_telefone','publico_alvo','publico_comprovante_url'];
  publicosKeys.forEach(function(k) { if (k in dados) camposPublicos[k] = dados[k]; });
  sensiveisKeys.forEach(function(k) { if (k in dados) camposSensiveis[k] = dados[k]; });

  if (Object.keys(camposPublicos).length > 0) {
    var res = await sb.from('alunos').update(camposPublicos).eq('id', dados.id);
    if (res.error) return _err(res.error.message);
  }
  if (Object.keys(camposSensiveis).length > 0) {
    var resSens = await _salvarSensiveis(sb, dados.id, camposSensiveis);
    if (!resSens.sucesso) {
      return _err('Aluno atualizado, mas os dados sensíveis (CPF/endereço/responsável) NÃO foram salvos: ' + resSens.mensagem);
    }
  }
  return _ok(null, 'Aluno atualizado.');
}

// Inativar / reativar aluno passam pela função `alunos_alterar_situacao` do
// banco (claude/etapa9-auditoria.sql) em vez de um UPDATE direto: é o único
// jeito de o MOTIVO digitado na tela chegar até o registro de auditoria (o
// gatilho de auditoria roda dentro do banco e não enxerga o que o navegador
// mandou). A função respeita o RLS de `alunos` de quem chamou e devolve
// false quando nenhuma linha foi alterada (sem permissão ou aluno inexistente).
async function _alunosAlterarSituacao(sb, alunoId, ativo, motivo, automatico) {
  var res = await sb.rpc('alunos_alterar_situacao', {
    p_aluno_id:   alunoId,
    p_ativo:      ativo,
    p_motivo:     motivo || null,
    p_automatico: !!automatico,
  });
  if (res.error) return { ok: false, mensagem: res.error.message };
  if (res.data !== true) return { ok: false, mensagem: 'Nenhuma alteração gravada — verifique se você tem permissão para alterar este aluno.' };
  return { ok: true };
}

async function _alunosInativar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var r = await _alunosAlterarSituacao(sb, dados.id, false, dados.motivo, false);
  if (!r.ok) return _err(r.mensagem, 403);
  return _ok(null, 'Aluno inativado.');
}

async function _alunosAtivar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var r = await _alunosAlterarSituacao(sb, dados.id, true, dados.motivo, false);
  if (!r.ok) return _err(r.mensagem, 403);
  return _ok(null, 'Aluno reativado.');
}

// Salvar dados sensíveis via Edge Function `alunos-sensiveis` (service_role
// no servidor, RLS de alunos_sensiveis continua bloqueando tudo no cliente).
// Retorna sempre { sucesso, mensagem } — nunca lança.
async function _salvarSensiveis(sb, alunoId, dados) {
  try {
    var res = await sb.functions.invoke('alunos-sensiveis', {
      body: { acao: 'salvar', aluno_id: alunoId, dados: dados },
    });
    if (res.error) {
      console.error('_salvarSensiveis erro:', res.error);
      return { sucesso: false, mensagem: res.error.message || 'Erro ao chamar a Edge Function.' };
    }
    if (res.data && res.data.sucesso === false) {
      return { sucesso: false, mensagem: res.data.mensagem || 'Falha ao salvar dados sensíveis.' };
    }
    return { sucesso: true };
  } catch (e) {
    console.error('_salvarSensiveis exceção:', e);
    return { sucesso: false, mensagem: e.message || 'Erro ao salvar dados sensíveis.' };
  }
}

// Buscar dados sensíveis via Edge Function `alunos-sensiveis`.
// Só retorna dados se o papel do usuário logado tiver permissão
// (checado no próprio servidor da Edge Function).
async function _alunosSensiveisBuscar(sb, dados) {
  if (!dados.aluno_id) return _err('aluno_id é obrigatório.', 400);
  try {
    var res = await sb.functions.invoke('alunos-sensiveis', {
      body: { acao: 'buscar', aluno_id: dados.aluno_id },
    });
    if (res.error) {
      return _err(res.error.message || 'Erro ao buscar dados sensíveis.', 500);
    }
    if (res.data && res.data.sucesso === false) {
      return _err(res.data.mensagem || 'Sem permissão para ver dados sensíveis.', 403);
    }
    return _ok((res.data && res.data.dados) || {});
  } catch (e) {
    return _err(e.message || 'Erro ao buscar dados sensíveis.', 500);
  }
}

// =============================================================================
// CURSOS
// =============================================================================

async function _cursosListar(sb, dados) {
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('cursos')
      .select('id, external_id, nome, sigla, idade_minima_meses, idade_maxima_meses, ativo, idioma_id, idiomas(id, nome), curso_avaliacoes(avaliacao_id, ordem)', opcoes)
      .order('sigla').order('id');
    if (dados && dados.idioma) {
      query = query.eq('idiomas.nome', dados.idioma);
    }
    return query;
  });
  if (res.error) return _err(res.error.message);
  // Próximos cursos: consulta à parte (curso_proximos tem duas ligações com
  // cursos, o que complica o join direto) e junta aqui.
  var prox = await sb.from('curso_proximos').select('curso_id, proximo_id, ordem');
  var mapa = {};
  (prox.data || []).forEach(function(p) { (mapa[p.curso_id] = mapa[p.curso_id] || []).push(p); });
  (res.data || []).forEach(function(c) { c.curso_proximos = mapa[c.id] || []; });
  return _ok(res.data);
}

async function _cursosCriar(sb, dados) {
  if (!dados.nome || !dados.sigla || !dados.idioma_id) {
    return _err('Nome, sigla e idioma são obrigatórios.', 400);
  }
  var res = await sb.from('cursos').insert(dados).select().single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Curso criado.');
}

async function _cursosAtualizar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var res = await sb.from('cursos').update(dados).eq('id', dados.id);
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Curso atualizado.');
}

// Avaliações vinculadas e próximos cursos de um curso, gravados de uma vez
// pela função cursos_salvar_vinculos (claude/etapa15-cursos-vinculos.sql),
// que só aceita admin e coordenação.
async function _cursosSalvarVinculos(sb, dados) {
  if (!dados.curso_id) return _err('Curso é obrigatório.', 400);
  var res = await sb.rpc('cursos_salvar_vinculos', {
    p_curso_id:   dados.curso_id,
    p_avaliacoes: dados.avaliacoes || [],
    p_proximos:   dados.proximos || [],
  });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Vínculos salvos.');
}

async function _idiomasListar(sb) {
  var res = await sb.from('idiomas').select('id, nome, ativo').order('nome');
  if (res.error) return _err(res.error.message);
  return _ok(res.data || []);
}

// =============================================================================
// AVALIAÇÕES
// =============================================================================

async function _avaliacoesListar(sb) {
  var res = await sb.from('avaliacoes').select('*').order('componente_nota');
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _avaliacoesCriar(sb, dados) {
  var res = await sb.from('avaliacoes').insert(dados).select().single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Avaliação criada.');
}

async function _avaliacoesAtualizar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var res = await sb.from('avaliacoes').update(dados).eq('id', dados.id);
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Avaliação atualizada.');
}

// =============================================================================
// SEMESTRES
// =============================================================================

// Semestre OCULTO (visualizacao_ativa = false) — ex.: o próximo semestre em
// preparação na transição (D-50) — não aparece nas listas das telas comuns
// (relatórios etc.). Só a tela de Configurações pede { incluirOcultos: true }.
async function _semestresListar(sb, dados) {
  var query = sb.from('semestres').select('*').order('criado_em', { ascending: false });
  if (!(dados && dados.incluirOcultos)) query = query.or('visualizacao_ativa.is.null,visualizacao_ativa.eq.true');
  var res = await query;
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _semestresGetAtual(sb) {
  var res = await sb.from('semestres').select('*').eq('semestre_atual', true).single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _semestresRegistrar(sb, dados) {
  if (!dados.rotulo) return _err('Rótulo do semestre é obrigatório.', 400);
  // Se for marcar como atual, desmarcar o anterior
  if (dados.semestre_atual) {
    await sb.from('semestres').update({ semestre_atual: false }).eq('semestre_atual', true);
  }
  var res = await sb.from('semestres').insert(dados).select().single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Semestre registrado.');
}

async function _semestresAtualizar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  if (dados.semestre_atual) {
    await sb.from('semestres').update({ semestre_atual: false }).eq('semestre_atual', true);
  }
  var res = await sb.from('semestres').update(dados).eq('id', dados.id);
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Semestre atualizado.');
}

// =============================================================================
// TRANSIÇÃO DE SEMESTRE (etapa 17 — claude/etapa17-transicao-calendario.sql)
// =============================================================================
// ciclo_estado() devolve, para qualquer usuário logado:
//   { agora, ativo, atual:{id,external_id,rotulo}, proximo:{id,external_id,
//     rotulo,fase,edicao_ativa,visualizacao_ativa} | null, config:{...} | null,
//     fases:[{tipo,ordem,nome,descricao,inicio,fim,observacao}] }
// Criar o próximo semestre e gravar as datas são funções do banco que só
// aceitam admin; opções e fase do semestre são gravadas direto nas tabelas
// (o RLS só deixa o admin alterar ciclo_config).
// -----------------------------------------------------------------------------

async function _cicloEstado(sb) {
  var res = await sb.rpc('ciclo_estado');
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _cicloCriarProximo(sb) {
  var res = await sb.rpc('ciclo_criar_proximo_semestre');
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Próximo semestre criado.');
}

// dados = { semestre_id, fases: [{ tipo, inicio, fim, observacao }] }
// inicio/fim em ISO (com fuso) ou vazio.
async function _cicloSalvarFases(sb, dados) {
  if (!dados || !dados.semestre_id) return _err('Semestre não informado.', 400);
  var res = await sb.rpc('ciclo_salvar_fases', { p_semestre_id: dados.semestre_id, p_fases: dados.fases || [] });
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Datas do ciclo salvas.');
}

var CAMPOS_CICLO_CONFIG = ['transicao_ativa', 'manter_modalidade', 'aplicar_decreto_46371',
  'freq_baixa_desistente', 'autoinscricao_nivelamento', 'limite_lembrete_documentos', 'cota_prioritaria_pct'];

// dados = { semestre_id, ...campos de CAMPOS_CICLO_CONFIG }
async function _cicloSalvarConfig(sb, dados) {
  if (!dados || !dados.semestre_id) return _err('Semestre não informado.', 400);
  var campos = {};
  CAMPOS_CICLO_CONFIG.forEach(function(k) { if (k in dados) campos[k] = dados[k]; });
  if (!Object.keys(campos).length) return _err('Nada para salvar.', 400);
  // .select(): quando o RLS barra o UPDATE, o Supabase não dá erro — só
  // devolve zero linhas.
  var res = await sb.from('ciclo_config').update(campos).eq('semestre_id', dados.semestre_id).select('id');
  if (res.error) return _err(res.error.message);
  if (!res.data || !res.data.length) return _err('Nada foi gravado. Somente o admin pode alterar as opções do ciclo.', 403);
  return _ok(null, 'Opções do ciclo salvas.');
}

// Funções do banco da transição (etapa 18): todas conferem o papel
// (admin/coordenação) e o semestre lá dentro; aqui só repassa.
// Erro que começa com "DISPONIBILIDADE:" (etapa 19, D-55) é um AVISO: a tela
// pergunta e, se a coordenação confirmar, chama de novo com forcar.
async function _rpcTransicao(sb, funcao, params, msgOk) {
  var res = await sb.rpc(funcao, params);
  if (res.error) {
    var msg = res.error.message || '';
    // Avisos que a tela confirma e reenviam forçando: disponibilidade (etapa
    // 19), conclusão de turma não entregue (etapa 20) e idade fora da faixa
    // do curso de destino (etapa 20).
    var prefixo = ['DISPONIBILIDADE:', 'CONFIRMAR:', 'IDADE:'].filter(function(p) { return msg.indexOf(p) === 0; })[0];
    if (prefixo) {
      var aviso = msg.slice(prefixo.length).trim();
      return { sucesso: false, dados: { confirmacaoNecessaria: true, tipo: prefixo.slice(0, -1) }, mensagem: aviso.charAt(0).toUpperCase() + aviso.slice(1), codigo: 409 };
    }
    return _err(msg);
  }
  return _ok(res.data, msgOk);
}

var FASES_SEMESTRE = ['planejamento', 'inscricoes', 'em_andamento', 'encerrado'];

// dados = { semestre_id, fase } — só para o próximo semestre (planejamento ↔ inscrições).
// A passagem para 'em_andamento' é a virada do semestre (Fase 8), não esta ação.
async function _cicloAlterarFaseSemestre(sb, dados) {
  if (!dados || !dados.semestre_id || FASES_SEMESTRE.indexOf(dados.fase) === -1) return _err('Dados inválidos.', 400);
  if (dados.fase !== 'planejamento' && dados.fase !== 'inscricoes') {
    return _err('Por aqui, o próximo semestre só pode ficar em "Planejamento" ou "Inscrições".', 400);
  }
  var res = await sb.from('semestres').update({ fase: dados.fase })
    .eq('id', dados.semestre_id).eq('semestre_atual', false).select('id');
  if (res.error) return _err(res.error.message);
  if (!res.data || !res.data.length) return _err('Nada foi gravado.', 403);
  return _ok(null, 'Fase do semestre atualizada.');
}

// =============================================================================
// CALENDÁRIO LETIVO
// =============================================================================
// Tabela `calendario` (schema Supabase): id, semestre_id, data_aula, tipo
// ('LETIVO'/'NAO_LETIVO'), descricao (motivo — feriado, ponto facultativo,
// "Aulas ONLINE" etc., pode acompanhar tanto dias letivos quanto não
// letivos), criado_em. A tabela já existia no schema mas nunca tinha sido
// populada nem exposta aqui — o calendário letivo do Apps Script nunca foi
// migrado (ver claude/technical-learnings.md e claude/etapa6-calendario-letivo.sql
// para a importação dos dados do semestre atual).
// -----------------------------------------------------------------------------

async function _calendarioListar(sb, dados) {
  // Sem filtro de semestre (ex.: f8-relatorios.html) traz o calendário de
  // TODOS os semestres — ~140 dias cada, passa de 1000 em poucos semestres.
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('calendario').select('*', opcoes).order('data_aula').order('semestre_id');
    if (dados && dados.semestre_id) query = query.eq('semestre_id', dados.semestre_id);
    return query;
  });
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _calendarioSalvar(sb, dados) {
  // dados.registros = [{ semestre_id, data_aula, tipo, descricao }, ...]
  // Upsert por (semestre_id, data_aula) — permite tanto a importação inicial
  // em lote quanto reenviar/corrigir um dia específico depois, sem duplicar
  // linha. Exige a constraint única criada em
  // claude/etapa6-calendario-letivo.sql.
  if (!dados.registros || !dados.registros.length) return _err('Nenhum registro enviado.', 400);
  var res = await sb.from('calendario').upsert(dados.registros, { onConflict: 'semestre_id,data_aula' });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Calendário salvo.');
}

// =============================================================================
// TURMAS
// =============================================================================

async function _turmasListar(sb, dados) {
  // Semestre OCULTO (o próximo semestre em preparação na transição — D-51):
  // as turmas dele só aparecem quando a tela pede aquele semestre pelo id
  // (tela de Transição). Sem semestre informado, ficam de fora.
  var ocultos = [];
  if (!(dados && dados.semestre_id)) {
    var rOc = await sb.rpc('semestres_ocultos_ids');
    if (!rOc.error && Array.isArray(rOc.data)) ocultos = rOc.data;
  }
  // ~270 turmas por semestre: sem filtro de semestre, passa de 1000 em poucos semestres.
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('turmas')
      .select('*, semestres(rotulo), cursos(nome, sigla, external_id)', opcoes)
      .order('external_id').order('id');
    if (dados && dados.semestre_id) query = query.eq('semestre_id', dados.semestre_id);
    if (ocultos.length) query = query.not('semestre_id', 'in', '(' + ocultos.join(',') + ')');
    if (dados && dados.professor_id) query = query.eq('professor_id', dados.professor_id);
    if (dados && dados.situacao)     query = query.eq('situacao', dados.situacao);
    return query;
  });
  if (res.error) return _err(res.error.message);
  var linhas = res.data || [];
  // O join direto com `usuarios` não é mais possível para professor/secretaria
  // (tabela travada a admin/coordenação) — nome do professor vem da view pública.
  var mapaNomes = await _nomesPublicos(sb, linhas.map(function(t) { return t.professor_id; }));
  // Vagas restantes = vagas_totais - matrículas ATIVAS na turma. Calculado
  // aqui (uma única query leve, sem embed) em vez de via view `turmas_vagas`
  // (que existe no banco mas cujas colunas não estão documentadas em lugar
  // nenhum do projeto) — usado para exibir e filtrar candidatas de
  // transferência/matrícula por vaga disponível (f5-turmas.html / f5-matriculas.html).
  var mapaVagas = await _matriculasAtivasPorTurma(sb, linhas.map(function(t) { return t.id; }));
  linhas.forEach(function(t) {
    var info = t.professor_id ? mapaNomes[t.professor_id] : null;
    t.professor = info ? { id: info.id, nome: info.nome, external_id: info.external_id } : (t.professor_id ? { id: t.professor_id, nome: '', external_id: null } : null);
    var ocupadas = mapaVagas[t.id] || 0;
    t.vagas_ocupadas = ocupadas;
    t.vagas_restantes = (typeof t.vagas_totais === 'number') ? Math.max(0, t.vagas_totais - ocupadas) : null;
  });
  return _ok(linhas);
}

// -----------------------------------------------------------------------------
// _matriculasAtivasPorTurma() — conta quantas matrículas ATIVA cada turma tem,
// para calcular vagas restantes. Usado por _turmasListar (exibição/filtro) e
// pelos checks de vaga em _matriculasCriar / _matriculasTransferir.
// -----------------------------------------------------------------------------
async function _matriculasAtivasPorTurma(sb, turmaIds) {
  var unicos = (turmaIds || []).filter(function(v) { return !!v; })
    .filter(function(v, i, arr) { return arr.indexOf(v) === i; });
  if (!unicos.length) return {};
  // Antes: uma consulta só, que voltava cortada em 1000 linhas (o semestre tem
  // ~3.700 matrículas) — as vagas ocupadas das turmas apareciam erradas.
  // Agora: turmas em pedaços de 100 (o endereço da requisição tem tamanho
  // máximo) e cada pedaço lido por completo.
  var mapa = {};
  var grupos = _pedacos(unicos, 100);
  for (var g = 0; g < grupos.length; g++) {
    var res = await _buscarTodas(function(opcoes) {
      return sb.from('matriculas').select('id, turma_id', opcoes)
        .eq('situacao', 'ATIVA').in('turma_id', grupos[g]).order('id');
    });
    if (res.error) {
      console.error('_matriculasAtivasPorTurma erro:', res.error);
      return {};
    }
    (res.data || []).forEach(function(m) { mapa[m.turma_id] = (mapa[m.turma_id] || 0) + 1; });
  }
  return mapa;
}

async function _turmasCriar(sb, dados) {
  if (!dados.semestre_id || !dados.curso_id || !dados.professor_id || !dados.estagio) {
    return _err('Semestre, curso, professor e estágio são obrigatórios.', 400);
  }
  var res = await sb.from('turmas').insert(dados).select().single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Turma criada.');
}

async function _turmasAtualizar(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var res = await sb.from('turmas').update(dados).eq('id', dados.id);
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Turma atualizada.');
}

// =============================================================================
// MATRÍCULAS
// =============================================================================

async function _matriculasListar(sb, dados) {
  // Semestre OCULTO (próximo semestre em preparação): as matrículas criadas
  // pela rematrícula (etapa 21) só aparecem quando a tela pede aquele
  // semestre pelo id. Sem semestre informado, ficam de fora (D-51).
  var ocultos = [];
  if (!(dados && dados.semestre_id)) {
    var rOc = await sb.rpc('semestres_ocultos_ids');
    if (!rOc.error && Array.isArray(rOc.data)) ocultos = rOc.data;
  }
  // Por semestre (relatório condensado, painel etc.) são ~3.700 linhas —
  // antes voltavam só as 1000 primeiras.
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('matriculas')
      .select('*, alunos(external_id, nome_completo, nome_social, pcd), turmas!matriculas_turma_id_fkey(id, external_id, estagio, curso_id)', opcoes)
      .order('data_matricula', { ascending: false, nullsFirst: false }).order('id');
    if (dados && dados.turma_id)    query = query.eq('turma_id', dados.turma_id);
    if (dados && dados.aluno_id)    query = query.eq('aluno_id', dados.aluno_id);
    if (dados && dados.semestre_id) query = query.eq('semestre_id', dados.semestre_id);
    if (dados && dados.situacao)    query = query.eq('situacao', dados.situacao);
    if (ocultos.length) query = query.not('semestre_id', 'in', '(' + ocultos.join(',') + ')');
    return query;
  });
  if (res.error) return _err(res.error.message);
  var linhas = res.data || [];
  // Nome de quem cancelou, transferiu ou trancou (aparece ao passar o mouse
  // na situação — CANCELADA; TRANSFERIDA e TRANCADA desde a etapa 33).
  var idsPessoas = [];
  linhas.forEach(function(m) { idsPessoas.push(m.cancelado_por_id, m.transferido_por_id, m.trancado_por_id); });
  var mapaNomes = await _nomesPublicos(sb, idsPessoas);
  function _quem(id) { return id ? { nome: (mapaNomes[id] || {}).nome || '' } : null; }
  linhas.forEach(function(m) {
    m.cancelado_por   = _quem(m.cancelado_por_id);
    m.transferido_por = _quem(m.transferido_por_id);
    m.trancado_por    = _quem(m.trancado_por_id);
  });
  // Código da turma de onde o aluno veio, para as telas sinalizarem a
  // transferência (etapa 30). Só consulta quando há transferidos na lista.
  var idsOrigem = linhas.map(function(m) { return m.turma_origem_id; })
    .filter(function(v, i, arr) { return !!v && arr.indexOf(v) === i; });
  if (idsOrigem.length) {
    var mapaTurmas = {};
    var gruposT = _pedacos(idsOrigem, 100);
    for (var gt = 0; gt < gruposT.length; gt++) {
      var rt = await sb.from('turmas').select('id, external_id, curso_id').in('id', gruposT[gt]);
      (rt.data || []).forEach(function(t) { mapaTurmas[t.id] = t; });
    }
    linhas.forEach(function(m) {
      if (!m.turma_origem_id) return;
      var to = mapaTurmas[m.turma_origem_id] || {};
      m.turma_origem = { external_id: to.external_id || '', curso_id: to.curso_id || null };
    });
  }
  return _ok(linhas);
}

// Papéis que podem matricular/transferir além da capacidade de vagas de uma
// turma (equivalente ao "forçar vaga" que existia em M5_Semestre.gs, nunca
// portado ao migrar para o Supabase). Secretaria e professor NUNCA podem —
// só admin/coordenação, decisão pedagógica.
var PAPEIS_PODEM_FORCAR_VAGA = ['admin', 'coordenacao'];

async function _matriculasCriar(sb, dados) {
  if (!dados.aluno_id || !dados.turma_id || !dados.semestre_id) {
    return _err('Aluno, turma e semestre são obrigatórios.', 400);
  }
  // Verificar semestre aberto
  var sem = await sb.from('semestres').select('edicao_ativa').eq('id', dados.semestre_id).single();
  if (sem.error || !sem.data.edicao_ativa) return _err('Semestre fechado para edição.', 403);

  // Checagem de vaga — espelha o comportamento antigo de m5_criarMatricula
  // (M5_Semestre.gs): sem vaga, secretaria/professor são bloqueados; admin/
  // coordenação recebem confirmacaoNecessaria e só prosseguem reenviando com
  // forcar_vaga:true.
  var checagem = await _checarVagaTurma(sb, dados.turma_id, dados.forcar_vaga);
  if (checagem) return checagem;

  var res = await sb.from('matriculas').insert({
    aluno_id:    dados.aluno_id,
    turma_id:    dados.turma_id,
    semestre_id: dados.semestre_id,
    situacao:    'ATIVA',
  }).select().single();
  if (res.error) {
    if (res.error.code === '23505') return _err('Aluno já matriculado nesta turma.', 409);
    return _err(res.error.message);
  }
  return _ok(res.data, 'Matrícula realizada.');
}

// -----------------------------------------------------------------------------
// _checarVagaTurma() — verifica se a turma de destino tem vaga disponível.
// Retorna null quando pode prosseguir (tem vaga, ou não tem mas foi forçado
// por quem pode). Retorna um objeto de resposta { sucesso:false, ... } quando
// a operação deve parar ali: bloqueio definitivo (papel sem permissão de
// forçar) ou pedido de confirmação (admin/coordenação, ainda sem forcar_vaga).
// -----------------------------------------------------------------------------
async function _checarVagaTurma(sb, turmaId, forcarVaga) {
  var turma = await sb.from('turmas').select('vagas_totais').eq('id', turmaId).single();
  if (turma.error || !turma.data || typeof turma.data.vagas_totais !== 'number') {
    return null; // turma sem vagas_totais definido — não dá para checar, segue.
  }
  var mapaVagas = await _matriculasAtivasPorTurma(sb, [turmaId]);
  var matriculasAtivas = mapaVagas[turmaId] || 0;
  var temVaga = matriculasAtivas < turma.data.vagas_totais;
  if (temVaga) return null;

  var usuario = Auth.getUsuario();
  var papel = usuario ? usuario.papel : '';
  var podeForcar = PAPEIS_PODEM_FORCAR_VAGA.indexOf(papel) !== -1;

  if (!podeForcar) {
    return _err('Turma sem vagas disponíveis (' + matriculasAtivas + '/' + turma.data.vagas_totais + ').', 409);
  }
  if (!forcarVaga) {
    return {
      sucesso: false,
      dados: {
        confirmacaoNecessaria: true,
        vagasTotais:      turma.data.vagas_totais,
        matriculasAtivas: matriculasAtivas,
      },
      mensagem: 'Turma sem vagas disponíveis (' + matriculasAtivas + '/' + turma.data.vagas_totais + '). Confirme para prosseguir mesmo assim.',
      codigo: 409,
    };
  }
  return null; // forcarVaga === true e o papel pode — segue com a operação.
}

async function _matriculasAtualizarSituacao(sb, dados) {
  if (!dados.id || !dados.situacao) return _err('ID e situação são obrigatórios.', 400);
  var campos = { situacao: dados.situacao };
  if (dados.motivo_cancelamento) campos.motivo_cancelamento = dados.motivo_cancelamento;
  if (dados.situacao === 'CANCELADA') campos.data_cancelamento = new Date().toISOString();
  // Trancamento (etapa 33): o motivo vem da tela; quem trancou e quando são
  // gravados pelo banco. Sempre enviado (vazio = null) para não sobrar o
  // motivo de um trancamento anterior da mesma matrícula.
  if (dados.situacao === 'TRANCADA') campos.motivo_trancamento = String(dados.motivo_trancamento || '').trim() || null;

  // Buscar a matrícula ANTES de atualizar — a cascata de inativação do aluno
  // (abaixo) só se aplica quando ela estava ATIVA antes deste cancelamento
  // (cancelar uma matrícula já TRANCADA/CONCLUIDA não deve disparar nada).
  var atual = await sb.from('matriculas').select('id, external_id, aluno_id, semestre_id, situacao').eq('id', dados.id).single();
  if (atual.error || !atual.data) return _err('Matrícula não encontrada.', 404);

  // REATIVAÇÃO de matrícula CANCELADA (etapa 46): motivo obrigatório e tudo
  // numa só função do banco (`matricula_reativar`), para o motivo chegar à
  // auditoria da matrícula e, se o cadastro do aluno estiver inativo, ele ser
  // reativado com o mesmo motivo — o inverso da cascata de cancelamento abaixo.
  if (dados.situacao === 'ATIVA' && atual.data.situacao === 'CANCELADA') {
    var motivoReativacao = String(dados.motivo_reativacao || '').trim();
    if (!motivoReativacao) return _err('Informe o motivo da reativação.', 400);
    var reat = await sb.rpc('matricula_reativar', { p_matricula_id: dados.id, p_motivo: motivoReativacao });
    if (reat.error) return _err(reat.error.message);
    var r = reat.data || {};
    var avisoReat = '';
    if (r.cadastro_reativado) {
      avisoReat = ' O cadastro do aluno, que estava inativo, foi reativado com o mesmo motivo.';
    } else if (r.cadastro_estava_inativo) {
      avisoReat = ' Atenção: não foi possível reativar automaticamente o cadastro do aluno — reative-o na tela de Alunos.';
    }
    return _ok(null, 'Matrícula reativada.' + avisoReat);
  }

  var res = await sb.from('matriculas').update(campos).eq('id', dados.id);
  if (res.error) return _err(res.error.message);

  // CASCATA: cancelamento da ÚNICA matrícula ATIVA do aluno no semestre —
  // porta a regra de m5_atualizarSituacaoMatricula (M5_Semestre.gs, sistema
  // antigo): ao cancelar uma matrícula, se essa era a última matrícula ATIVA
  // do aluno NAQUELE SEMESTRE, o cadastro do aluno também é inativado,
  // reaproveitando o motivo do cancelamento. Se o aluno ainda tiver outra
  // matrícula ATIVA no mesmo semestre, nada além do cancelamento desta
  // matrícula acontece. Escopo deliberadamente por semestre (não olha outros
  // semestres) — diferente do botão manual "Inativar" (`alunos.inativar`),
  // que é sempre uma ação explícita e não olha matrículas.
  var aviso = '';
  if (dados.situacao === 'CANCELADA' && atual.data.situacao === 'ATIVA') {
    var motivoCascata = 'última matrícula ativa do semestre (' + (atual.data.external_id || atual.data.id) + ') foi cancelada' +
      (dados.motivo_cancelamento ? ': ' + dados.motivo_cancelamento : '');
    aviso = await _inativarAlunoSeSemMatriculaAtiva(sb, atual.data.aluno_id, atual.data.semestre_id, dados.id, motivoCascata);
  }
  return _ok(null, 'Situação da matrícula atualizada.' + aviso);
}

// -----------------------------------------------------------------------------
// _inativarAlunoSeSemMatriculaAtiva() — ver comentário acima em
// _matriculasAtualizarSituacao. Conta as matrículas ATIVA do aluno no mesmo
// semestre (excluindo a que acabou de ser cancelada); se não sobrar nenhuma,
// inativa `alunos.situacao_ativo`. Nunca lança — no pior caso (ex.: papel sem
// permissão de UPDATE em `alunos`), devolve um aviso e a matrícula já
// cancelada continua válida.
// -----------------------------------------------------------------------------
async function _inativarAlunoSeSemMatriculaAtiva(sb, alunoId, semestreId, matriculaExcluidaId, motivo) {
  var outras = await sb.from('matriculas').select('id', { count: 'exact', head: true })
    .eq('aluno_id', alunoId).eq('semestre_id', semestreId).eq('situacao', 'ATIVA')
    .neq('id', matriculaExcluidaId);
  if (outras.error) {
    console.error('_inativarAlunoSeSemMatriculaAtiva erro ao contar outras matrículas:', outras.error);
    return '';
  }
  if ((outras.count || 0) > 0) return ''; // aluno ainda tem outra matrícula ATIVA neste semestre — não inativa.

  // automatico=true: a auditoria registra como 'alunos.inativarAutomatico',
  // com o motivo do cancelamento (como fazia o sistema antigo).
  var upd = await _alunosAlterarSituacao(sb, alunoId, false, motivo, true);
  if (!upd.ok) {
    console.error('_inativarAlunoSeSemMatriculaAtiva erro ao inativar aluno:', upd.mensagem);
    return ' Atenção: não foi possível inativar automaticamente o cadastro do aluno — ' + upd.mensagem;
  }
  return ' O cadastro do aluno foi inativado automaticamente (esta era sua última matrícula ativa no semestre).';
}

async function _matriculasTransferir(sb, dados) {
  if (!dados.matricula_origem_id || !dados.turma_destino_id) {
    return _err('Matrícula de origem e turma de destino são obrigatórias.', 400);
  }
  // Buscar matrícula original
  var orig = await sb.from('matriculas').select('*').eq('id', dados.matricula_origem_id).single();
  if (orig.error || !orig.data) return _err('Matrícula de origem não encontrada.', 404);

  // Mesma checagem de vaga da criação de matrícula, agora sobre a turma de
  // destino da transferência.
  var checagem = await _checarVagaTurma(sb, dados.turma_destino_id, dados.forcar_vaga);
  if (checagem) return checagem;

  // Etapa 30: a transferência inteira acontece no banco, de uma vez —
  // matrícula nova + origem TRANSFERIDA + cópia das notas e da frequência
  // (mesmo idioma). Se algo falhar, nada é gravado.
  var res = await sb.rpc('matricula_transferir', {
    p_matricula_origem_id: dados.matricula_origem_id,
    p_turma_destino_id:    dados.turma_destino_id,
  });
  if (res.error) {
    if (/já matriculado/i.test(res.error.message || '')) return _err('Aluno já matriculado na turma de destino.', 409);
    return _err(res.error.message);
  }
  var r = res.data || {};
  return _ok(r.matricula || null, 'Transferência realizada.' + _resumoHistoricoTransferencia(r.historico));
}

// Texto que a tela mostra depois da transferência: o que veio da turma anterior.
function _resumoHistoricoTransferencia(h) {
  if (!h) return '';
  if (!h.copiado) {
    if (h.motivo === 'idiomas_diferentes') return ' Idiomas diferentes: as notas e a frequência da turma anterior não foram trazidas.';
    if (h.motivo === 'turma_concluida')    return ' A turma de destino está concluída: notas e frequência não foram trazidas.';
    return '';
  }
  var partes = [];
  if (h.notas)       partes.push(h.notas + (h.notas === 1 ? ' nota' : ' notas'));
  if (h.frequencias) partes.push(h.frequencias + (h.frequencias === 1 ? ' registro de frequência' : ' registros de frequência'));
  var txt = partes.length
    ? ' Trazidos da turma ' + (h.turma_origem || 'anterior') + ': ' + partes.join(' e ') + '.'
    : ' A turma anterior não tinha notas nem frequência para trazer.';
  if (!h.mesmo_curso) {
    txt += ' Curso diferente (mesmo idioma): só as notas dos componentes em comum foram trazidas';
    txt += (h.componentes_fora && h.componentes_fora.length)
      ? ' — ficaram de fora: ' + h.componentes_fora.join(', ') + '.' : '.';
  }
  return txt;
}

// =============================================================================
// FREQUÊNCIAS
// =============================================================================

async function _frequenciasListar(sb, dados) {
  // Sem embed de `alunos` aqui de propósito: `frequencias` não tem uma FK
  // direta para `alunos` (só `matricula_id`), então `select('*, alunos(...)')`
  // fazia a consulta INTEIRA falhar sem erro visível na tela — parecia que a
  // gravação anterior tinha "sumido" ao reabrir a mesma aula, quando na
  // verdade a LEITURA é que nunca voltava com dado nenhum. Os nomes já vêm
  // por outro caminho (matriculas.listar) em todas as telas que usam isto.
  //
  // Leitura completa em partes (ver _buscarTodas): `frequencias.listar({})`
  // sem filtro (relatórios condensado e controle de registros) passa de
  // 17 mil linhas. Ordenação por (matricula_id, data_aula), que é única —
  // a versão anterior paginava SEM ordenação, o que podia repetir ou pular
  // linhas entre as partes.
  var res = await _buscarTodas(function(opcoes) {
    var q = sb.from('frequencias').select('*', opcoes).order('matricula_id').order('data_aula');
    if (dados && dados.turma_id)    q = q.eq('turma_id', dados.turma_id);
    if (dados && dados.matricula_id) q = q.eq('matricula_id', dados.matricula_id);
    if (dados && dados.data_aula)   q = q.eq('data_aula', dados.data_aula);
    return q;
  });
  if (res.error) return _err(res.error.message);
  var linhas = res.data || [];

  // Etapa 30: lista da turma inteira (sem data) → junta a frequência que os
  // alunos TRANSFERIDOS PARA esta turma trouxeram da turma anterior. Essas
  // linhas têm turma_id da turma da aula (a anterior) e transferencia_origem_id
  // preenchido — entram no percentual do aluno, mas não são datas desta turma
  // (os relatórios separam por turma_id).
  if (dados && dados.turma_id && !dados.data_aula && !dados.matricula_id) {
    var rm = await _buscarTodas(function(opcoes) {
      return sb.from('matriculas').select('id', opcoes)
        .eq('turma_id', dados.turma_id).not('matricula_origem_id', 'is', null).order('id');
    });
    var idsTransf = (rm.data || []).map(function(m) { return m.id; });
    var grupos = _pedacos(idsTransf, 100);
    for (var g = 0; g < grupos.length; g++) {
      var rt = await _buscarTodas(function(opcoes) {
        return sb.from('frequencias').select('*', opcoes)
          .in('matricula_id', grupos[g]).not('transferencia_origem_id', 'is', null)
          .neq('turma_id', dados.turma_id).order('matricula_id').order('data_aula');
      });
      if (rt.error) return _err(rt.error.message);
      linhas = linhas.concat(rt.data || []);
    }
  }
  return _ok(linhas);
}

async function _frequenciasSalvar(sb, dados) {
  // dados.registros = [{ matricula_id, turma_id, semestre_id, data_aula, frequencia, anotacao }]
  if (!dados.registros || !dados.registros.length) return _err('Nenhum registro enviado.', 400);
  var usuario = Auth.getUsuario();
  var registros = dados.registros.map(function(r) {
    return Object.assign({}, r, { registrado_por: usuario ? usuario.id : null });
  });
  var res = await sb.from('frequencias').upsert(registros, { onConflict: 'matricula_id,data_aula' });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Frequências salvas.');
}

// =============================================================================
// CONTEÚDO
// =============================================================================

async function _conteudoListar(sb, dados) {
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('conteudo').select('*', opcoes).order('data_aula', { ascending: false }).order('turma_id');
    if (dados && dados.turma_id) query = query.eq('turma_id', dados.turma_id);
    return query;
  });
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _conteudoSalvar(sb, dados) {
  if (!dados.turma_id || !dados.data_aula || !dados.conteudo_ministrado) {
    return _err('Turma, data e conteúdo são obrigatórios.', 400);
  }
  var usuario = Auth.getUsuario();
  var res = await sb.from('conteudo').upsert({
    turma_id:            dados.turma_id,
    semestre_id:         dados.semestre_id,
    data_aula:           dados.data_aula,
    conteudo_ministrado: dados.conteudo_ministrado,
    registrado_por:      usuario ? usuario.id : null,
  }, { onConflict: 'turma_id,data_aula' });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Conteúdo salvo.');
}

// =============================================================================
// NOTAS
// =============================================================================

async function _notasListar(sb, dados) {
  // Por semestre (relatório condensado): ~3.700 matrículas × várias notas.
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('notas').select('*, avaliacoes(componente_nota, tipo)', opcoes)
      .order('matricula_id').order('componente_nota').order('subcomponente_nota');
    if (dados && dados.matricula_id) query = query.eq('matricula_id', dados.matricula_id);
    if (dados && dados.semestre_id)  query = query.eq('semestre_id', dados.semestre_id);
    return query;
  });
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _notasSalvar(sb, dados) {
  // dados.notas = [{ matricula_id, semestre_id, avaliacao_id, componente_nota, subcomponente_nota, valor_nota }]
  if (!dados.notas || !dados.notas.length) return _err('Nenhuma nota enviada.', 400);
  var usuario = Auth.getUsuario();
  var notas = dados.notas.map(function(n) {
    return Object.assign({}, n, { registrado_por: usuario ? usuario.id : null });
  });
  var res = await sb.from('notas').upsert(notas, { onConflict: 'matricula_id,componente_nota,subcomponente_nota' });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Notas salvas.');
}

// =============================================================================
// OCORRÊNCIAS
// =============================================================================

async function _ocorrenciasListar(sb, dados) {
  // minhaCaixa (etapa 34): só as que estão no painel "Para mim" de quem está
  // logado — filtro pelo campo calculado oco_na_minha_caixa.
  // minhasAdiadas (etapa 41): só as que quem está logado adiou e ainda não
  // voltaram — filtro pelo campo calculado oco_adiada_por_mim.
  var filtrarCaixa = !!(dados && dados.minhaCaixa);
  var filtrarAdiadas = !!(dados && dados.minhasAdiadas);
  function montar(comFiltroCaixa) {
    return function(opcoes) {
      var query = sb.from('ocorrencias')
        // oco_permissoes: campo calculado no banco (etapa 29) — o que quem está
        // logado pode fazer com cada ocorrência (a tela mostra só esses botões).
        // oco_caixa (etapa 34): situação da ocorrência para quem está logado
        // (no painel? nova? motivo — recebida/resposta/resolvida/reaberta).
        // oco_adiamentos (etapa 41): adiamentos ativos (admin/coordenação veem
        // os de todos; os outros papéis, só o próprio).
        .select('*, oco_permissoes, oco_caixa, oco_adiamentos, alunos(nome_completo, nome_social), ocorrencia_destinatarios(usuario_id), ocorrencia_respostas(id, texto, criado_em, autor_id)', opcoes)
        .order('criado_em', { ascending: false }).order('id');
      if (dados && dados.aluno_id)     query = query.eq('aluno_id', dados.aluno_id);
      if (dados && dados.status)       query = query.eq('status', dados.status);
      if (dados && dados.tipo)         query = query.eq('tipo', dados.tipo);
      if (dados && dados.semestre_id)  query = query.eq('semestre_ref_id', dados.semestre_id);
      if (comFiltroCaixa)              query = query.eq('oco_na_minha_caixa', true);
      if (filtrarAdiadas)              query = query.eq('oco_adiada_por_mim', true);
      return query;
    };
  }
  var res = await _buscarTodas(montar(filtrarCaixa));
  if (res.error && filtrarCaixa) {
    // Se o filtro pelo campo calculado falhar, busca tudo e filtra aqui.
    console.warn('Filtro oco_na_minha_caixa falhou, filtrando no navegador:', res.error.message);
    res = await _buscarTodas(montar(false));
    if (!res.error) res.data = (res.data || []).filter(function(o) { return o.oco_caixa && o.oco_caixa.na_caixa; });
  }
  if (res.error) return _err(res.error.message);
  var linhas = res.data || [];
  // Nomes resolvidos à parte via usuarios_publico (join direto com `usuarios`
  // não funciona mais para quem não é admin/coordenação).
  var ids = [];
  linhas.forEach(function(o) {
    if (o.criado_por_id) ids.push(o.criado_por_id);
    (o.ocorrencia_respostas || []).forEach(function(r) { if (r.autor_id) ids.push(r.autor_id); });
  });
  var mapaNomes = await _nomesPublicos(sb, ids);
  linhas.forEach(function(o) {
    o.usuarios = o.criado_por_id ? { nome: (mapaNomes[o.criado_por_id] || {}).nome || '' } : null;
    (o.ocorrencia_respostas || []).forEach(function(r) {
      r.autor = r.autor_id ? { nome: (mapaNomes[r.autor_id] || {}).nome || '' } : null;
    });
  });
  return _ok(linhas);
}

async function _ocorrenciasCriar(sb, dados) {
  if (!dados.aluno_id || !dados.tipo || !dados.titulo || !dados.descricao) {
    return _err('Aluno, tipo, título e descrição são obrigatórios.', 400);
  }
  // Etapa 29/34: tudo pela função do banco, que grava a ocorrência e os
  // destinatários juntos (se algo falhar, nada é gravado e o erro volta para
  // a tela). Destinatários (opcionais): 'coordenacao-role',
  // 'coordenacao_idioma-role', 'secretaria-role', 'admin-role' ou id de
  // usuário — o banco confere quem pode ser avisado (na restrita, só
  // coordenação e admin). Semestre vazio = semestre atual (o banco preenche).
  var res = await sb.rpc('ocorrencia_criar', { p: {
    aluno_id:              dados.aluno_id,
    tipo:                  dados.tipo,
    titulo:                dados.titulo,
    descricao:             dados.descricao,
    turma_id:              dados.turma_id || null,
    semestre_ref_id:       dados.semestre_ref_id || null,
    restrita:              !!dados.restrita,
    escopo:                dados.escopo || 'coordenacao',
    notificar_coordenacao: dados.notificar_coordenacao !== false,
    destinatarios:         dados.destinatarios || [],
    origem_ocorrencia_id:  dados.origem_ocorrencia_id || null,
    // Etapa 34: o autor mantém a ocorrência no próprio "Para mim" até marcar "ciente"
    acompanhar:            !!dados.acompanhar,
  } });
  if (res.error) return _err(res.error.message);
  return _ok(res.data, dados.restrita ? 'Ocorrência restrita registrada.' : 'Ocorrência registrada.');
}

async function _ocorrenciasResponder(sb, dados) {
  // Aceita os dois nomes de campo: o painel (dashboard.html) manda
  // `ocorrenciaId`, a ficha do aluno (f4-alunos.html) manda `ocorrencia_id`.
  dados.ocorrencia_id = dados.ocorrencia_id || dados.ocorrenciaId;
  if (!dados.ocorrencia_id || !dados.texto) return _err('ID e texto são obrigatórios.', 400);
  var usuario = Auth.getUsuario();
  var res = await sb.from('ocorrencia_respostas').insert({
    ocorrencia_id: dados.ocorrencia_id,
    aluno_id:      dados.aluno_id || null,
    autor_id:      usuario ? usuario.id : null,
    texto:         dados.texto,
  }).select().single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data, 'Resposta registrada.');
}

async function _ocorrenciasResolverStatus(sb, dados) {
  if (!dados.id || !dados.status) return _err('ID e status são obrigatórios.', 400);
  // Reabrir: pela função do banco, que grava a justificativa como resposta e
  // reabre junto (obrigatória para todos menos admin/coordenação).
  if (dados.status === 'PENDENTE') {
    var rr = await sb.rpc('ocorrencia_reabrir', {
      p_ocorrencia_id: dados.id,
      p_justificativa: dados.justificativa || dados.texto || null,
    });
    if (rr.error) return _err(rr.error.message);
    return _ok(null, 'Ocorrência reaberta.');
  }
  // .select() para saber se mudou: quando o RLS barra um UPDATE, o Supabase
  // não devolve erro — só zero linhas.
  var res = await sb.from('ocorrencias').update({ status: dados.status }).eq('id', dados.id).select('id');
  if (res.error) return _err(res.error.message);
  if (!res.data || !res.data.length) return _err('Você não tem permissão para alterar o status desta ocorrência.', 403);
  return _ok(null, 'Status atualizado.');
}

// Correção de tipo/título/descrição/turma — só admin e coordenação, com
// motivo obrigatório (vai para a auditoria). Etapa 29.
async function _ocorrenciasCorrigir(sb, dados) {
  if (!dados.id) return _err('ID é obrigatório.', 400);
  var campos = {};
  ['tipo', 'titulo', 'descricao', 'turma_id'].forEach(function(k) {
    if (dados[k] !== undefined) campos[k] = dados[k] === null ? '' : dados[k];
  });
  var res = await sb.rpc('ocorrencia_corrigir', {
    p_ocorrencia_id: dados.id, p: campos, p_motivo: dados.motivo || '',
  });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Ocorrência corrigida.');
}

// =============================================================================
// CONFIG
// =============================================================================

async function _configGet(sb) {
  var res = await sb.from('config_escola').select('*').single();
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _configSalvar(sb, dados) {
  var res = await sb.from('config_escola').update(dados).neq('id', '00000000-0000-0000-0000-000000000000');
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Configurações salvas.');
}

// =============================================================================
// PÚBLICO-ALVO (tipos)
// =============================================================================
// Tabela `publico_alvo_tipos` (claude/etapa8-publico-alvo.sql): id, nome,
// prioritario, ativo, ordem, criado_em, atualizado_em.
//   • Leitura: qualquer autenticado (o select do cadastro de alunos precisa).
//   • Escrita: só admin (RLS). Não existe exclusão — tipo que sai de uso é
//     inativado (ativo = false), para não deixar aluno apontando para nada.
//   • alunos_sensiveis.publico_alvo guarda o TEXTO de `nome`, não o id. Ao
//     renomear um tipo, um trigger no banco atualiza o texto em todos os
//     alunos que o usam — não é preciso fazer nada aqui para isso.
// -----------------------------------------------------------------------------

async function _publicoAlvoListar(sb, dados) {
  var query = sb.from('publico_alvo_tipos')
    .select('id, nome, prioritario, ativo, ordem')
    .order('ordem')
    .order('nome');
  if (dados && dados.somenteAtivos) query = query.eq('ativo', true);
  var res = await query;
  if (res.error) return _err(res.error.message);
  return _ok(res.data || []);
}

async function _publicoAlvoSalvar(sb, dados) {
  dados = dados || {};
  var campos = {};
  if ('nome' in dados) {
    var nome = String(dados.nome || '').trim();
    if (!nome) return _err('Informe o nome do tipo.', 400);
    campos.nome = nome;
  }
  if ('prioritario' in dados) campos.prioritario = !!dados.prioritario;
  if ('ativo' in dados)       campos.ativo = !!dados.ativo;
  if ('ordem' in dados) {
    var ordem = parseInt(dados.ordem, 10);
    if (isNaN(ordem)) return _err('Ordem inválida.', 400);
    campos.ordem = ordem;
  }

  var res;
  if (dados.id) {
    // .select() para saber se alguma linha foi realmente alterada: quando o
    // RLS barra um UPDATE, o Supabase não devolve erro — só zero linhas.
    res = await sb.from('publico_alvo_tipos').update(campos).eq('id', dados.id).select();
  } else {
    if (!campos.nome) return _err('Informe o nome do tipo.', 400);
    res = await sb.from('publico_alvo_tipos').insert(campos).select();
  }
  if (res.error) {
    if (res.error.code === '23505') return _err('Já existe um tipo com esse nome.', 409);
    if (res.error.code === '42501') return _err('Somente o administrador pode alterar os tipos de público-alvo.', 403);
    return _err(res.error.message);
  }
  if (!res.data || !res.data.length) {
    return _err('Nenhuma alteração gravada. Somente o administrador pode alterar os tipos de público-alvo.', 403);
  }
  return _ok(res.data[0], dados.id ? 'Tipo atualizado.' : 'Tipo criado.');
}

// =============================================================================
// AUDITORIA
// =============================================================================
// A tabela `auditoria` é preenchida automaticamente por gatilhos no banco
// (claude/etapa9-auditoria.sql) e pela Edge Function alunos-sensiveis — nada
// aqui grava nela. Só leitura, e só admin enxerga linhas (RLS
// auditoria_select); para os demais papéis a consulta simplesmente volta vazia.
//
// Filtros (todos opcionais): de / ate ('AAAA-MM-DD', fuso de Fortaleza),
// usuario_id, modulo, acao, tipo_operacao, busca (registro ou descrição).
// Paginação igual a _alunosListar: pagina / tamanhoPagina → { dados,
// totalRegistros, totalPaginas }.
// -----------------------------------------------------------------------------
async function _auditoriaListar(sb, dados) {
  dados = dados || {};
  var pagina = parseInt(dados.pagina, 10) || 1;
  var tamanhoPagina = Math.min(parseInt(dados.tamanhoPagina, 10) || 50, 500);
  var de = (pagina - 1) * tamanhoPagina;
  var ate = de + tamanhoPagina - 1;

  var query = sb.from('auditoria')
    .select('id, criado_em, usuario_id, usuario_nome, papel, acao, modulo, tipo_operacao, entidade_id, descricao, dados_antigos, dados_novos, semestre_id', { count: 'exact' })
    .order('criado_em', { ascending: false }).order('id', { ascending: false }); // 'id' desempata (paginação estável)
  if (dados.de)            query = query.gte('criado_em', dados.de + 'T00:00:00-03:00');
  if (dados.ate)           query = query.lte('criado_em', dados.ate + 'T23:59:59.999-03:00');
  if (dados.usuario_id)    query = query.eq('usuario_id', dados.usuario_id);
  if (dados.modulo)        query = query.eq('modulo', dados.modulo);
  if (dados.acao)          query = query.eq('acao', dados.acao);
  if (dados.tipo_operacao) query = query.eq('tipo_operacao', dados.tipo_operacao);
  if (dados.busca) {
    // Vírgulas e parênteses quebrariam a sintaxe do filtro .or() do PostgREST.
    var b = String(dados.busca).replace(/[,()%*]/g, ' ').trim();
    if (b) query = query.or('entidade_id.ilike.%' + b + '%,descricao.ilike.%' + b + '%,usuario_nome.ilike.%' + b + '%');
  }
  query = query.range(de, ate);

  var res = await query;
  if (res.error) return _err(res.error.message);
  var totalRegistros = typeof res.count === 'number' ? res.count : (res.data || []).length;
  var totalPaginas = Math.max(1, Math.ceil(totalRegistros / tamanhoPagina));
  return _ok({ dados: res.data || [], totalRegistros: totalRegistros, totalPaginas: totalPaginas });
}

// =============================================================================
// COMENTÁRIOS
// =============================================================================

async function _comentariosListar(sb, dados) {
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('comentarios').select('*', opcoes).order('etapa').order('matricula_id');
    if (dados && dados.matricula_id) query = query.eq('matricula_id', dados.matricula_id);
    if (dados && dados.turma_id)     query = query.eq('turma_id', dados.turma_id);
    return query;
  });
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

async function _comentariosSalvar(sb, dados) {
  if (!dados.matricula_id || !dados.etapa || !dados.comentario) {
    return _err('matricula_id, etapa e comentario são obrigatórios.', 400);
  }
  var usuario = Auth.getUsuario();
  var res = await sb.from('comentarios').upsert({
    matricula_id: dados.matricula_id,
    semestre_id:  dados.semestre_id,
    turma_id:     dados.turma_id,
    etapa:        dados.etapa,
    comentario:   dados.comentario,
    autor_id:     usuario ? usuario.id : null,
  }, { onConflict: 'matricula_id,etapa' });
  if (res.error) return _err(res.error.message);
  return _ok(null, 'Comentário salvo.');
}

// =============================================================================
// RELATÓRIOS
// =============================================================================

async function _relatoriosFrequencia(sb, dados) {
  var res = await _buscarTodas(function(opcoes) {
    var query = sb.from('frequencia_resumo').select('*', opcoes).order('matricula_id');
    if (dados && dados.turma_id)    query = query.eq('turma_id', dados.turma_id);
    if (dados && dados.semestre_id) query = query.eq('semestre_id', dados.semestre_id);
    return query;
  });
  if (res.error) return _err(res.error.message);
  return _ok(res.data);
}

// Funções auxiliares de ocorrências adicionais
async function _ocorrenciasListarRespostas(sb, dados) {
  // Mesmo caso: `ocorrenciaId` (painel) ou `ocorrencia_id` (ficha do aluno).
  var ocorrenciaId = dados.ocorrenciaId || dados.ocorrencia_id;
  if (!ocorrenciaId) return _err('ocorrenciaId é obrigatório.', 400);
  var res = await sb.from('ocorrencia_respostas')
    .select('*')
    .eq('ocorrencia_id', ocorrenciaId)
    .order('criado_em');
  if (res.error) return _err(res.error.message);
  var linhas = res.data || [];
  var mapaNomes = await _nomesPublicos(sb, linhas.map(function(r) { return r.autor_id; }));
  linhas.forEach(function(r) {
    r.autor = r.autor_id ? { nome: (mapaNomes[r.autor_id] || {}).nome || '' } : null;
    r.usuarios = r.autor; // nome que f4-alunos.html lê
  });
  return _ok(linhas);
}

async function _ocorrenciasExcluir(sb, dados) {
  var id = dados.ocorrenciaId || dados.id;
  if (!id) return _err('ID é obrigatório.', 400);
  var res = await sb.from('ocorrencias').delete().eq('id', id).select('id');
  if (res.error) return _err(res.error.message);
  if (!res.data || !res.data.length) return _err('Somente o admin pode excluir ocorrências.', 403);
  return _ok(null, 'Ocorrência excluída.');
}

async function _ocorrenciasProfessoresDasTurmas(sb, dados) {
  if (!dados.alunoId) return _err('alunoId é obrigatório.', 400);
  // Buscar turmas ativas do aluno no semestre atual
  var semAtual = await sb.from('semestres').select('id').eq('semestre_atual', true).single();
  if (semAtual.error || !semAtual.data) return _ok([]);
  var mats = await sb.from('matriculas')
    .select('turma_id, turmas!matriculas_turma_id_fkey(professor_id, estagio, curso_id, cursos(sigla))')
    .eq('aluno_id', dados.alunoId)
    .eq('semestre_id', semAtual.data.id)
    .eq('situacao', 'ATIVA');
  if (mats.error) return _err(mats.error.message);
  var linhas = mats.data || [];
  var mapaNomes = await _nomesPublicos(sb, linhas.map(function(m) { return m.turmas && m.turmas.professor_id; }));
  var profs = [];
  var vistos = {};
  linhas.forEach(function(m) {
    var t = m.turmas;
    if (!t || !t.professor_id) return;
    var uid = t.professor_id;
    if (vistos[uid]) return;
    vistos[uid] = true;
    profs.push({ UsuarioID: uid, Nome: (mapaNomes[uid] || {}).nome || '', Turma: m.turma_id, Estagio: t.estagio, CursoID: t.curso_id });
  });
  return _ok(profs);
}

async function _ocorrenciasTurmasAtivasDoAluno(sb, dados) {
  if (!dados.alunoId) return _err('alunoId é obrigatório.', 400);
  var semAtual = await sb.from('semestres').select('id').eq('semestre_atual', true).single();
  if (semAtual.error || !semAtual.data) return _ok([]);
  var mats = await sb.from('matriculas')
    .select('turma_id, turmas!matriculas_turma_id_fkey(id, external_id, estagio, curso_id, professor_id, cursos(sigla))')
    .eq('aluno_id', dados.alunoId)
    .eq('semestre_id', semAtual.data.id)
    .eq('situacao', 'ATIVA');
  if (mats.error) return _err(mats.error.message);
  var linhas = mats.data || [];
  var mapaNomes = await _nomesPublicos(sb, linhas.map(function(m) { return m.turmas && m.turmas.professor_id; }));
  var usuario = Auth.getUsuario();
  var turmas = linhas.map(function(m) {
    var t = m.turmas;
    return {
      TurmaID:       t.external_id || t.id,
      id:            t.id,
      ProfessorID:   t.professor_id,
      ProfessorNome: t.professor_id ? ((mapaNomes[t.professor_id] || {}).nome || '') : '',
      Estagio:       t.estagio,
      CursoID:       t.curso_id,
    };
  }).filter(function(t) {
    if (!usuario || usuario.papel !== 'professor') return true;
    return t.ProfessorID === usuario.id;
  });
  return _ok(turmas);
}

async function _relatoriosBoletim(sb, dados) {
  if (!dados.matricula_id) return _err('ID da matrícula é obrigatório.', 400);
  var notas = await sb.from('notas')
    .select('*, avaliacoes(componente_nota, tipo, nota_aprovacao)')
    .eq('matricula_id', dados.matricula_id);
  var freq = await sb.from('frequencia_resumo')
    .select('*')
    .eq('matricula_id', dados.matricula_id)
    .single();
  if (notas.error) return _err(notas.error.message);
  return _ok({ notas: notas.data, frequencia: freq.data || null });
}
