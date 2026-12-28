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
};
export type AbaEmpresa = {
  empresaContratanteId: string; funcionarios: Linha[];
  totalAritmetico: number; totalSalarios: number; parcial: boolean;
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
  vinculos: { funcionarioId: string; campoId: string }[];
  percentuaisDesconto: Record<string, number>;
  abas: AbaEmpresa[];
  nomes: { empresas: Record<string, string>; setores: Record<string, string> };
};

/** A gravação da base não garante que ela prevaleça sobre o lançamento do mês. */
export async function conferirSalvamento(
  recarregar: () => Promise<Consolidacao | null>, campo: CampoDinamico,
  funcionariosIds: string[], valor: number | string,
) {
  const dados = await recarregar().catch(() => null);
  if (!dados) throw new Error(
    'O servidor confirmou a gravação, mas não foi possível conferir os valores. Reabra a competência antes de editar novamente.');
  if (campo.origem !== 'BENEFICIO') return;

  const pendentes = new Set(funcionariosIds);
  for (const aba of dados.abas) {
    for (const linha of aba.funcionarios) {
      const id = linha.funcionario.id;
      if (!pendentes.has(id)) continue;
      const celula = linha.celulas[campo.id];
      const aplicado = campo.campoOrigemDesconto
        ? dados.percentuaisDesconto[`${id}:${campo.id}`] : celula?.valor;
      if (celula?.situacao === 'preenchido' && aplicado === valor) pendentes.delete(id);
    }
  }
  if (pendentes.size) throw new Error(
    `O servidor gravou a alteração, mas a consolidação não confirmou o valor de ${pendentes.size} funcionário(s). ` +
    'Confira os lançamentos e as exceções do mês antes de editar novamente.');
}
