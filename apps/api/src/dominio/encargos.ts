import type { BaseEncargo, CatalogoEncargos, Competencia, PrincipalGrupo,
  RegraEncargo } from '@odontofolha/contracts';
import type { CelulaConsolidada, Consolidacao } from './consolidacao';

export class ErroEncargo extends Error {
  constructor(mensagem: string, public readonly status: 400 | 404 | 409 = 400) {
    super(mensagem);
  }
}
export const numeroCompetencia = (competencia: Competencia) => competencia.ano * 12 + competencia.mes;
export const catalogoEncargosVazio = (): CatalogoEncargos => ({ versao: 0, regras: [], principais: [] });

/** A vigência e a revisão preservam as regras dos meses anteriores. */
function selecionarVigentes<T extends { inicio: Competencia; revisao: number }>(
  versoes: T[], competencia: Competencia, chave: (item: T) => string,
): Map<string, T> {
  const resultado = new Map<string, T>();
  for (const versao of versoes) {
    const mes = numeroCompetencia(versao.inicio);
    if (mes > numeroCompetencia(competencia)) continue;
    const anterior = resultado.get(chave(versao));
    if (!anterior || mes > numeroCompetencia(anterior.inicio) ||
      (mes === numeroCompetencia(anterior.inicio) && versao.revisao > anterior.revisao))
      resultado.set(chave(versao), versao);
  }
  return resultado;
}
export function regrasEncargosVigentes(catalogo: CatalogoEncargos, competencia: Competencia) {
  return [...selecionarVigentes(catalogo.regras, competencia, regra => regra.encargoId).values()];
}
export function principaisVigentes(principais: PrincipalGrupo[], competencia: Competencia) {
  return selecionarVigentes(principais, competencia, principal => principal.grupoId);
}

/** Ordenação por dependências; nenhuma referência circular ou desativada é aceita. */
export function ordenarEncargos(regras: RegraEncargo[]): RegraEncargo[] {
  const porId = new Map(regras.filter(regra => regra.ativo).map(regra => [regra.encargoId, regra]));
  const visitados = new Set<string>(), visitando = new Set<string>();
  const ordenados: RegraEncargo[] = [];
  function visitar(id: string) {
    if (visitados.has(id)) return;
    if (visitando.has(id)) throw new ErroEncargo('Um encargo não pode depender de si mesmo, direta ou indiretamente.');
    const regra = porId.get(id);
    if (!regra) throw new ErroEncargo('Um encargo da base está ausente ou inativo nessa vigência.');
    visitando.add(id);
    for (const base of regra.bases) if (base.tipo === 'encargo') visitar(base.encargoId);
    visitando.delete(id); visitados.add(id); ordenados.push(regra);
  }
  for (const id of porId.keys()) visitar(id);
  return ordenados;
}

/** Examina também versões futuras, para impedir ciclos que só surgiriam depois. */
export function validarDependenciasEncargos(catalogo: CatalogoEncargos) {
  const meses = new Map(catalogo.regras.map(regra => [numeroCompetencia(regra.inicio), regra.inicio]));
  for (const competencia of meses.values()) ordenarEncargos(regrasEncargosVigentes(catalogo, competencia));
}

export type ColunaEncargo = {
  id: string; nome: string; percentual: number;
  bases: ({ tipo: 'campo'; campoId: string } | { tipo: 'encargo'; encargoId: string })[];
};
export type ResultadoEncargo = {
  /** Pendente pode ter valor parcial; null indica ausência de qualquer base preenchida. */
  situacao: CelulaConsolidada['situacao']; base: number | null; valor: number | null;
};
export type ConsolidacaoComEncargos = Omit<Consolidacao, 'abas'> & {
  encargos: ColunaEncargo[];
  abas: (Omit<Consolidacao['abas'][number], 'funcionarios'> & {
    totalEncargos: number; custoFuncionario: number; custoParcial: boolean;
    totaisEncargos: Record<string, number>;
    funcionarios: (Consolidacao['abas'][number]['funcionarios'][number] & {
      encargos: Record<string, ResultadoEncargo>;
      totalEncargos: number; custoFuncionario: number; custoParcial: boolean;
    })[];
  })[];
};

export function validarVigenciaEncargo(inicio: Competencia,
  competencias: (Competencia & { fechadaEm: Date | string | null })[]) {
  if (competencias.some(competencia => competencia.fechadaEm &&
    numeroCompetencia(competencia) >= numeroCompetencia(inicio)))
    throw new ErroEncargo('Escolha uma vigência posterior à última competência fechada.');
}

