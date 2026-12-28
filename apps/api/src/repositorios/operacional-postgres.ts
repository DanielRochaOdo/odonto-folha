import type { EstadoCompetencia } from '../dominio/competencias';
import type { Funcionario, CampoDinamico, VinculoCampo, Lancamento } from '@odontofolha/contracts';
import { and, desc, eq, inArray, isNull, sql, tabelas, type ConexaoFolha } from '@odontofolha/database';
import type { DependenciasOperacionais } from '../rotas/operacionais';

/** Limita os parâmetros de cada INSERT sem dividir a transação da competência. */
function* emLotes<T>(itens: Iterable<T>) {
  let lote: T[] = [];
  for (const item of itens) {
    lote.push(item);
    if (lote.length === 1000) {
      yield lote;
      lote = [];
    }
  }
  if (lote.length) yield lote;
}

/**
 * Repositório transacional do domínio.
 *
 * A criação da instância NÃO faz queries. Toda atualização efetiva possui
 * revisão otimista da competência, preserva lançamentos antigos e grava
 * auditoria na MESMA transação. Este adaptador não executa migrations.
 */
export function criarRepositorioPostgres(
  conexao: ConexaoFolha,
): Omit<DependenciasOperacionais, 'autenticar' | 'obterBeneficios'> {
  const { db } = conexao;
  const t = tabelas;

  /**
   * Completa campos e vínculos ausentes em uma competência aberta a partir do cadastro.
   * Preserva exclusões explícitas, bloqueios e meses fechados. Retorna o total de inclusões.
   */
  async function reconciliarCamposRetroativos(id: string, autorId: string) {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${id}))`);
      const [competencia] = await tx.select().from(t.competencias)
        .where(eq(t.competencias.id, id)).limit(1).for('update');
      if (!competencia || competencia.fechadaEm) return 0;

      const atual = competencia.ano * 12 + competencia.mes;
      const [campos, presentes] = await Promise.all([
        tx.select({ id: t.camposDinamicos.id, grupoId: t.camposDinamicos.grupoId,
          ano: t.camposDinamicos.anoCriacao, mes: t.camposDinamicos.mesCriacao,
          origem: t.gruposDinamicos.origem, ativo: t.camposDinamicos.ativo,
          grupoAtivo: t.gruposDinamicos.ativo })
          .from(t.camposDinamicos)
          .innerJoin(t.gruposDinamicos, eq(t.camposDinamicos.grupoId, t.gruposDinamicos.id)),
        tx.select({ campoId: t.camposCompetencia.campoId,
          edicaoBloqueada: t.camposCompetencia.edicaoBloqueada }).from(t.camposCompetencia)
          .where(eq(t.camposCompetencia.competenciaId, id)),
      ]);
      const presentesIds = new Set(presentes.map(campo => campo.campoId));
      const bloqueadosIds = new Set(presentes.filter(campo => campo.edicaoBloqueada)
        .map(campo => campo.campoId));
      const aplicaveis = campos.filter(campo => campo.ativo && campo.grupoAtivo &&
        !bloqueadosIds.has(campo.id) &&
        campo.ano * 12 + campo.mes <= atual);
      if (!aplicaveis.length) return 0;
      const ausentes = aplicaveis.filter(campo => !presentesIds.has(campo.id));

      if (ausentes.length) await tx.insert(t.camposCompetencia).values(ausentes.map(campo => ({
        competenciaId: id, campoId: campo.id,
        visivelHistorico: true, edicaoBloqueada: false,
      }))).onConflictDoNothing();

      // A ausência é verificada no banco. Um registro com ativo=false é uma
      // exclusão explícita e não deve ser recriado ao consultar a consolidação.
      const faltantes = await tx.select({ vinculoId: t.vinculosGrupos.vinculoId,
        campoId: t.camposDinamicos.id }).from(t.vinculosGrupos)
        .innerJoin(t.camposDinamicos, eq(t.camposDinamicos.grupoId, t.vinculosGrupos.grupoId))
        .innerJoin(t.funcionariosCompetencia, and(
          eq(t.funcionariosCompetencia.competenciaId, id),
          eq(t.funcionariosCompetencia.vinculoId, t.vinculosGrupos.vinculoId)))
        .leftJoin(t.vinculosCamposCompetencia, and(
          eq(t.vinculosCamposCompetencia.competenciaId, id),
          eq(t.vinculosCamposCompetencia.vinculoId, t.vinculosGrupos.vinculoId),
          eq(t.vinculosCamposCompetencia.campoId, t.camposDinamicos.id)))
        .where(and(inArray(t.camposDinamicos.id, aplicaveis.map(campo => campo.id)),
          isNull(t.vinculosCamposCompetencia.campoId)));
      let quantidadeVinculos = 0;
      const camposComVinculosNovos = new Set<string>();
      for (let inicio = 0; inicio < faltantes.length; inicio += 1000) {
        const incluidos = await tx.insert(t.vinculosCamposCompetencia).values(
          faltantes.slice(inicio, inicio + 1000).map(vinculo => ({ ...vinculo,
            competenciaId: id, ativo: true }))).onConflictDoNothing()
          .returning({ campoId: t.vinculosCamposCompetencia.campoId });
        quantidadeVinculos += incluidos.length;
        for (const incluido of incluidos) camposComVinculosNovos.add(incluido.campoId);
      }
      if (!ausentes.length && !quantidadeVinculos) return 0;

      const camposNovosIds = new Set(ausentes.map(campo => campo.id));
      const gruposComissao = [...new Set(aplicaveis.filter(campo => campo.origem === 'COMISSAO' &&
        (camposNovosIds.has(campo.id) || camposComVinculosNovos.has(campo.id)))
        .map(campo => campo.grupoId))];
      if (gruposComissao.length) {
        const grupos = await tx.select({ id: t.gruposDinamicos.id, responsavel: t.gruposDinamicos.responsavel,
          centroCustoId: t.gruposDinamicos.centroCustoId,
          nomeCentro: t.centrosCusto.nome })
          .from(t.gruposDinamicos)
          .leftJoin(t.centrosCusto, eq(t.gruposDinamicos.centroCustoId, t.centrosCusto.id))
          .where(inArray(t.gruposDinamicos.id, gruposComissao));
        for (const grupo of grupos) {
          await tx.insert(t.enviosComissoes).values({
            competenciaId: id, grupoId: grupo.id,
            responsavel: grupo.nomeCentro ?? grupo.responsavel,
            centroCustoId: grupo.centroCustoId,
            concluido: false, concluidoEm: null, concluidoPor: null,
          }).onConflictDoNothing();
        }
      }

      await tx.update(t.competencias)
        .set({ revisao: sql`${t.competencias.revisao} + 1` })
        .where(eq(t.competencias.id, id));
      await tx.insert(t.auditoria).values({
        usuarioId: autorId, competenciaId: id, entidade: 'COMPETENCIA',
        entidadeId: id, acao: ausentes.length
          ? 'CAMPOS_RETROATIVOS_RECONCILIADOS' : 'VINCULOS_CADASTRAIS_RECONCILIADOS',
        detalhes: { quantidadeCampos: ausentes.length, quantidadeVinculos },
      });
      return ausentes.length + quantidadeVinculos;
    });
  }

  async function buscarCompetencia(id: string): Promise<EstadoCompetencia | null> {
    const [competencia] = await db.select().from(t.competencias)
      .where(eq(t.competencias.id, id)).limit(1);
    if (!competencia) return null;

    const [pessoas, colunas, vinculos, lancamentos, envios, eventos] = await Promise.all([
      db.select().from(t.funcionariosCompetencia)
        .where(eq(t.funcionariosCompetencia.competenciaId, id)),
      db.select({
        id: t.camposDinamicos.id,
        grupoId: t.camposDinamicos.grupoId,
        grupoNome: t.gruposDinamicos.nome,
        nome: t.camposDinamicos.nome,
        origem: t.gruposDinamicos.origem,
        tipo: t.camposDinamicos.tipo,
        classificacao: t.camposDinamicos.classificacao,
        ordemGlobal: t.camposDinamicos.ordemGlobal,
        anoCriacao: t.camposDinamicos.anoCriacao,
        mesCriacao: t.camposDinamicos.mesCriacao,
        bloqueado: t.camposCompetencia.edicaoBloqueada,
      }).from(t.camposCompetencia)
        .innerJoin(t.camposDinamicos, eq(t.camposCompetencia.campoId, t.camposDinamicos.id))
        .innerJoin(t.gruposDinamicos, eq(t.camposDinamicos.grupoId, t.gruposDinamicos.id))
        .where(competencia.fechadaEm
          ? eq(t.camposCompetencia.competenciaId, id)
          : and(eq(t.camposCompetencia.competenciaId, id),
            eq(t.camposDinamicos.ativo, true), eq(t.gruposDinamicos.ativo, true)))
        .orderBy(t.camposDinamicos.ordemGlobal),
      db.select().from(t.vinculosCamposCompetencia)
        .where(and(eq(t.vinculosCamposCompetencia.competenciaId, id),
          eq(t.vinculosCamposCompetencia.ativo, true))),
      db.select({
        id: t.lancamentosCompetencia.id,
        funcionarioId: t.celulasCompetencia.vinculoId,
        campoId: t.celulasCompetencia.campoId,
        modo: t.lancamentosCompetencia.modo,
        valorNumerico: t.lancamentosCompetencia.valorNumerico,
        valorTextual: t.lancamentosCompetencia.valorTextual,
        vigente: t.lancamentosCompetencia.vigente,
      }).from(t.lancamentosCompetencia)
        .innerJoin(t.celulasCompetencia, eq(t.lancamentosCompetencia.celulaId, t.celulasCompetencia.id))
        .where(eq(t.celulasCompetencia.competenciaId, id))
        .orderBy(t.lancamentosCompetencia.criadoEm),
      db.select().from(t.enviosComissoes).where(eq(t.enviosComissoes.competenciaId, id)),
      db.select().from(t.auditoria).where(eq(t.auditoria.competenciaId, id))
        .orderBy(t.auditoria.ocorridoEm),
    ]);

    const funcionarios: Funcionario[] = pessoas.map(f => ({
      id: f.vinculoId,
      empresaContratanteId: f.empresaContratanteId,
      empresaLotadoId: f.empresaLotadoId,
      setorLotacaoId: f.setorLotacaoId,
      cpf: f.cpf,
      nome: f.nome,
      cargo: f.cargo,
      admissao: f.admissao,
      salarioContratual: Number(f.salarioContratual),
      ativo: true, // status atual é aplicado separadamente a cada exportação
    }));
    const campos: CampoDinamico[] = colunas.map(c => ({
      id: c.id, grupoId: c.grupoId, grupoNome: c.grupoNome, nome: c.nome,
      origem: c.origem, tipo: c.tipo, classificacao: c.classificacao,
      ordemGlobal: c.ordemGlobal, criadoEm: { ano: c.anoCriacao, mes: c.mesCriacao },
    }));
    const vinculosDaCompetencia: VinculoCampo[] = vinculos.map(v => ({
      funcionarioId: v.vinculoId, campoId: v.campoId,
    }));
    const gruposComissaoVisiveis = new Set(colunas
      .filter(campo => campo.origem === 'COMISSAO').map(campo => campo.grupoId));
    const registros: Lancamento[] = lancamentos.map(l => ({
      id: l.id, funcionarioId: l.funcionarioId, campoId: l.campoId,
      modo: l.modo, valor: l.valorNumerico !== null
        ? Number(l.valorNumerico) : l.valorTextual ?? '',
      vigente: l.vigente,
    }));
    return {
      competencia: { ano: competencia.ano, mes: competencia.mes },
      funcionarios, campos, vinculos: vinculosDaCompetencia, lancamentos: registros,
      camposBloqueados: colunas.filter(c => c.bloqueado).map(c => c.id),
      envios: envios.filter(e => competencia.fechadaEm || gruposComissaoVisiveis.has(e.grupoId))
        .map(e => ({
        grupoId: e.grupoId, responsavel: e.responsavel, centroCustoId: e.centroCustoId,
        concluido: e.concluido, concluidoEm: e.concluidoEm?.toISOString() ?? null,
        concluidoPor: e.concluidoPor,
        })),
      fechadaEm: competencia.fechadaEm?.toISOString() ?? null,
      fechadaPor: competencia.fechadaPor,
      fechadaComPendencias: competencia.fechadaComPendencias,
      revisao: competencia.revisao,
      auditoria: eventos.map(e => ({
        id: e.id, autorId: e.usuarioId, acao: e.acao, entidadeId: e.entidadeId,
        competencia: { ano: competencia.ano, mes: competencia.mes },
        ocorridoEm: e.ocorridoEm.toISOString(),
      })),
    };
  }

  async function salvarSeRevisao(
    id: string, revisaoAnterior: number, estado: EstadoCompetencia,
  ): Promise<boolean> {
    if (estado.revisao !== revisaoAnterior + 1)
      throw new Error('Revisão resultante inválida para persistência');
    return db.transaction(async tx => {
      const atualizado = await tx.update(t.competencias)
        .set({ revisao: estado.revisao, fechadaEm: estado.fechadaEm
          ? new Date(estado.fechadaEm) : null, fechadaPor: estado.fechadaPor,
          fechadaComPendencias: estado.fechadaComPendencias })
        .where(and(eq(t.competencias.id, id),
          eq(t.competencias.revisao, revisaoAnterior)))
        .returning({ id: t.competencias.id });
      if (!atualizado.length) return false;

      // Desativar vínculos só os oculta da lista: os lançamentos não são apagados.
      const anterioresVinculos = await tx.select().from(t.vinculosCamposCompetencia)
        .where(eq(t.vinculosCamposCompetencia.competenciaId, id));
      const idsVinculados = new Set(estado.vinculos.map(v =>
        v.funcionarioId + ':' + v.campoId));
      for (const anterior of anterioresVinculos) {
        const ativo = idsVinculados.has(anterior.vinculoId + ':' + anterior.campoId);
        if (anterior.ativo !== ativo) {
          await tx.update(t.vinculosCamposCompetencia).set({ ativo })
            .where(and(eq(t.vinculosCamposCompetencia.competenciaId, id),
              eq(t.vinculosCamposCompetencia.vinculoId, anterior.vinculoId),
              eq(t.vinculosCamposCompetencia.campoId, anterior.campoId)));
        }
      }
      const chavesAntigas = new Set(anterioresVinculos.map(v => v.vinculoId + ':' + v.campoId));
      for (const vinculo of estado.vinculos) {
        if (chavesAntigas.has(vinculo.funcionarioId + ':' + vinculo.campoId)) continue;
        await tx.insert(t.vinculosCamposCompetencia).values({
          competenciaId: id, vinculoId: vinculo.funcionarioId,
          campoId: vinculo.campoId, ativo: true,
        });
      }

      // Inclusão e bloqueio das colunas não reescrevem períodos anteriores.
      for (const campo of estado.campos) {
        await tx.insert(t.camposCompetencia).values({
          competenciaId: id, campoId: campo.id,
          visivelHistorico: true,
          edicaoBloqueada: estado.camposBloqueados.includes(campo.id),
        }).onConflictDoUpdate({
          target: [t.camposCompetencia.competenciaId, t.camposCompetencia.campoId],
          set: { edicaoBloqueada: estado.camposBloqueados.includes(campo.id) },
        });
      }

      // Envios têm bloqueio por grupo; cada comissão é independente.
      for (const envio of estado.envios) {
        await tx.insert(t.enviosComissoes).values({
          competenciaId: id, grupoId: envio.grupoId, responsavel: envio.responsavel,
          centroCustoId: envio.centroCustoId,
          concluido: envio.concluido,
          concluidoEm: envio.concluidoEm ? new Date(envio.concluidoEm) : null,
          concluidoPor: envio.concluidoPor,
        }).onConflictDoUpdate({
          target: [t.enviosComissoes.competenciaId, t.enviosComissoes.grupoId],
          set: {
            concluido: envio.concluido,
            concluidoEm: envio.concluidoEm ? new Date(envio.concluidoEm) : null,
            concluidoPor: envio.concluidoPor,
          },
        });
      }

      const anteriores = await tx.select({
        id: t.lancamentosCompetencia.id,
        vigente: t.lancamentosCompetencia.vigente,
        celulaId: t.lancamentosCompetencia.celulaId,
      }).from(t.lancamentosCompetencia)
        .innerJoin(t.celulasCompetencia, eq(t.lancamentosCompetencia.celulaId, t.celulasCompetencia.id))
        .where(eq(t.celulasCompetencia.competenciaId, id));
      const existentes = new Set(anteriores.map(l => l.id));
      const vigentes = new Map(estado.lancamentos.map(l => [l.id, l.vigente]));
      for (const anterior of anteriores) {
        if (anterior.vigente && vigentes.get(anterior.id) === false) {
          await tx.update(t.lancamentosCompetencia).set({ vigente: false })
            .where(eq(t.lancamentosCompetencia.id, anterior.id));
        }
      }

      const novos = estado.lancamentos.filter(l => !existentes.has(l.id));
      if (novos.length) {
        const autorId = estado.auditoria.at(-1)?.autorId;
        if (!autorId) throw new Error('Lançamento sem identificação de autoria');
        const celulas = await tx.select().from(t.celulasCompetencia)
          .where(eq(t.celulasCompetencia.competenciaId, id));
        const mapaCelulas = new Map(celulas.map(c =>
          [c.vinculoId + ':' + c.campoId, c.id]));
        for (const l of novos) {
          const chave = l.funcionarioId + ':' + l.campoId;
          let celulaId = mapaCelulas.get(chave);
          if (!celulaId) {
            const [celula] = await tx.insert(t.celulasCompetencia).values({
              competenciaId: id, vinculoId: l.funcionarioId,
              campoId: l.campoId, modo: l.modo,
            }).returning({ id: t.celulasCompetencia.id });
            celulaId = celula.id;
            mapaCelulas.set(chave, celulaId);
          }
          await tx.insert(t.lancamentosCompetencia).values({
            id: l.id, celulaId, modo: l.modo,
            valorNumerico: typeof l.valor === 'number' ? String(l.valor) : null,
            valorTextual: typeof l.valor === 'string' ? l.valor : null,
            vigente: l.vigente, autorId,
          });
        }
      }

      // Append-only. Nunca gravar CPF, salário, cookies ou token na auditoria.
      for (const evento of estado.auditoria) {
        await tx.insert(t.auditoria).values({
          id: evento.id, usuarioId: evento.autorId,
          competenciaId: id, entidade: 'COMPETENCIA',
          entidadeId: evento.entidadeId, acao: evento.acao,
        }).onConflictDoNothing();
      }
      return true;
    });
  }

  async function funcionariosAtivos(): Promise<ReadonlySet<string>> {
    const vinculos = await db.select({ id: t.vinculosEmpregaticios.id })
      .from(t.vinculosEmpregaticios)
      .where(eq(t.vinculosEmpregaticios.ativo, true));
    return new Set(vinculos.map(v => v.id));
  }

  async function nomesExportacao() {
    const [empresas, setores] = await Promise.all([
      db.select({ id: t.empresas.id, nome: t.empresas.nome }).from(t.empresas),
      db.select({ id: t.setores.id, nome: t.setores.nome }).from(t.setores),
    ]);
    return {
      empresas: Object.fromEntries(empresas.map(e => [e.id, e.nome])),
      setores: Object.fromEntries(setores.map(s => [s.id, s.nome])),
    };
  }
  async function listarCompetencias() {
    const registros = await db.select({
      id: t.competencias.id,
      ano: t.competencias.ano,
      mes: t.competencias.mes,
      criadaEm: t.competencias.criadaEm,
      revisao: t.competencias.revisao,
      fechadaEm: t.competencias.fechadaEm,
      fechadaComPendencias: t.competencias.fechadaComPendencias,
    }).from(t.competencias)
      .orderBy(desc(t.competencias.ano), desc(t.competencias.mes));
    return registros.map(registro => ({ ...registro,
      criadaEm: registro.criadaEm.toISOString(),
      fechadaEm: registro.fechadaEm?.toISOString() ?? null }));
  }

  /**
   * Abertura do mês é indivisível: fotografia salarial, colunas existentes,
   * vínculos do mês anterior e comissões novas pendentes. Nunca copia valores
   * de comissões anteriores. Bases de benefício ficam versionadas em tabela própria.
   */
  async function abrirNovaCompetencia(ano: number, mes: number, autorId: string) {
    const inicio = performance.now();
    let inicioEtapa = inicio;
    function concluirEtapa(etapa: string) {
      const agora = performance.now();
      console.info('Abertura de competência', { etapa,
        duracaoMs: Math.round(agora - inicioEtapa), totalMs: Math.round(agora - inicio) });
      inicioEtapa = agora;
    }

    const resultado = await db.transaction(async tx => {
      // Evita fotografar uma versão anterior enquanto o catálogo está sendo salvo.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(9724101)`);
      const [nova] = await tx.insert(t.competencias)
        .values({ ano, mes, criadaPor: autorId, revisao: 0 })
        .onConflictDoNothing({ target: [t.competencias.ano, t.competencias.mes] })
        .returning({ id: t.competencias.id });
      if (!nova) return null;
      concluirEtapa('reserva da competência');

      const atual = ano * 12 + mes;
      const [vinculosAtivos, movimentos, camposAtivos, grupos, meses, basesBeneficio] = await Promise.all([
        tx.select({
          vinculo: t.vinculosEmpregaticios,
          pessoa: t.pessoas,
        }).from(t.vinculosEmpregaticios)
          .innerJoin(t.pessoas, eq(t.vinculosEmpregaticios.pessoaId, t.pessoas.id))
          .where(eq(t.vinculosEmpregaticios.ativo, true)),
        tx.select().from(t.movimentacoesVinculo)
          .orderBy(desc(t.movimentacoesVinculo.anoVigencia),
            desc(t.movimentacoesVinculo.mesVigencia),
            desc(t.movimentacoesVinculo.criadoEm)),
        tx.select().from(t.camposDinamicos)
          .where(eq(t.camposDinamicos.ativo, true)),
        tx.select({ id: t.gruposDinamicos.id, nome: t.gruposDinamicos.nome,
          origem: t.gruposDinamicos.origem, responsavel: t.gruposDinamicos.responsavel,
          centroCustoId: t.gruposDinamicos.centroCustoId, centroCustoNome: t.centrosCusto.nome })
          .from(t.gruposDinamicos)
          .leftJoin(t.centrosCusto, eq(t.gruposDinamicos.centroCustoId, t.centrosCusto.id))
          .where(eq(t.gruposDinamicos.ativo, true)),
        tx.select().from(t.competencias)
          .orderBy(desc(t.competencias.ano), desc(t.competencias.mes)),
        tx.select().from(t.basesBeneficio),
      ]);
      concluirEtapa('leitura dos cadastros');

      // A consulta já ordena os movimentos do mais recente para o mais antigo.
      const movimentoPorVinculo = new Map<string, typeof movimentos[number]>();
      for (const movimento of movimentos) {
        if (movimento.anoVigencia * 12 + movimento.mesVigencia <= atual &&
          !movimentoPorVinculo.has(movimento.vinculoId))
          movimentoPorVinculo.set(movimento.vinculoId, movimento);
      }
      const contratos = vinculosAtivos.filter(({ vinculo }) =>
        Number(vinculo.admissao.slice(0, 4)) * 12 +
        Number(vinculo.admissao.slice(5, 7)) <= atual);
      for (const lote of emLotes(contratos)) {
        await tx.insert(t.funcionariosCompetencia).values(lote.map(({ vinculo, pessoa }) => {
          const vigente = movimentoPorVinculo.get(vinculo.id) ?? vinculo;
          return {
            competenciaId: nova.id, vinculoId: vinculo.id, cpf: pessoa.cpf,
            nome: pessoa.nome, admissao: vinculo.admissao,
            empresaContratanteId: vigente.empresaContratanteId,
            empresaLotadoId: vigente.empresaLotadoId,
            setorLotacaoId: vigente.setorLotacaoId,
            cargo: vigente.cargo, salarioContratual: vigente.salarioContratual,
          };
        }));
      }
      concluirEtapa('funcionários');

      const grupoPorId = new Map(grupos.map(g => [g.id, g]));
      const campos = camposAtivos.filter(c => grupoPorId.has(c.grupoId) &&
        c.anoCriacao * 12 + c.mesCriacao <= atual);
      const camposPorId = new Map(campos.map(campo => [campo.id, campo]));
      for (const lote of emLotes(campos)) {
        await tx.insert(t.camposCompetencia).values(lote.map(campo => ({
          competenciaId: nova.id, campoId: campo.id,
          visivelHistorico: true, edicaoBloqueada: false,
        })));
      }
      concluirEtapa('campos');

      // Um vínculo manual herdado também pode constar no cadastro permanente.
      // Unir as duas origens antes da gravação evita repetir comandos no banco.
      const funcionariosIds = new Set(contratos.map(v => v.vinculo.id));
      const vinculosPorChave = new Map<string, typeof t.vinculosCamposCompetencia.$inferInsert>();
      const chaveVinculoCampo = (vinculoId: string, campoId: string) =>
        `${vinculoId}:${campoId}`;
      function incluirVinculo(vinculoId: string, campoId: string) {
        if (!funcionariosIds.has(vinculoId) || !camposPorId.has(campoId)) return;
        vinculosPorChave.set(chaveVinculoCampo(vinculoId, campoId), {
          competenciaId: nova.id, vinculoId, campoId, ativo: true,
        });
      }
      const anterior = meses.find(m => m.id !== nova.id &&
        m.ano * 12 + m.mes < atual);
      if (anterior) {
        const copiados = await tx.select().from(t.vinculosCamposCompetencia)
          .where(and(eq(t.vinculosCamposCompetencia.competenciaId, anterior.id),
            eq(t.vinculosCamposCompetencia.ativo, true)));
        for (const vinculo of copiados) incluirVinculo(vinculo.vinculoId, vinculo.campoId);
      }
      const associados = await tx.select().from(t.vinculosGrupos);
      const funcionariosPorGrupo = new Map<string, Set<string>>();
      for (const item of associados) {
        const conjunto = funcionariosPorGrupo.get(item.grupoId) ?? new Set<string>();
        conjunto.add(item.vinculoId);
        funcionariosPorGrupo.set(item.grupoId, conjunto);
      }
      for (const campo of campos) {
        const idsDoGrupo = funcionariosPorGrupo.get(campo.grupoId);
        if (!idsDoGrupo) continue;
        for (const vinculoId of idsDoGrupo) incluirVinculo(vinculoId, campo.id);
      }
      for (const lote of emLotes(vinculosPorChave.values()))
        await tx.insert(t.vinculosCamposCompetencia).values(lote);
      concluirEtapa('vínculos');

      // Registra na competência a versão recorrente vigente no momento da abertura.
      const basesVigentes = new Map<string, typeof basesBeneficio[number]>();
      for (const base of basesBeneficio) {
        const campo = camposPorId.get(base.campoId);
        const chave = chaveVinculoCampo(base.vinculoId, base.campoId);
        if (!campo || grupoPorId.get(campo.grupoId)?.origem !== 'BENEFICIO' ||
          !vinculosPorChave.has(chave) ||
          base.anoInicio * 12 + base.mesInicio > atual) continue;
        const anterior = basesVigentes.get(chave);
        if (!anterior || base.anoInicio * 12 + base.mesInicio >
          anterior.anoInicio * 12 + anterior.mesInicio ||
          (base.anoInicio === anterior.anoInicio && base.mesInicio === anterior.mesInicio &&
            base.criadoEm > anterior.criadoEm)) basesVigentes.set(chave, base);
      }
      for (const lote of emLotes(basesVigentes.values())) {
        const celulas = await tx.insert(t.celulasCompetencia).values(lote.map(base => ({
          competenciaId: nova.id, vinculoId: base.vinculoId, campoId: base.campoId,
          modo: 'total' as const,
        }))).returning({ id: t.celulasCompetencia.id,
          vinculoId: t.celulasCompetencia.vinculoId, campoId: t.celulasCompetencia.campoId });
        if (celulas.length !== lote.length)
          throw Object.assign(new Error('Quantidade de células diferente da quantidade de bases de benefício'),
            { code: 'QUANTIDADE_CELULAS_DIVERGENTE' });
        await tx.insert(t.lancamentosCompetencia).values(celulas.map(celula => {
          const base = basesVigentes.get(chaveVinculoCampo(celula.vinculoId, celula.campoId));
          if (!base)
            throw Object.assign(new Error('Base de benefício não encontrada para a competência'),
              { code: 'BASE_BENEFICIO_AUSENTE' });
          return {
            celulaId: celula.id, modo: 'total' as const,
            valorNumerico: base.valorNumerico, valorTextual: base.valorTextual,
            vigente: true, autorId,
          };
        }));
      }
      concluirEtapa('benefícios recorrentes');

      const gruposComCampo = new Set(campos.map(campo => campo.grupoId));
      const comissoes = grupos.filter(grupo =>
        grupo.origem === 'COMISSAO' && gruposComCampo.has(grupo.id));
      for (const lote of emLotes(comissoes)) {
        await tx.insert(t.enviosComissoes).values(lote.map(grupo => ({
          competenciaId: nova.id, grupoId: grupo.id,
          responsavel: grupo.centroCustoNome ?? 'NENHUM',
          centroCustoId: grupo.centroCustoId,
          concluido: false, concluidoEm: null, concluidoPor: null,
        })));
      }
      concluirEtapa('envios de comissões');
      await tx.insert(t.auditoria).values({
        usuarioId: autorId, competenciaId: nova.id,
        entidade: 'COMPETENCIA', entidadeId: nova.id, acao: 'COMPETENCIA_ABERTA',
      });
      return { id: nova.id, ano, mes, revisao: 0 };
    });
    concluirEtapa(resultado ? 'auditoria e confirmação' : 'competência já existente');
    return resultado;
  }

  return { buscarCompetencia, salvarSeRevisao, funcionariosAtivos, nomesExportacao,
    listarCompetencias, abrirNovaCompetencia, reconciliarCamposRetroativos };
}
