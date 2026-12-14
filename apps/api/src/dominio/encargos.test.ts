import { describe, expect, it } from 'vitest';
import type { CampoDinamico, CatalogoEncargos, RegraEncargo } from '@odontofolha/contracts';
import { gerarConsolidacao } from './consolidacao';
import { calcularPercentualEncargo, consolidarComEncargos, validarDependenciasEncargos, validarVigenciaEncargo } from './encargos';

const inicio = { ano: 2026, mes: 12 };
const campos: CampoDinamico[] = [1, 2, 3, 4, 5].map(numero => ({
  id: `campo-${numero}`, grupoId: numero === 5 ? 'grupo-1' : `grupo-${numero}`,
  grupoNome: `BNF${numero}`, nome: numero === 5 ? 'Complemento' : 'Principal',
  origem: numero === 4 ? 'COMISSAO' : 'BENEFICIO', tipo: 'moeda', classificacao: 'provento',
  ordemGlobal: numero, criadoEm: inicio,
}));
const regra: RegraEncargo = {
  id: 'regra-1', encargoId: 'ecg', nome: 'ECG', inicio, percentual: 10, ativo: true, revisao: 1,
  bases: [1, 2, 3, 4].map(numero => ({ tipo: 'grupo', grupoId: `grupo-${numero}` })),
};
const catalogo = (): CatalogoEncargos => ({ versao: 5, regras: [regra],
  principais: [1, 2, 3, 4].map(numero => ({ id: `principal-${numero}`, grupoId: `grupo-${numero}`,
    campoId: `campo-${numero}`, inicio, revisao: numero + 1 })) });