function centavos(valor: number): number {
  const resultado = Math.round((valor + Math.sign(valor) * Number.EPSILON) * 100);
  if (!Number.isFinite(valor) || !Number.isSafeInteger(resultado))
    throw new ErroEncargo('Valor monetário fora do limite de cálculo.');
  return resultado;
}
function somarCentavos(valores: number[]): number {
  const soma = valores.reduce((total, valor) => total + valor, 0);
  if (!Number.isSafeInteger(soma)) throw new ErroEncargo('Somatório fora do limite de cálculo.');
  return soma;
}
/** Percentual com quatro casas; arredondamento a centavos, após somar a base. */
export function calcularPercentualEncargo(baseCentavos: number, percentual: number): number {
  const taxa = Math.round(percentual * 10000);
  if (!Number.isSafeInteger(baseCentavos) || !Number.isSafeInteger(taxa) || taxa < 0)
    throw new ErroEncargo('Base ou percentual inválido.');
  const produto = BigInt(baseCentavos) * BigInt(taxa);
  const modulo = produto < 0n ? -produto : produto;
  const resultado = Number((modulo + 500000n) / 1000000n) * (produto < 0n ? -1 : 1);
  if (!Number.isSafeInteger(resultado)) throw new ErroEncargo('Encargo fora do limite de cálculo.');
  return resultado;
}

export function consolidarComEncargos(
  consolidado: Consolidacao, catalogo: CatalogoEncargos,
): ConsolidacaoComEncargos {
  const regras = ordenarEncargos(regrasEncargosVigentes(catalogo, consolidado.competencia));
  const principais = principaisVigentes(catalogo.principais, consolidado.competencia);
  const campos = new Map(consolidado.colunas.map(campo => [campo.id, campo]));
  const resolverBase = (base: BaseEncargo): ColunaEncargo['bases'][number] => {
    if (base.tipo === 'encargo') return base;
    const principal = principais.get(base.grupoId);
    if (!principal) throw new ErroEncargo('Defina o campo principal de todos os benefícios e comissões da base.');
    const campo = campos.get(principal.campoId);
    if (campo && (campo.tipo !== 'moeda' || campo.grupoId !== base.grupoId || campo.campoOrigemDesconto))
      throw new ErroEncargo('O campo principal precisa ser um campo monetário do próprio cadastro.');
    return { tipo: 'campo', campoId: principal.campoId };
  };
  const encargos = regras.map(regra => ({ id: regra.encargoId, nome: regra.nome,
    percentual: regra.percentual, bases: regra.bases.map(resolverBase) }));
  const abas = consolidado.abas.map(aba => {
    const funcionarios = aba.funcionarios.map(linha => {
      const resultados: Record<string, ResultadoEncargo> = {};
      for (const encargo of encargos) {
        const bases = encargo.bases.map(base => base.tipo === 'campo'
          ? linha.celulas[base.campoId] : resultados[base.encargoId]);
        const aplicaveis = bases.filter(base => base && base.situacao !== 'nao_aplicavel');
        const valoresConhecidos = aplicaveis.flatMap(item => typeof item?.valor === 'number' ? [item.valor] : []);
        const parcial = aplicaveis.some(item => item?.situacao === 'pendente' || typeof item?.valor !== 'number');
        if (aplicaveis.length === 0) {
          resultados[encargo.id] = { situacao: 'nao_aplicavel', base: null, valor: null };
        } else if (valoresConhecidos.length === 0) {
          resultados[encargo.id] = { situacao: 'pendente', base: null, valor: null };
        } else {
          const base = somarCentavos(valoresConhecidos.map(centavos));
          resultados[encargo.id] = { situacao: parcial ? 'pendente' : 'preenchido', base: base / 100,
            valor: calcularPercentualEncargo(base, encargo.percentual) / 100 };
        }
      }
      const total = somarCentavos(Object.values(resultados).map(item => centavos(item.valor ?? 0)));
      return { ...linha, encargos: resultados, totalEncargos: total / 100,
        custoFuncionario: somarCentavos([centavos(linha.totalAritmetico), total]) / 100,
        custoParcial: linha.parcial || Object.values(resultados).some(item => item.situacao === 'pendente') };
    });
    return { ...aba, funcionarios,
      totalEncargos: somarCentavos(funcionarios.map(linha => centavos(linha.totalEncargos))) / 100,
      custoFuncionario: somarCentavos(funcionarios.map(linha => centavos(linha.custoFuncionario))) / 100,
      custoParcial: funcionarios.some(linha => linha.custoParcial),
      totaisEncargos: Object.fromEntries(encargos.map(encargo => [encargo.id,
        somarCentavos(funcionarios.map(linha => centavos(linha.encargos[encargo.id]?.valor ?? 0))) / 100])) };
  });
  return { ...consolidado, encargos, abas };
}
