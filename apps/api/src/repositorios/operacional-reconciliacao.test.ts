import { describe, expect, it } from 'vitest';
import { tabelas as t, type ConexaoFolha } from '@odontofolha/database';
import { criarRepositorioPostgres } from './operacional-postgres';
import { abrirCompetencia } from '../dominio/competencias';
import { catalogoVazio } from '../dominio/beneficios';
import { criarRotasOperacionais } from '../rotas/operacionais';

type Campo = { id: string; grupoId: string; ano: number; mes: number;
  origem: 'BENEFICIO' | 'COMISSAO'; ativo: boolean; grupoAtivo: boolean };
type Vinculo = { competenciaId: string; vinculoId: string; campoId: string; ativo: boolean };
type Escrita = { tabela: unknown; valores: unknown };
const mes = { id: 'mes-sintetico', ano: 2026, mes: 10, revisao: 3, fechadaEm: null as Date | null };
const campo: Campo = { id: 'campo-sintetico', grupoId: 'grupo-sintetico', ano: 2026, mes: 10,
  origem: 'BENEFICIO', ativo: true, grupoAtivo: true };

/** Dublê de consultas e transação. Não executa SQL nem conecta ao PostgreSQL. */
function ambiente(opcoes: { origem?: Campo['origem']; fechada?: boolean; colunaAusente?: boolean;
  bloqueada?: boolean; futuro?: boolean; inativo?: boolean; grupoInativo?: boolean;
  vinculoExistente?: boolean; pessoaAusente?: boolean; falharAuditoria?: boolean } = {}) {
  const estado = {
    competencia: { ...mes, fechadaEm: opcoes.fechada ? new Date('2026-10-31T00:00:00Z') : null },
    campos: [{ ...campo, origem: opcoes.origem ?? campo.origem,
      mes: opcoes.futuro ? 11 : 10, ativo: !opcoes.inativo, grupoAtivo: !opcoes.grupoInativo }],
    colunas: opcoes.colunaAusente ? [] : [{ campoId: campo.id, edicaoBloqueada: !!opcoes.bloqueada }],
    vinculos: (opcoes.vinculoExistente === undefined ? [] : [{ competenciaId: mes.id,
      vinculoId: 'pessoa-sintetica', campoId: campo.id, ativo: opcoes.vinculoExistente }]) as Vinculo[],
    envios: [] as unknown[],
  };
  let confirmadas: Escrita[] = [];
  let bloqueios = 0;
  const db = { transaction: async (executar: (tx: unknown) => Promise<unknown>) => {
    const copia = structuredClone(estado);
    const escritas: Escrita[] = [];
    function escrever(tabela: unknown, atualizar = false) {
      let valores: unknown;
      const consulta = {
        values: (dados: unknown) => { valores = dados; return consulta; },
        set: (dados: unknown) => { valores = dados; return consulta; },
        where: () => consulta, onConflictDoNothing: () => consulta, returning: () => consulta,
        then: (resolver: (resultado: unknown[]) => unknown, rejeitar: (erro: unknown) => unknown) => Promise.resolve().then(() => {
          if (tabela === t.auditoria && opcoes.falharAuditoria) throw new Error('Auditoria indisponível');
          escritas.push({ tabela, valores });
          if (atualizar && tabela === t.competencias) copia.competencia.revisao++;
          const linhas = Array.isArray(valores) ? valores : [valores];
          if (tabela === t.camposCompetencia) {
            const novas = linhas as typeof copia.colunas;
            copia.colunas.push(...novas);
            return resolver(novas);
          }
          if (tabela === t.vinculosCamposCompetencia) {
            const novas = (linhas as Vinculo[]).filter(v => !copia.vinculos.some(atual =>
              atual.vinculoId === v.vinculoId && atual.campoId === v.campoId));
            copia.vinculos.push(...novas);
            return resolver(novas);
          }
          if (tabela === t.enviosComissoes) copia.envios.push(...linhas);
          return resolver([]);
        }).catch(rejeitar),
      };
      return consulta;
    }
    const tx = {
      execute: async () => [],
      select: () => {
        let tabela: unknown;
        const consulta = {
          from: (origem: unknown) => { tabela = origem; return consulta; },
          where: () => consulta, limit: () => consulta, innerJoin: () => consulta, leftJoin: () => consulta,
          for: () => { bloqueios++; return consulta; },
          then: (resolver: (resultado: unknown[]) => unknown) => {
            const linhas = tabela === t.competencias ? [copia.competencia]
              : tabela === t.camposDinamicos ? copia.campos
                : tabela === t.camposCompetencia ? copia.colunas
                  : tabela === t.funcionariosCompetencia ? [{ vinculoId: 'pessoa-sintetica' }]
                    : tabela === t.gruposDinamicos ? [{ id: campo.grupoId, responsavel: 'Setor sintético',
                      centroCustoId: 'centro-sintetico', nomeCentro: 'Setor sintético' }]
                      : tabela === t.vinculosGrupos ? (opcoes.pessoaAusente ? [] : copia.campos
                        .filter(c => c.ativo && c.grupoAtivo && c.mes <= 10 &&
                          !copia.colunas.some(coluna => coluna.campoId === c.id && coluna.edicaoBloqueada) &&
                          !copia.vinculos.some(v => v.vinculoId === 'pessoa-sintetica' && v.campoId === c.id))
                        .map(c => ({ vinculoId: 'pessoa-sintetica', campoId: c.id }))) : [];
            return Promise.resolve(linhas).then(resolver);
          },
        };
        return consulta;
      },
      insert: (tabela: unknown) => escrever(tabela),
      update: (tabela: unknown) => escrever(tabela, true),
    };
    const resultado = await executar(tx);
    Object.assign(estado, copia);
    confirmadas = escritas;
    return resultado;
  } };
  return { estado, confirmadas: () => confirmadas, bloqueios: () => bloqueios,
    repositorio: criarRepositorioPostgres({ db } as unknown as ConexaoFolha) };
}

