import { and, eq, isNull, sql, tabelas, type ConexaoFolha } from '@odontofolha/database';
import type { CatalogoEncargos, Competencia, SalvarEncargo, SalvarPrincipal } from '@odontofolha/contracts';
import { ErroEncargo, numeroCompetencia, principaisVigentes,
  validarDependenciasEncargos, validarVigenciaEncargo } from '../dominio/encargos';

type Transacao = Parameters<Parameters<ConexaoFolha['db']['transaction']>[0]>[0];
export function criarEncargosPostgres(conexao: ConexaoFolha) {
  const db = conexao.db, t = tabelas;

  async function ler(executor: Pick<Transacao, 'select'>): Promise<CatalogoEncargos> {
    const [regras, bases, principais] = await Promise.all([
      executor.select().from(t.regrasEncargo).orderBy(t.regrasEncargo.revisao),
      executor.select().from(t.basesEncargo),
      executor.select().from(t.principaisGrupo).orderBy(t.principaisGrupo.revisao),
    ]);
    return { versao: regras.length + principais.length,
      regras: regras.map(regra => ({ id: regra.id, encargoId: regra.encargoId,
        nome: regra.nome, percentual: Number(regra.percentual), ativo: regra.ativo,
        inicio: { ano: regra.anoInicio, mes: regra.mesInicio }, revisao: regra.revisao,
        bases: bases.filter(base => base.regraId === regra.id).map(base => base.grupoId
          ? { tipo: 'grupo' as const, grupoId: base.grupoId }
          : { tipo: 'encargo' as const, encargoId: base.encargoBaseId! }) })),
      principais: principais.map(principal => ({ id: principal.id,
        grupoId: principal.grupoId, campoId: principal.campoId,
        inicio: { ano: principal.anoInicio, mes: principal.mesInicio }, revisao: principal.revisao })) };
  }
  async function carregar() {
    return db.transaction(ler, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }
  async function validarVigencia(tx: Transacao, inicio: Competencia) {
    // Bloqueia fechamentos concorrentes e protege todos os meses já publicados.
    const competencias = await tx.select().from(t.competencias).for('update');
    validarVigenciaEncargo(inicio, competencias);
  }
  async function validarCampo(tx: Transacao, grupoId: string, campoId: string, inicio: Competencia) {
    const [campo] = await tx.select({ id: t.camposDinamicos.id,
      ano: t.camposDinamicos.anoCriacao, mes: t.camposDinamicos.mesCriacao })
      .from(t.camposDinamicos).innerJoin(t.gruposDinamicos,
        eq(t.camposDinamicos.grupoId, t.gruposDinamicos.id))
      .where(and(eq(t.camposDinamicos.id, campoId), eq(t.camposDinamicos.grupoId, grupoId),
        eq(t.camposDinamicos.tipo, 'moeda'), eq(t.camposDinamicos.ativo, true),
        eq(t.gruposDinamicos.ativo, true)));
    if (!campo || numeroCompetencia(campo) > numeroCompetencia(inicio))
      throw new ErroEncargo('Selecione um campo monetário ativo do cadastro, disponível na vigência informada.');
  }
  async function iniciar(tx: Transacao, versaoEsperada: number, inicio: Competencia) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(9724102)`);
    const catalogo = await ler(tx);
    if (catalogo.versao !== versaoEsperada)
      throw new ErroEncargo('Os encargos foram alterados. Atualize os dados antes de salvar.', 409);
    await validarVigencia(tx, inicio);
    return catalogo;
  }
  async function registrar(tx: Transacao, autorId: string, entidadeId: string,
    acao: string, inicio: Competencia) {
    await tx.insert(t.auditoria).values({ usuarioId: autorId, entidade: 'ENCARGO',
      entidadeId, acao, detalhes: { inicio } });
    await tx.update(t.competencias).set({ revisao: sql`${t.competencias.revisao} + 1` })
      .where(and(isNull(t.competencias.fechadaEm),
        sql`${t.competencias.ano} * 12 + ${t.competencias.mes} >= ${numeroCompetencia(inicio)}`));
  }
  async function salvarPrincipal(dados: SalvarPrincipal, autorId: string) {
    return db.transaction(async tx => {
      const catalogo = await iniciar(tx, dados.versaoEsperada, dados.inicio);
      await validarCampo(tx, dados.grupoId, dados.campoId, dados.inicio);
      await tx.insert(t.principaisGrupo).values({ grupoId: dados.grupoId, campoId: dados.campoId,
        anoInicio: dados.inicio.ano, mesInicio: dados.inicio.mes,
        revisao: catalogo.versao + 1, autorId });
      await registrar(tx, autorId, dados.grupoId, 'CAMPO_PRINCIPAL_DEFINIDO', dados.inicio);
      return { versao: catalogo.versao + 1 };
    });
  }
  async function salvar(dados: SalvarEncargo, autorId: string) {
    return db.transaction(async tx => {
      const catalogo = await iniciar(tx, dados.versaoEsperada, dados.inicio);
      let revisao = catalogo.versao;
      const principais = principaisVigentes(catalogo.principais, dados.inicio);
      for (const base of dados.bases) {
        if (base.tipo !== 'grupo' || !dados.ativo) continue;
        let principal = principais.get(base.grupoId);
        if (!principal) {
          const campos = await tx.select().from(t.camposDinamicos).where(and(
            eq(t.camposDinamicos.grupoId, base.grupoId), eq(t.camposDinamicos.tipo, 'moeda'),
            eq(t.camposDinamicos.ativo, true)));
          const disponiveis = campos.filter(campo => campo.anoCriacao * 12 + campo.mesCriacao <= numeroCompetencia(dados.inicio));
          if (disponiveis.length !== 1)
            throw new ErroEncargo('Defina o campo principal desse benefício ou comissão antes de vinculá-lo.');
          const campo = disponiveis[0];
          await validarCampo(tx, base.grupoId, campo.id, dados.inicio);
          const id = crypto.randomUUID();
          await tx.insert(t.principaisGrupo).values({ id, grupoId: base.grupoId, campoId: campo.id,
            anoInicio: dados.inicio.ano, mesInicio: dados.inicio.mes, revisao: ++revisao, autorId });
          principal = { id, grupoId: base.grupoId, campoId: campo.id, inicio: dados.inicio, revisao };
          catalogo.principais.push(principal);
        }
        await validarCampo(tx, base.grupoId, principal.campoId, dados.inicio);
      }
      const regra = { id: crypto.randomUUID(), encargoId: dados.id, nome: dados.nome,
        percentual: dados.percentual, inicio: dados.inicio, ativo: dados.ativo,
        revisao: ++revisao, bases: dados.bases };
      validarDependenciasEncargos({ ...catalogo, regras: [...catalogo.regras, regra] });
      await tx.insert(t.encargos).values({ id: dados.id }).onConflictDoNothing();
      await tx.insert(t.regrasEncargo).values({ id: regra.id, encargoId: dados.id,
        nome: dados.nome, percentual: String(dados.percentual), anoInicio: dados.inicio.ano,
        mesInicio: dados.inicio.mes, ativo: dados.ativo, revisao, autorId });
      await tx.insert(t.basesEncargo).values(dados.bases.map(base => ({ regraId: regra.id,
        grupoId: base.tipo === 'grupo' ? base.grupoId : null,
        encargoBaseId: base.tipo === 'encargo' ? base.encargoId : null })));
      await registrar(tx, autorId, dados.id, 'REGRA_ENCARGO_SALVA', dados.inicio);
      return { id: dados.id, versao: revisao };
    });
  }
  return { carregar, salvar, salvarPrincipal };
}
