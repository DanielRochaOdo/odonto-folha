export type CampoDinamico = {
  id: string; grupoId: string; grupoNome: string; nome: string;
  origem: 'BENEFICIO' | 'COMISSAO';
  tipo: 'moeda' | 'percentual' | 'data' | 'horario';
  classificacao: 'provento' | 'desconto' | 'informativo';
  ordemGlobal: number;
  campoOrigemDesconto?: string;
};
export type Celula = {
  situacao: 'preenchido' | 'pendente' | 'nao_aplicavel';
  valor: number | string | null;
  quantidadeParcelas: number;
};
export type Funcionario = {
  id: string; empresaContratanteId: string; empresaLotadoId: string;
  setorLotacaoId: string; cpf: string; nome: string; cargo: string;
  admissao: string; salarioContratual: number; ativo: boolean;
};
export type Linha = {
  funcionario: Funcionario; celulas: Record<string, Celula>;
  totalAritmetico: number; parcial: boolean;
  custoFuncionario: number; totalEncargos: number; custoParcial: boolean;
  /** Encargo pendente com valor numérico representa uma soma parcial. */
  encargos: Record<string, { situacao: Celula['situacao']; base: number | null; valor: number | null }>;
};
export type PreenchimentoBeneficio = {
  situacao: Celula['situacao']; preenchidos: number; aplicaveis: number;
};
export const rotulosPreenchimentoBeneficio: Record<Celula['situacao'], string> = {
  preenchido: 'Preenchido', pendente: 'Pendente', nao_aplicavel: 'Não aplicável',
};

export function resumirPreenchimentoBeneficio(
  linha: Linha, campos: CampoDinamico[],
): PreenchimentoBeneficio {
  let preenchidos = 0;
  let aplicaveis = 0;
  for (const campo of campos) {
    // Descontos calculados não são campos de preenchimento do benefício.
    if (campo.campoOrigemDesconto) continue;
    const situacao = linha.celulas[campo.id]?.situacao;
    if (situacao === 'preenchido' || situacao === 'pendente') aplicaveis++;
    if (situacao === 'preenchido') preenchidos++;
  }
  return { preenchidos, aplicaveis, situacao: aplicaveis === 0 ? 'nao_aplicavel'
    : preenchidos === aplicaveis ? 'preenchido' : 'pendente' };
}

export type AbaEmpresa = {
  empresaContratanteId: string; funcionarios: Linha[];
  totalAritmetico: number; totalSalarios: number; parcial: boolean;
  custoFuncionario: number; totalEncargos: number; custoParcial: boolean;
};
export type Consolidacao = {
  competencia: { ano: number; mes: number };
  revisao: number;
  versaoBeneficios: number;
  fechadaEm: string | null;
  fechadaPor: string | null;
  fechadaComPendencias: boolean;
  envios: {
    grupoId: string; responsavel: string; centroCustoId: string | null;
    concluido: boolean; concluidoEm: string | null; concluidoPor: string | null;
  }[];
  colunas: CampoDinamico[];
  encargos: { id: string; nome: string; percentual: number }[];
  vinculos: { funcionarioId: string; campoId: string }[];
  percentuaisDesconto: Record<string, number>;
  abas: AbaEmpresa[];
  nomes: { empresas: Record<string, string>; setores: Record<string, string> };
};
