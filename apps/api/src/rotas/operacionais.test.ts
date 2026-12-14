import { describe, expect, it } from 'vitest';
import type { CampoDinamico, CatalogoEncargos, Funcionario } from '@odontofolha/contracts';
import { abrirCompetencia } from '../dominio/competencias';
import { criarRotasOperacionais, type SessaoOperacional } from './operacionais';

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
function ambiente(sessao: SessaoOperacional | null = null, conflito = false,
  encargos: CatalogoEncargos = { versao: 0, regras: [], principais: [] }) {
  let estado = abrirCompetencia({ competencia, funcionarios: [f], campos: [c],
    vinculos: [{ funcionarioId: 'v1', campoId: 'c1' }],
    gruposComissao: [{ grupoId: 'g1', responsavel: 'ADM', centroCustoId: centroAdmId }] });
  const app = criarRotasOperacionais({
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
    obterEncargos: async () => encargos,
    listarCompetencias: async () => [{ id: '1', ano: 2026, mes: 10, revisao: estado.revisao,
      fechadaEm: estado.fechadaEm, fechadaComPendencias: estado.fechadaComPendencias }],
    abrirNovaCompetencia: async (ano, mes) => ({ id: 'nova', ano, mes, revisao: 0 }),
  });
  return { app, consultar: () => estado };
}
const dp = { usuarioId: 'dp-exemplo', perfil: 'DP' as const, centrosCustoIds: [] };
const adm = { usuarioId: 'adm-exemplo', perfil: 'CENTRO_CUSTO' as const,
  centrosCustoIds: [centroAdmId] };
const central = { usuarioId: 'central-exemplo', perfil: 'CENTRO_CUSTO' as const,
  centrosCustoIds: ['centro-central'] };
describe('Rotas operacionais protegidas, sem banco real', () => {
  it('inclui encargos parciais no custo e recalcula após preencher a base pendente', async () => {
    const a = ambiente(dp, false, { versao: 4,
      principais: ['1', '2'].map(numero => ({ id: 'p' + numero, grupoId: 'g' + numero,
        campoId: 'c' + numero, inicio: competencia, revisao: Number(numero) })),
      regras: [{ id: 'r1', encargoId: 'e1', nome: 'Encargo fictício', percentual: 10,
        ativo: true, inicio: competencia, revisao: 3,
        bases: [{ tipo: 'grupo', grupoId: 'g1' }, { tipo: 'grupo', grupoId: 'g2' }] },
      { id: 'r2', encargoId: 'e2', nome: 'Dependente fictício', percentual: 50,
        ativo: true, inicio: competencia, revisao: 4, bases: [{ tipo: 'encargo', encargoId: 'e1' }] }] });
    a.consultar().campos.push({ ...c, id: 'c2', grupoId: 'g2', ordemGlobal: 2 });
    a.consultar().envios.push({ ...a.consultar().envios[0], grupoId: 'g2' });
    a.consultar().vinculos.push({ funcionarioId: 'v1', campoId: 'c2' });
    a.consultar().lancamentos.push({ id: 'valor-ficticio', funcionarioId: 'v1', campoId: 'c1',
      modo: 'total', valor: 80, vigente: true });
    const antes = await (await a.app.request('/api/competencias/1/consolidacao')).json();
    expect(antes.abas[0].funcionarios[0]).toMatchObject({ totalAritmetico: 2080,
      totalEncargos: 12, custoFuncionario: 2092, custoParcial: true,
      encargos: { e1: { valor: 8, situacao: 'pendente' }, e2: { valor: 4, situacao: 'pendente' } } });
    const salvo = await a.app.request('/api/competencias/1/lancamentos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcionarioId: 'v1', campoId: 'c2', valor: 20,
        modo: 'total', versaoEsperada: 0 }),
    });
    expect(salvo.status).toBe(200);
    const depois = await (await a.app.request('/api/competencias/1/consolidacao')).json();
    expect(depois.abas[0].funcionarios[0]).toMatchObject({ totalAritmetico: 2100,
      totalEncargos: 15, custoFuncionario: 2115, custoParcial: false,
      encargos: { e1: { valor: 10, situacao: 'preenchido' }, e2: { valor: 5, situacao: 'preenchido' } } });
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
