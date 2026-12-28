import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { tabelas as t, type ConexaoFolha } from '@odontofolha/database';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { atualizarBaseRecorrente, consolidarComBeneficios, definirExcecaoMensal } from '../dominio/beneficios';
import { fecharCompetencia, salvarLancamento } from '../dominio/competencias';
import { criarRotasBeneficios } from '../rotas/beneficios';
import { criarBeneficiosPostgres } from './beneficios-postgres';
import { criarConfiguracaoPostgres } from './configuracao-postgres';
import { criarRepositorioPostgres } from './operacional-postgres';

// Os repositórios usam a mesma API do Drizzle. Apenas o driver muda neste teste.
const memoria = new PGlite();
const conexao = { db: drizzle(memoria) } as unknown as ConexaoFolha;
const beneficios = criarBeneficiosPostgres(conexao);
const configuracao = criarConfiguracaoPostgres(conexao);
const operacional = criarRepositorioPostgres(conexao);
const dp = { id: 'editor-sintetico', perfil: 'DP' as const };
const api = criarRotasBeneficios({ beneficios, buscarCompetencia: operacional.buscarCompetencia,
  autenticar: async () => ({ usuarioId: dp.id, perfil: dp.perfil, centrosCustoIds: [] }) });
const grupoId = crypto.randomUUID(), campoId = crypto.randomUUID();
const funcionariosIds = [crypto.randomUUID(), crypto.randomUUID()];
const [funcionarioId, segundoId] = funcionariosIds;

beforeAll(async () => {
  const pasta = new URL('../../../../packages/database/drizzle/', import.meta.url);
  for (const arquivo of (await readdir(pasta)).filter(nome => nome.endsWith('.sql')).sort()) {
    await memoria.exec(await readFile(new URL(arquivo, pasta), 'utf8'));
  }
  const { db } = conexao;
  const empresa = crypto.randomUUID(), setor = crypto.randomUUID();
  await db.insert(t.empresas).values({ id: empresa, nome: 'Empresa fictícia' });
  await db.insert(t.setores).values({ id: setor, nome: 'Setor fictício' });
  await db.insert(t.gruposDinamicos).values({ id: grupoId, nome: 'Teste', origem: 'BENEFICIO' });
  await db.insert(t.camposDinamicos).values({ id: campoId, grupoId, nome: 'Valor', tipo: 'moeda',
    classificacao: 'provento', anoCriacao: 2026, mesCriacao: 1 });
  for (const [indice, vinculoId] of funcionariosIds.entries()) {
    const pessoaId = crypto.randomUUID();
    await db.insert(t.pessoas).values({ id: pessoaId, nome: 'Pessoa fictícia ' + indice,
      cpf: String(indice).padStart(11, '0') });
    await db.insert(t.vinculosEmpregaticios).values({ id: vinculoId, pessoaId,
      empresaContratanteId: empresa, empresaLotadoId: empresa, setorLotacaoId: setor,
      cargo: 'Teste', admissao: '2026-01-01', salarioContratual: '1000' });
    await db.insert(t.vinculosGrupos).values({ grupoId, vinculoId });
  }
}, 30000);

afterAll(() => memoria.close());

async function configurar(mes: number, valor: number, vinculoId = funcionarioId) {
  const { versao } = await beneficios.carregar();
  return configuracao.salvarBasesBeneficio(grupoId, 2026, mes,
    [{ funcionarioId: vinculoId, campoId, valor }], versao, dp.id);
}

beforeEach(async () => {
  await memoria.exec('TRUNCATE competencias, bases_beneficio CASCADE');
  await configurar(1, 300);
});

async function abrir(mes: number) {
  const nova = await operacional.abrirNovaCompetencia(2026, mes, 'abertura-sintetica');
  if (!nova) throw new Error('Competência de teste já existe');
  return nova.id;
}

async function ler(id: string) {
  const estado = await operacional.buscarCompetencia(id);
  if (!estado) throw new Error('Competência de teste inexistente');
  return estado;
}

async function editar(id: string, valor: number, acao = atualizarBaseRecorrente) {
  const anterior = await beneficios.carregar();
  const estado = await ler(id);
  const novo = acao(anterior, estado, funcionarioId, campoId, valor, dp, anterior.versao);
  return beneficios.persistir(anterior, novo, id, dp.id, estado.revisao);
}

async function valorConsolidado(id: string) {
  const resultado = consolidarComBeneficios(await ler(id), await beneficios.carregar(),
    new Set([funcionarioId]));
  return resultado.abas[0].funcionarios[0].celulas[campoId].valor;
}

