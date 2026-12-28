import { describe, expect, it } from 'vitest';
import { tabelas as t, type ConexaoFolha } from '@odontofolha/database';
import { criarRepositorioPostgres } from './operacional-postgres';

type Linha = Record<string, unknown>;
type Escrita = { tabela: unknown; linhas: Linha[] };
const campo = { id: 'vale', grupoId: 'beneficio', anoCriacao: 2026, mesCriacao: 11 };
const grupo = { id: campo.grupoId, origem: 'BENEFICIO' };
const inicial = { empresaContratanteId: 'empresa', empresaLotadoId: 'unidade',
  setorLotacaoId: 'setor', cargo: 'Inicial', salarioContratual: '1000.00' };
const contrato = (id: string, admissao = '2026-11-01') => ({
  vinculo: { id, admissao, ...inicial }, pessoa: { nome: 'Exemplo', cpf: id.slice(1).padStart(11, '0') },
});
const movimento = (anoVigencia: number, mesVigencia: number, cargo: string):
  typeof t.movimentacoesVinculo.$inferSelect => ({
  id: `mov-${cargo}`, vinculoId: 'v1', anoVigencia, mesVigencia, cargo,
  empresaContratanteId: 'nova-empresa', empresaLotadoId: 'nova-unidade', setorLotacaoId: 'novo-setor',
  salarioContratual: '1500.00', autorId: 'autor', criadoEm: new Date('2026-11-30'),
});
const base = (vinculoId: string, valorNumerico: string) => ({
  vinculoId, campoId: campo.id, anoInicio: 2026, mesInicio: 12,
  criadoEm: new Date('2026-12-01'), valorNumerico, valorTextual: null,
});

/** Dublê transacional. Registra cada comando antes de qualquer tratamento de conflitos. */
function ambiente(opcoes: { duplicada?: boolean; falharAuditoria?: boolean;
  celulasRetornadas?: Linha[] } = {}) {
  const leituras = new Map<unknown, Linha[]>([
    [t.vinculosEmpregaticios, []], [t.movimentacoesVinculo, []],
    [t.gruposDinamicos, [grupo]], [t.camposDinamicos, [campo]],
    [t.competencias, [{ id: 'novembro', ano: 2026, mes: 11 }]],
    [t.vinculosCamposCompetencia, []], [t.vinculosGrupos, []], [t.basesBeneficio, []],
  ]);
  const confirmadas: Escrita[] = [];
  const db = { transaction: async (executar: (tx: unknown) => Promise<unknown>) => {
    const pendentes: Escrita[] = [];
    const tx = {
      execute: async () => ({ rows: [] }),
      select: () => ({ from: (tabela: unknown) => {
        const dados = leituras.get(tabela);
        if (!dados) throw new Error('Consulta inesperada na abertura');
        const consulta = Object.assign(Promise.resolve(dados), {
          innerJoin: () => consulta, leftJoin: () => consulta,
          where: () => consulta, orderBy: () => consulta,
        });
        return consulta;
      } }),
      insert: (tabela: unknown) => ({ values: (dados: Linha | Linha[]) => {
        const linhas = Array.isArray(dados) ? dados : [dados];
        if (!linhas.length) throw new Error('Lote vazio');
        if (tabela === t.auditoria && opcoes.falharAuditoria) throw new Error('Falha de auditoria');
        pendentes.push({ tabela, linhas });
        // A ordem de RETURNING não deve determinar qual valor vai para cada célula.
        const retorno = tabela === t.celulasCompetencia
          ? opcoes.celulasRetornadas ?? linhas.map(l => ({ ...l, id: `${l.vinculoId}-${l.campoId}` })).reverse()
          : tabela === t.competencias && !opcoes.duplicada ? [{ id: 'dezembro' }] : [];
        const consulta = Object.assign(Promise.resolve(retorno), {
          onConflictDoNothing: () => consulta, returning: () => consulta,
        });
        return consulta;
      } }),
    };
    const resultado = await executar(tx);
    confirmadas.push(...pendentes);
    return resultado;
  } };
  const repositorio = criarRepositorioPostgres({ db } as unknown as ConexaoFolha);
  const lotes = (tabela: unknown) => confirmadas.filter(e => e.tabela === tabela).map(e => e.linhas);
  return { leituras, confirmadas, lotes, linhas: (tabela: unknown) => lotes(tabela).flat(),
    abrir: () => repositorio.abrirNovaCompetencia(2026, 12, 'autor') };
}

