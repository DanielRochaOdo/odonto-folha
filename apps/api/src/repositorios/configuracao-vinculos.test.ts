import { describe, expect, it } from 'vitest';
import { tabelas as t, type ConexaoFolha } from '@odontofolha/database';
import { criarConfiguracaoPostgres } from './configuracao-postgres';

type Escrita = { tabela: unknown; tipo: string; valores?: unknown; filtro?: unknown };
const competencia = { id: 'mes-teste', ano: 2026, mes: 10, revisao: 3, fechadaEm: null };
const grupo = { id: 'grupo-teste', ativo: true, origem: 'COMISSAO', responsavel: 'Setor teste', centroCustoId: null };
const campos = [
  { id: 'vigente', ativo: true, anoCriacao: 2026, mesCriacao: 10 },
  { id: 'futuro', ativo: true, anoCriacao: 2026, mesCriacao: 11 },
  { id: 'inativo', ativo: false, anoCriacao: 2026, mesCriacao: 9 },
];
const dados = { competenciaId: competencia.id, funcionarioId: 'pessoa-teste', grupoId: grupo.id,
  vinculado: true, versaoEsperada: 3 };

/** Dublê transacional: verifica comandos e propagação de falha, sem executar SQL. */
function ambiente(opcoes: { fechada?: boolean; revisao?: number; ausente?: boolean; inativo?: boolean; falharAuditoria?: boolean } = {}) {
  const leituras: unknown[][] = [
    [{ ...competencia, revisao: opcoes.revisao ?? 3, fechadaEm: opcoes.fechada ? new Date() : null }],
    opcoes.ausente ? [] : [{ id: dados.funcionarioId }], [{ ...grupo, ativo: !opcoes.inativo }], campos,
  ];
  let confirmadas: Escrita[] = [];
  let revertida = false;
  const db = { transaction: async (executar: (tx: unknown) => Promise<unknown>) => {
    const pendentes: Escrita[] = [];
    function escrever(tipo: string, tabela: unknown) {
      const registro: Escrita = { tipo, tabela };
      pendentes.push(registro);
      const consulta = Object.assign(Promise.resolve([]), {
        values: (valores: unknown) => {
          if (tabela === t.auditoria && opcoes.falharAuditoria) throw new Error('Falha de auditoria simulada');
          registro.valores = valores; return consulta;
        },
        set: (valores: unknown) => { registro.valores = valores; return consulta; },
        where: (filtro: unknown) => { registro.filtro = filtro; return consulta; },
        onConflictDoNothing: () => consulta,
        onConflictDoUpdate: () => consulta,
      });
      return consulta;
    }
    const tx = {
      select: () => {
        const consulta = Object.assign(Promise.resolve(leituras.shift()), {
          from: () => consulta, where: () => consulta, for: () => consulta,
        });
        return consulta;
      },
      insert: (tabela: unknown) => escrever('insert', tabela),
      update: (tabela: unknown) => escrever('update', tabela),
      delete: (tabela: unknown) => escrever('delete', tabela),
    };
    try { const resultado = await executar(tx); confirmadas = pendentes; return resultado; }
    catch (erro) { revertida = true; throw erro; }
  } };
  const repositorio = criarConfiguracaoPostgres({ db } as unknown as ConexaoFolha);
  return { repositorio, confirmadas: () => confirmadas, revertida: () => revertida };
}

describe('Persistência dos vínculos do Consolidado com transação simulada', () => {
  it('adiciona ao cadastro e vincula somente campos ativos com vigência no mês', async () => {
    const a = ambiente();
    expect(await a.repositorio.definirGrupoNoConsolidado(dados, 'autor-teste'))
      .toEqual({ revisao: 4, vinculado: true, camposAplicaveis: 1 });
    const escritas = a.confirmadas();
    expect(escritas.filter(e => e.tabela === t.vinculosGrupos)).toHaveLength(1);
    expect(escritas.filter(e => e.tabela === t.vinculosCamposCompetencia).map(e => e.valores))
      .toEqual([{ competenciaId: dados.competenciaId, vinculoId: dados.funcionarioId, campoId: 'vigente', ativo: true }]);
    expect(escritas.find(e => e.tabela === t.auditoria)?.valores)
      .toMatchObject({ usuarioId: 'autor-teste', competenciaId: dados.competenciaId });
  });
  it('remove inclusive vínculos inativos sem alterar lançamentos, bases e outros históricos', async () => {
    const a = ambiente({ inativo: true });
    await a.repositorio.definirGrupoNoConsolidado({ ...dados, vinculado: false }, 'autor-teste');
    const escritas = a.confirmadas();
    expect(escritas.filter(e => e.tipo === 'delete').map(e => e.tabela)).toEqual([t.vinculosGrupos]);
    expect(escritas.filter(e => e.tabela === t.vinculosCamposCompetencia).map(e => e.valores))
      .toEqual(campos.map(() => ({ ativo: false })));
    expect(escritas.every(e => [t.vinculosGrupos, t.vinculosCamposCompetencia, t.competencias, t.auditoria]
      .some(tabela => tabela === e.tabela))).toBe(true);
    expect(escritas.filter(e => e.tipo !== 'insert').every(e => e.filtro)).toBe(true);
  });
  it.each([{ fechada: true }, { revisao: 4 }, { ausente: true }, { inativo: true }])(
    'recusa estado inválido antes de confirmar escrita: %j', async opcoes => {
      const a = ambiente(opcoes);
      await expect(a.repositorio.definirGrupoNoConsolidado(dados, 'autor-teste')).rejects.toThrow();
      expect(a.confirmadas()).toEqual([]);
    });
  it('propaga falha de auditoria para cancelar a transação inteira', async () => {
    const a = ambiente({ falharAuditoria: true });
    await expect(a.repositorio.definirGrupoNoConsolidado(dados, 'autor-teste')).rejects.toThrow('Falha de auditoria');
    expect(a.revertida()).toBe(true);
    expect(a.confirmadas()).toEqual([]);
  });
});
