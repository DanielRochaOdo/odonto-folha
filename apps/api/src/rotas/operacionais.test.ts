import { describe, expect, it, vi } from 'vitest';
import type { CampoDinamico, Funcionario } from '@odontofolha/contracts';
import { abrirCompetencia } from '../dominio/competencias';
import { criarRotasOperacionais, type DependenciasOperacionais, type SessaoOperacional } from './operacionais';

const competencia = { ano: 2026, mes: 10 };
const centroAdmId = 'centro-adm';
const f: Funcionario = {
  id: 'v1', empresaContratanteId: 'e1', empresaLotadoId: 'e1',
  setorLotacaoId: 's1', cpf: '00000000001', nome: 'Pessoa de Teste',
  cargo: 'Auxiliar', admissao: '2026-01-02', salarioContratual: 2000, ativo: true,
};
const c: CampoDinamico = {
  id: 'c1', grupoId: 'g1', grupoNome: 'Atendimento', nome: 'Comissão',
  origem: 'COMISSAO', tipo: 'moeda', classificacao: 'provento',
  ordemGlobal: 1, criadoEm: competencia,
};
function ambiente(sessao: SessaoOperacional | null = null, conflito = false) {
  let estado = abrirCompetencia({ competencia, funcionarios: [f], campos: [c],
    vinculos: [{ funcionarioId: 'v1', campoId: 'c1' }],
    gruposComissao: [{ grupoId: 'g1', responsavel: 'ADM', centroCustoId: centroAdmId }] });
  const deps: DependenciasOperacionais = {
    autenticar: async () => sessao,
    buscarCompetencia: async () => estado,
    reconciliarCamposRetroativos: async () => 0,
    salvarSeRevisao: async (_id, revisao, novo) => {
      if (conflito || estado.revisao !== revisao) return false;
      estado = novo; return true;
    },
    funcionariosAtivos: async () => new Set(['v1']),
    nomesExportacao: async () => ({ empresas: { e1: 'Odontoart Exemplo' }, setores: { s1: 'Atendimento' } }),
    obterBeneficios: async () => ({ versao: 0, bases: [], excecoes: [],
      regrasDesconto: [], percentuaisDesconto: [], auditoria: [] }),
    listarCompetencias: async () => [{ id: '1', ano: 2026, mes: 10, revisao: estado.revisao,
      fechadaEm: estado.fechadaEm, fechadaComPendencias: estado.fechadaComPendencias }],
    abrirNovaCompetencia: async (ano, mes) => ({ id: 'nova', ano, mes, revisao: 0 }),
  };
  const app = criarRotasOperacionais(deps);
  return { app, deps, consultar: () => estado };
}
const dp = { usuarioId: 'dp-exemplo', perfil: 'DP' as const, centrosCustoIds: [] };
const adm = { usuarioId: 'adm-exemplo', perfil: 'CENTRO_CUSTO' as const,
  centrosCustoIds: [centroAdmId] };
const central = { usuarioId: 'central-exemplo', perfil: 'CENTRO_CUSTO' as const,
  centrosCustoIds: ['centro-central'] };