describe('Abertura de competência em uma transação simulada', () => {
  it('preserva vínculos manuais e cadastrais uma vez e aplica apenas dados vigentes', async () => {
    const a = ambiente();
    a.leituras.set(t.vinculosEmpregaticios, [contrato('v1'), contrato('v2'), contrato('v3', '2027-01-01')]);
    a.leituras.set(t.movimentacoesVinculo, [movimento(2027, 1, 'Futuro'),
      movimento(2026, 12, 'Atual'), movimento(2026, 11, 'Anterior')]);
    a.leituras.set(t.camposDinamicos, [campo, { ...campo, id: 'manual', grupoId: 'outro' },
      { ...campo, id: 'futuro', anoCriacao: 2027, mesCriacao: 1 }, { ...campo, id: 'inativo', grupoId: 'inativo' }]);
    a.leituras.set(t.gruposDinamicos, [grupo, { ...grupo, id: 'outro' }]);
    a.leituras.set(t.vinculosCamposCompetencia, ['vale', 'manual', 'futuro'].map(campoId => ({
      vinculoId: 'v1', campoId, competenciaId: 'novembro', ativo: true,
    })));
    a.leituras.set(t.vinculosGrupos, ['v1', 'v2', 'v3'].map(vinculoId => ({ vinculoId, grupoId: grupo.id })));
    a.leituras.set(t.basesBeneficio, [base('v1', '10'), { ...base('v1', '20'), criadoEm: new Date('2026-12-02') },
      { ...base('v1', '30'), mesInicio: 11 }, { ...base('v1', '40'), anoInicio: 2027, mesInicio: 1 },
      { ...base('v2', '50'), campoId: 'manual' }, base('v3', '60')]);

    expect(await a.abrir()).toEqual({ id: 'dezembro', ano: 2026, mes: 12, revisao: 0 });
    expect(a.linhas(t.funcionariosCompetencia)).toMatchObject([
      { vinculoId: 'v1', cargo: 'Atual', empresaContratanteId: 'nova-empresa',
        empresaLotadoId: 'nova-unidade', setorLotacaoId: 'novo-setor', salarioContratual: '1500.00' },
      { vinculoId: 'v2', ...inicial },
    ]);
    expect(a.linhas(t.camposCompetencia).map(l => l.campoId).sort()).toEqual(['manual', 'vale']);
    const vinculos = a.linhas(t.vinculosCamposCompetencia);
    expect(vinculos.map(l => `${l.vinculoId}-${l.campoId}`).sort()).toEqual(['v1-manual', 'v1-vale', 'v2-vale']);
    expect(vinculos.every(l => l.ativo && l.competenciaId === 'dezembro')).toBe(true);
    expect(a.linhas(t.lancamentosCompetencia)).toMatchObject([
      { celulaId: 'v1-vale', valorNumerico: '20', vigente: true, autorId: 'autor' },
    ]);
    expect(a.linhas(t.auditoria)).toMatchObject([{ acao: 'COMPETENCIA_ABERTA', usuarioId: 'autor' }]);
  });

  it('limita os lotes e associa cada lançamento à célula correta mesmo com retorno fora de ordem', async () => {
    const a = ambiente();
    const ids = Array.from({ length: 1001 }, (_, i) => `v${i}`);
    a.leituras.set(t.vinculosEmpregaticios, ids.map(id => contrato(id)));
    a.leituras.set(t.vinculosGrupos, ids.map(vinculoId => ({ vinculoId, grupoId: grupo.id })));
    a.leituras.set(t.vinculosCamposCompetencia, ids.map(vinculoId => ({ vinculoId, campoId: campo.id })));
    a.leituras.set(t.basesBeneficio, ids.map((id, i) => base(id, String(i))));
    await a.abrir();
    expect(a.confirmadas).toHaveLength(11);
    for (const tabela of [t.funcionariosCompetencia, t.vinculosCamposCompetencia,
      t.celulasCompetencia, t.lancamentosCompetencia]) {
      expect(a.lotes(tabela).map(lote => lote.length)).toEqual([1000, 1]);
    }
    const valores = new Map(a.linhas(t.lancamentosCompetencia).map(l => [l.celulaId, l.valorNumerico]));
    expect(ids.map(id => valores.get(`${id}-vale`))).toEqual(ids.map((_, i) => String(i)));
  });

  it.each([
    { celulasRetornadas: [], code: 'QUANTIDADE_CELULAS_DIVERGENTE' },
    { celulasRetornadas: [{ id: 'outra', vinculoId: 'v2', campoId: campo.id }], code: 'BASE_BENEFICIO_AUSENTE' },
  ])('interrompe a abertura com diagnóstico de $code', async ({ celulasRetornadas, code }) => {
    const a = ambiente({ celulasRetornadas });
    a.leituras.set(t.vinculosEmpregaticios, [contrato('v1')]);
    a.leituras.set(t.vinculosGrupos, [{ vinculoId: 'v1', grupoId: grupo.id }]);
    a.leituras.set(t.basesBeneficio, [base('v1', '10')]);
    await expect(a.abrir()).rejects.toMatchObject({ code });
    expect(a.confirmadas).toEqual([]);
  });

  it('aplica vínculos permanentes na primeira competência, sem consultar o mês anterior', async () => {
    const a = ambiente();
    a.leituras.set(t.competencias, []);
    a.leituras.delete(t.vinculosCamposCompetencia);
    a.leituras.set(t.vinculosEmpregaticios, [contrato('v1', '2026-12-31')]);
    a.leituras.set(t.vinculosGrupos, [{ vinculoId: 'v1', grupoId: grupo.id }]);
    await a.abrir();
    expect(a.linhas(t.vinculosCamposCompetencia)).toEqual([
      { competenciaId: 'dezembro', vinculoId: 'v1', campoId: campo.id, ativo: true },
    ]);
  });

  it('grava campos e envios em lotes, com um único envio por comissão', async () => {
    const a = ambiente();
    const grupos = Array.from({ length: 1001 }, (_, i) => ({ id: `g${i}`, origem: 'COMISSAO',
      centroCustoId: 'centro', centroCustoNome: 'Setor' }));
    a.leituras.set(t.gruposDinamicos, grupos);
    a.leituras.set(t.camposDinamicos, [...grupos.map(g => ({ ...campo, id: `c${g.id}`, grupoId: g.id })),
      { ...campo, id: 'extra', grupoId: 'g0' }]);
    await a.abrir();
    expect(a.lotes(t.camposCompetencia).map(lote => lote.length)).toEqual([1000, 2]);
    expect(a.lotes(t.enviosComissoes).map(lote => lote.length)).toEqual([1000, 1]);
    expect(a.linhas(t.enviosComissoes).every(l => l.responsavel === 'Setor' && l.concluido === false)).toBe(true);
  });

  it('interrompe a criação se a competência já existe', async () => {
    const a = ambiente({ duplicada: true });
    a.leituras.clear();
    expect(await a.abrir()).toBeNull();
    expect(a.confirmadas).toHaveLength(1);
    expect(a.confirmadas[0].tabela).toBe(t.competencias);
  });

  it('propaga a falha de auditoria sem confirmar os lotes anteriores', async () => {
    const a = ambiente({ falharAuditoria: true });
    await expect(a.abrir()).rejects.toThrow('Falha de auditoria');
    expect(a.confirmadas).toEqual([]);
  });
});