it('substitui a cópia e permite nova edição sem perder histórico nem ultrapassar a próxima base', async () => {
  await configurar(5, 400);
  const anterior = await abrir(2), atual = await abrir(3), seguinte = await abrir(4), futura = await abrir(5);
  expect(await editar(atual, 200.15)).toBe(true);
  expect(await valorConsolidado(atual)).toBe(200.15);
  expect(await editar(atual, 0)).toBe(true);
  expect(await Promise.all([anterior, atual, seguinte, futura].map(valorConsolidado))).toEqual([300, 0, 0, 400]);
  const estado = await ler(atual);
  expect(estado.revisao).toBe(2);
  expect(estado.lancamentos).toMatchObject([
    { valor: 300, vigente: false }, { valor: 200.15, vigente: false }, { valor: 0, vigente: true },
  ]);
  const eventos = estado.auditoria.filter(e => e.acao === 'BENEFICIO_SINCRONIZADO');
  expect(eventos.map(e => e.entidadeId)).toEqual(estado.lancamentos.slice(1).map(l => l.id));
});

it('preserva lançamento manual, competência fechada e exceção mensal ao editar pela configuração', async () => {
  const atual = await abrir(2), manual = await abrir(3), fechada = await abrir(4), excecao = await abrir(5);
  const alterado = salvarLancamento(await ler(manual), { funcionarioId, campoId, modo: 'total',
    valor: 125, confirmarSubstituicao: true, versaoEsperada: 0 }, dp);
  expect(await operacional.salvarSeRevisao(manual, 0, alterado.estado)).toBe(true);
  expect(await operacional.salvarSeRevisao(fechada, 0, fecharCompetencia(await ler(fechada), dp, 0, false)))
    .toBe(true);
  expect(await editar(excecao, 80, definirExcecaoMensal)).toBe(true);
  await configurar(2, 150);
  expect(await Promise.all([atual, manual, fechada, excecao].map(valorConsolidado))).toEqual([150, 125, 300, 80]);
  expect(await valorConsolidado(await abrir(6))).toBe(150);
});

it.each(['base', 'excecao'])('grava %s em massa em uma única revisão por mês afetado', async acao => {
  await configurar(1, 400, segundoId);
  const atual = await abrir(2), seguinte = await abrir(3);
  const resposta = await api.request('/api/beneficios/' + atual + '/valores-em-massa', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ funcionariosIds, campoId, acao, valor: 100, versaoEsperada: 2 }),
  });
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toMatchObject({ salvos: 2 });
  const mes = await ler(atual), proximo = await ler(seguinte);
  expect(mes.revisao).toBe(1);
  expect(mes.lancamentos.filter(l => l.vigente).map(l => l.valor)).toEqual([100, 100]);
  expect(proximo.revisao).toBe(acao === 'base' ? 1 : 0);
  expect(proximo.lancamentos.filter(l => l.vigente).map(l => l.valor).sort())
    .toEqual(acao === 'base' ? [100, 100] : [300, 400]);
});

function salvarViaApi(id: string, versaoEsperada: number, revisaoCompetencia: number) {
  return api.request('/api/beneficios/' + id + '/base', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ funcionarioId, campoId, valor: 100, versaoEsperada, revisaoCompetencia }),
  });
}

it('recusa uma revisão desatualizada mesmo com a versão correta do catálogo', async () => {
  const id = await abrir(2);
  expect(await editar(id, 200)).toBe(true);
  expect((await salvarViaApi(id, 2, 0)).status).toBe(409);
  expect((await beneficios.carregar()).bases).toHaveLength(2);
  expect(await valorConsolidado(id)).toBe(200);
});

it('reverte base, cópia e revisão se a gravação da auditoria falhar', async () => {
  const id = await abrir(2);
  const antes = await ler(id);
  await memoria.exec(`ALTER TABLE auditoria ADD CONSTRAINT falha_simulada
    CHECK (acao <> 'BENEFICIO_SINCRONIZADO')`);
  try {
    const resposta = await salvarViaApi(id, 1, 0);
    expect(resposta.status).toBe(500);
    expect(await resposta.json()).toEqual({ erro: 'Não foi possível concluir a operação de benefício.' });
    expect(await ler(id)).toEqual(antes);
    expect((await beneficios.carregar()).bases).toHaveLength(1);
  } finally {
    await memoria.exec('ALTER TABLE auditoria DROP CONSTRAINT falha_simulada');
  }
});