describe('Rotas operacionais protegidas, sem banco real', () => {
  it('autentica uma única vez a listagem e continua protegendo a criação', async () => {
    const a = ambiente(dp);
    const autenticar = vi.spyOn(a.deps, 'autenticar');
    expect((await a.app.request('/api/competencias')).status).toBe(200);
    expect(autenticar).toHaveBeenCalledTimes(1);
    autenticar.mockResolvedValue(null);
    expect((await a.app.request('/api/competencias', { method: 'POST' })).status).toBe(401);
    expect(autenticar).toHaveBeenCalledTimes(2);
  });
  it('lê o catálogo uma vez e inicia as consultas independentes sem espera entre elas', async () => {
    const a = ambiente(dp);
    let liberar!: () => void;
    const espera = new Promise<void>(resolve => { liberar = resolve; });
    const obter = a.deps.obterBeneficios;
    const beneficios = vi.spyOn(a.deps, 'obterBeneficios').mockImplementation(async () => {
      await espera;
      return { ...await obter(), versao: 17 };
    });
    const ativos = vi.spyOn(a.deps, 'funcionariosAtivos');
    const nomes = vi.spyOn(a.deps, 'nomesExportacao');
    const buscar = vi.spyOn(a.deps, 'buscarCompetencia');
    const respostaPendente = a.app.request('/api/competencias/1/consolidacao');
    try {
      await vi.waitFor(() => {
        expect(beneficios).toHaveBeenCalledTimes(1);
        expect(ativos).toHaveBeenCalledTimes(1);
        expect(nomes).toHaveBeenCalledTimes(1);
      });
    } finally { liberar(); }
    const resposta = await respostaPendente;
    expect(resposta.status).toBe(200);
    expect((await resposta.json()).versaoBeneficios).toBe(17);
    expect(beneficios).toHaveBeenCalledTimes(1);
    expect(buscar).toHaveBeenCalledWith('1', { somenteLeitura: true });
    expect(resposta.headers.get('Cache-Control')).toBe('no-store');
  });
  it('expõe vínculos atuais separados de lançamentos históricos no Consolidado', async () => {
    const a = ambiente(dp);
    a.consultar().lancamentos.push({ id: 'historico', funcionarioId: 'v1', campoId: 'c1',
      modo: 'total', valor: 100, vigente: true });
    a.consultar().vinculos = [];
    const resposta = await a.app.request('/api/competencias/1/consolidacao');
    const corpo = await resposta.json();
    expect(corpo.vinculos).toEqual([]);
    expect(corpo.abas[0].funcionarios[0].celulas.c1).toMatchObject({ situacao: 'preenchido', valor: 100 });
    expect(corpo.abas[0].funcionarios[0].totalAritmetico).toBe(2100);
  });
  it('nega por padrão todo acesso sem sessão', async () => {
    const a = ambiente();
    expect((await a.app.request('http://localhost/api/competencias')).status).toBe(401);
    const r = await a.app.request('http://localhost/api/competencias/1/consolidacao');
    expect(r.status).toBe(401);
    const x = await a.app.request('http://localhost/api/competencias/1/exportacao.xlsx');
    expect(x.status).toBe(401);
  });
  it('não expõe salário/CPF de pessoas a ADM/CENTRAL', async () => {
    const a = ambiente(adm);
    const r = await a.app.request('http://localhost/api/competencias/1/comissoes/g1');
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).toContain('Pessoa de Teste');
    expect(body).not.toContain('00000000001');
    expect(body).not.toContain('2000');
    expect((await a.app.request('http://localhost/api/competencias/1/consolidacao')).status).toBe(403);
    expect((await a.app.request('http://localhost/api/competencias/1/exportacao.xlsx')).status).toBe(403);
    expect((await ambiente(central).app.request('http://localhost/api/competencias/1/comissoes/g1')).status).toBe(403);
  });
  it('DP abre competência, lista meses e ADM não altera vínculos', async () => {
    const admin = ambiente(dp);
    const lista = await admin.app.request('http://localhost/api/competencias');
    expect(lista.status).toBe(200);
    const nova = await admin.app.request('http://localhost/api/competencias', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ano: 2026, mes: 11 }),
    });
    expect(nova.status).toBe(201);
    const setor = ambiente(adm);
    expect((await setor.app.request('http://localhost/api/competencias')).status).toBe(403);
    const bloqueada = await setor.app.request('http://localhost/api/competencias/1/vinculos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcionarioId: 'v1', campoId: 'c1',
        vinculado: false, versaoEsperada: 0 }),
    });
    expect(bloqueada.status).toBe(403);
  });
  it('ADM lança zero, conclui sua comissão e fica bloqueado', async () => {
    const a = ambiente(adm);
    const caminho = '/api/competencias/1/lancamentos';
    const corpo = JSON.stringify({ funcionarioId: 'v1', campoId: 'c1', valor: 0,
      modo: 'total', versaoEsperada: 0 });
    const r = await a.app.request('http://localhost' + caminho, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo,
    });
    expect(r.status).toBe(200);
    expect(a.consultar().lancamentos[0].valor).toBe(0);
    const fechar = await a.app.request('http://localhost/api/competencias/1/comissoes/g1/concluir', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versaoEsperada: 1 }),
    });
    expect(fechar.status).toBe(200);
    const rejeitada = await a.app.request('http://localhost' + caminho, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcionarioId: 'v1', campoId: 'c1', valor: 1,
        modo: 'parcela', versaoEsperada: 2, confirmarSubstituicao: true }),
    });
    expect(rejeitada.status).toBe(403);
  });
  it('DP exporta XLSX com cabeçalhos adequados e sem chamar banco real', async () => {
    const r = await ambiente(dp).app.request('http://localhost/api/competencias/1/exportacao.xlsx');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toContain('spreadsheetml.sheet');
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  });
  it('recusa revisão concorrente e payload inválido', async () => {
    const a = ambiente(adm, true);
    const caminho = 'http://localhost/api/competencias/1/lancamentos';
    const r = await a.app.request(caminho, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcionarioId: 'v1', campoId: 'c1',
        valor: 10, modo: 'total', versaoEsperada: 0 }),
    });
    expect(r.status).toBe(409);
    const invalido = await a.app.request(caminho, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcionarioId: 'v1', campoId: 'c1', valor: {},
        modo: 'total', versaoEsperada: 0 }),
    });
    expect(invalido.status).toBe(400);
  });
  it('informa setores com pendências, fecha com confirmação e permite reabertura por DP/ADMIN', async () => {
    const a = ambiente(dp);
    const caminho = 'http://localhost/api/competencias/1/fechar';
    const aviso = await a.app.request(caminho, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versaoEsperada: 0 }),
    });
    expect(aviso.status).toBe(409);
    expect(await aviso.json()).toMatchObject({ codigo: 'PENDENCIAS',
      pendencias: [{ responsavel: 'ADM', quantidade: 1 }] });
    const fechamento = await a.app.request(caminho, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versaoEsperada: 0, confirmarPendencias: true }),
    });
    expect(fechamento.status).toBe(200);
    expect(a.consultar()).toMatchObject({ fechadaComPendencias: true, fechadaPor: dp.usuarioId });
    const negada = await ambiente(adm).app.request(
      'http://localhost/api/competencias/1/reabrir', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versaoEsperada: 1 }),
      });
    expect(negada.status).toBe(403);
    const reabertura = await a.app.request('http://localhost/api/competencias/1/reabrir', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versaoEsperada: 1 }),
    });
    expect(reabertura.status).toBe(200);
    expect(a.consultar()).toMatchObject({ fechadaEm: null, fechadaPor: null,
      fechadaComPendencias: false });
  });
});