describe('Reconciliação dos vínculos cadastrados na competência', () => {
  it.each(['BENEFICIO', 'COMISSAO'] as const)(
    'recupera o vínculo ausente de %s mesmo quando a coluna já existe', async origem => {
      const a = ambiente({ origem });
      expect(await a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico')).toBe(1);
      expect(a.estado.vinculos).toEqual([{ competenciaId: mes.id, vinculoId: 'pessoa-sintetica',
        campoId: campo.id, ativo: true }]);
      expect(a.estado.competencia.revisao).toBe(4);
      expect(a.bloqueios()).toBe(1);
      expect(a.confirmadas().find(e => e.tabela === t.auditoria)?.valores).toMatchObject({
        usuarioId: 'autor-sintetico', competenciaId: mes.id,
        detalhes: { quantidadeCampos: 0, quantidadeVinculos: 1 },
      });
      expect(a.estado.envios).toHaveLength(origem === 'COMISSAO' ? 1 : 0);
    });
  it('não duplica vínculos nem altera revisão ao abrir a mesma competência novamente', async () => {
    const a = ambiente();
    await a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico');
    expect(await a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico')).toBe(0);
    expect(a.estado.vinculos).toHaveLength(1);
    expect(a.estado.competencia.revisao).toBe(4);
    expect(a.confirmadas()).toEqual([]);
  });
  it.each([{ fechada: true }, { bloqueada: true }, { futuro: true }, { inativo: true },
    { grupoInativo: true }, { pessoaAusente: true }, { vinculoExistente: false }, { vinculoExistente: true }])(
    'preserva competências, exclusões explícitas e limites de aplicação: %j', async opcoes => {
      const a = ambiente(opcoes);
      const antes = structuredClone(a.estado);
      expect(await a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico')).toBe(0);
      expect(a.estado).toEqual(antes);
      expect(a.confirmadas()).toEqual([]);
    });
  it('recupera também coluna e vínculo ausentes na mesma transação', async () => {
    const a = ambiente({ colunaAusente: true });
    expect(await a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico')).toBe(2);
    expect(a.estado.colunas).toHaveLength(1);
    expect(a.estado.vinculos).toHaveLength(1);
    expect(a.confirmadas().every(e => [t.camposCompetencia, t.vinculosCamposCompetencia,
      t.enviosComissoes, t.competencias, t.auditoria].some(tabela => tabela === e.tabela))).toBe(true);
  });
  it('não confirma a recuperação quando a auditoria falha', async () => {
    const a = ambiente({ falharAuditoria: true });
    const antes = structuredClone(a.estado);
    await expect(a.repositorio.reconciliarCamposRetroativos(mes.id, 'autor-sintetico'))
      .rejects.toThrow('Auditoria indisponível');
    expect(a.estado).toEqual(antes);
    expect(a.confirmadas()).toEqual([]);
  });
  it.each(['BENEFICIO', 'COMISSAO'] as const)(
    'a API entrega o %s recuperado como atribuído e pendente para o funcionário', async origem => {
      const a = ambiente({ origem });
      const app = criarRotasOperacionais({
        autenticar: async () => ({ usuarioId: 'autor-sintetico', perfil: 'DP', centrosCustoIds: [] }),
        reconciliarCamposRetroativos: a.repositorio.reconciliarCamposRetroativos,
        buscarCompetencia: async () => ({ ...abrirCompetencia({
          competencia: { ano: mes.ano, mes: mes.mes },
          funcionarios: [{ id: 'pessoa-sintetica', nome: 'Pessoa sintética', cpf: '00000000000',
            empresaContratanteId: 'empresa-sintetica', empresaLotadoId: 'empresa-sintetica',
            setorLotacaoId: 'setor-sintetico', cargo: 'Cargo sintético', admissao: '2026-01-01',
            salarioContratual: 1000, ativo: true }],
          campos: [{ id: campo.id, grupoId: campo.grupoId, grupoNome: 'Grupo sintético',
            nome: 'Campo sintético', origem, tipo: 'moeda', classificacao: 'provento',
            ordemGlobal: 1, criadoEm: { ano: campo.ano, mes: campo.mes } }],
          vinculos: a.estado.vinculos.filter(v => v.ativo).map(v => ({
            funcionarioId: v.vinculoId, campoId: v.campoId,
          })), gruposComissao: [],
        }), revisao: a.estado.competencia.revisao }),
        salvarSeRevisao: async () => { throw new Error('Escrita de valores não esperada'); },
        funcionariosAtivos: async () => new Set(['pessoa-sintetica']),
        nomesExportacao: async () => ({ empresas: {}, setores: {} }),
        obterBeneficios: async () => catalogoVazio(), listarCompetencias: async () => [],
        obterEncargos: async () => ({ versao: 0, regras: [], principais: [] }),
        abrirNovaCompetencia: async () => null,
      });
      const resposta = await app.request(`/api/competencias/${mes.id}/consolidacao`);
      const corpo = await resposta.json();
      expect(resposta.status).toBe(200);
      expect(corpo.vinculos).toEqual([{ funcionarioId: 'pessoa-sintetica', campoId: campo.id }]);
      expect(corpo.abas[0].funcionarios[0].celulas[campo.id])
        .toMatchObject({ situacao: 'pendente', valor: null });
      expect(corpo.abas[0].funcionarios[0].totalAritmetico).toBe(1000);
      expect(corpo.revisao).toBe(4);
    });
});