function dados(valores: (number | null | undefined)[] = [100, 100, 100, 100, 50], vinculado = true) {
  return gerarConsolidacao({ competencia: inicio,
    funcionarios: [{ id: 'sintetico', nome: 'Funcionário fictício', cpf: '00000000001', cargo: 'Teste',
      admissao: '2026-01-01', salarioContratual: 2000, ativo: true,
      empresaContratanteId: 'empresa', empresaLotadoId: 'empresa', setorLotacaoId: 'setor' }],
    camposDaCompetencia: campos,
    vinculosDaCompetencia: campos.flatMap((campo, indice) => !vinculado || valores[indice] === undefined ? []
      : [{ funcionarioId: 'sintetico', campoId: campo.id }]),
    lancamentosDaCompetencia: campos.flatMap((campo, indice) => typeof valores[indice] !== 'number' ? []
      : [{ id: `l-${indice}`, funcionarioId: 'sintetico', campoId: campo.id,
        valor: valores[indice], modo: 'total' as const, vigente: true }]),
  });
}
describe('Encargos percentuais e custo por funcionário', () => {
  it('calcula 40 sobre quatro principais de 100 sem incluir complemento nem salário', () => {
    const base = dados();
    const resultado = consolidarComEncargos(base, catalogo());
    const linha = resultado.abas[0].funcionarios[0];
    expect(linha.encargos.ecg).toEqual({ base: 400, valor: 40, situacao: 'preenchido' });
    expect(linha.totalAritmetico).toBe(2450);
    expect(linha.custoFuncionario).toBe(2490);
    expect(resultado.abas[0].totalEncargos).toBe(40);
    expect(base.abas[0].funcionarios[0]).not.toHaveProperty('encargos');
  });
  it('ordena dependências e soma cada encargo uma única vez', () => {
    const c = catalogo();
    c.regras.unshift({ ...regra, id: 'r2', encargoId: 'outro', nome: 'Sobre ECG',
      percentual: 5, bases: [{ tipo: 'encargo', encargoId: 'ecg' }] });
    const resultado = consolidarComEncargos(dados(), c);
    const linha = resultado.abas[0].funcionarios[0];
    expect(linha.encargos.outro).toEqual({ base: 40, valor: 2, situacao: 'preenchido' });
    expect(linha.totalEncargos).toBe(42);
    expect(linha.custoFuncionario).toBe(2492);
  });
  it('soma o encargo parcial ao custo e propaga seu valor e pendência aos dependentes', () => {
    const c = catalogo();
    c.regras.push({ ...regra, id: 'r2', encargoId: 'outro', bases: [{ tipo: 'encargo', encargoId: 'ecg' }] });
    const linha = consolidarComEncargos(dados([100, null, 100, 100, 50]), c).abas[0].funcionarios[0];
    expect(linha.encargos.ecg).toEqual({ situacao: 'pendente', base: 300, valor: 30 });
    expect(linha.encargos.outro).toEqual({ situacao: 'pendente', base: 30, valor: 3 });
    expect(linha.totalEncargos).toBe(33);
    expect(linha.totalAritmetico).toBe(2350);
    expect(linha.custoFuncionario).toBe(2383);
    expect(linha.custoParcial).toBe(true);
  });
  it('mantém resultado vazio quando nenhuma base tem valor, inclusive nos dependentes', () => {
    const c = catalogo();
    c.regras.push({ ...regra, id: 'r2', encargoId: 'outro', bases: [{ tipo: 'encargo', encargoId: 'ecg' }] });
    const linha = consolidarComEncargos(dados([null, null, null, null, 50]), c).abas[0].funcionarios[0];
    expect(linha.encargos.ecg).toEqual({ situacao: 'pendente', base: null, valor: null });
    expect(linha.encargos.outro).toEqual({ situacao: 'pendente', base: null, valor: null });
    expect(linha.totalEncargos).toBe(0);
    expect(linha.custoFuncionario).toBe(2050);
    expect(linha.custoParcial).toBe(true);
  });
  it('preserva zero conhecido em uma base parcial e os totais por empresa', () => {
    const resultado = consolidarComEncargos(dados([0, null, undefined, undefined, 50]), catalogo());
    const aba = resultado.abas[0];
    expect(aba.funcionarios[0].encargos.ecg).toEqual({ situacao: 'pendente', base: 0, valor: 0 });
    expect(aba.totaisEncargos.ecg).toBe(0);
    expect(aba.custoFuncionario).toBe(2050);
    expect(aba.custoParcial).toBe(true);
    const comValor = consolidarComEncargos(dados([100, null, undefined, undefined, 50]), catalogo()).abas[0];
    expect(comValor.totalEncargos).toBe(10);
    expect(comValor.totaisEncargos.ecg).toBe(10);
    expect(comValor.custoFuncionario).toBe(2160);
  });
  it('distingue zero explícito de não aplicável e soma apenas bases aplicáveis', () => {
    expect(consolidarComEncargos(dados([0, 0, 0, 0, 50]), catalogo())
      .abas[0].funcionarios[0].encargos.ecg).toEqual({ base: 0, valor: 0, situacao: 'preenchido' });
    expect(consolidarComEncargos(dados([]), catalogo())
      .abas[0].funcionarios[0].encargos.ecg.situacao).toBe('nao_aplicavel');
    expect(consolidarComEncargos(dados([100, undefined, undefined, undefined, 50]), catalogo())
      .abas[0].funcionarios[0].encargos.ecg.valor).toBe(10);
  });
  it('preserva valor principal já lançado após desvincular o funcionário', () => {
    const base = dados(undefined, false);
    expect(consolidarComEncargos(base, catalogo()).abas[0].funcionarios[0].totalEncargos).toBe(40);
  });
  it('preserva percentual e principal de meses anteriores', () => {
    const c = catalogo(), proximo = { ano: 2027, mes: 1 };
    c.regras.push({ ...regra, id: 'r2', inicio: proximo, percentual: 20, revisao: 6 });
    c.principais.push({ id: 'p2', grupoId: 'grupo-1', campoId: 'campo-5', inicio: proximo, revisao: 7 });
    expect(consolidarComEncargos(dados(), c).abas[0].funcionarios[0].totalEncargos).toBe(40);
    expect(consolidarComEncargos({ ...dados(), competencia: proximo }, c)
      .abas[0].funcionarios[0].totalEncargos).toBe(70);
  });
  it('arredonda a centavos depois da soma e admite precisão de quatro casas na taxa', () => {
    expect(calcularPercentualEncargo(5, 10)).toBe(1);
    expect(calcularPercentualEncargo(100000, 26.8)).toBe(26800);
    expect(calcularPercentualEncargo(100000, 0.1234)).toBe(123);
    expect(calcularPercentualEncargo(-5, 10)).toBe(-1);
  });
  it('rejeita ciclos diretos, indiretos e futuros, além de dependência inativa', () => {
    const c = catalogo();
    c.regras = [{ ...regra, bases: [{ tipo: 'encargo', encargoId: 'ecg' }] }];
    expect(() => validarDependenciasEncargos(c)).toThrow(/depender de si/);
    c.regras = [regra, { ...regra, id: 'r2', encargoId: 'outro', bases: [{ tipo: 'encargo', encargoId: 'ecg' }] },
      { ...regra, id: 'r3', inicio: { ano: 2027, mes: 1 }, revisao: 8,
        bases: [{ tipo: 'encargo', encargoId: 'outro' }] }];
    expect(() => validarDependenciasEncargos(c)).toThrow(/depender de si/);
    c.regras = [{ ...regra, ativo: false }, { ...regra, id: 'r2', encargoId: 'outro',
      bases: [{ tipo: 'encargo', encargoId: 'ecg' }] }];
    expect(() => validarDependenciasEncargos(c)).toThrow(/ausente ou inativo/);
  });
  it('exige principal explícito e não inclui encargos antes da vigência', () => {
    const c = catalogo(); c.principais = [];
    expect(() => consolidarComEncargos(dados(), c)).toThrow(/principal/);
    expect(consolidarComEncargos({ ...dados(), competencia: { ano: 2026, mes: 11 } }, c)
      .abas[0].funcionarios[0].totalEncargos).toBe(0);
  });
  it('impede regras e principais retroativos sobre competências fechadas', () => {
    const fechadas = [{ ano: 2026, mes: 11, fechadaEm: '2026-12-01T00:00:00Z' }];
    expect(() => validarVigenciaEncargo({ ano: 2026, mes: 10 }, fechadas)).toThrow(/posterior/);
    expect(() => validarVigenciaEncargo({ ano: 2026, mes: 11 }, fechadas)).toThrow(/posterior/);
    expect(() => validarVigenciaEncargo(inicio, fechadas)).not.toThrow();
  });
});
