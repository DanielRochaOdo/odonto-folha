export type CompetenciaEncargo = { ano: number; mes: number };
export type BaseEncargo = { tipo: 'grupo'; grupoId: string } | { tipo: 'encargo'; encargoId: string };
export type RegraEncargo = { id: string; encargoId: string; nome: string; percentual: number;
  inicio: CompetenciaEncargo; ativo: boolean; revisao: number; bases: BaseEncargo[] };
export type PrincipalGrupo = { id: string; grupoId: string; campoId: string;
  inicio: CompetenciaEncargo; revisao: number };
export type CatalogoEncargos = { versao: number; regras: RegraEncargo[]; principais: PrincipalGrupo[] };
export type GrupoEncargo = { id: string; nome: string; origem: 'BENEFICIO' | 'COMISSAO'; ativo: boolean };
export type CampoEncargo = { id: string; grupoId: string; nome: string; tipo: string;
  ativo: boolean; anoCriacao: number; mesCriacao: number };
export const mesEncargoAtual = () => {
  const data = new Date();
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;
};
export const competenciaEncargo = (mes: string): CompetenciaEncargo => ({
  ano: Number(mes.slice(0, 4)), mes: Number(mes.slice(5, 7)),
});
export function vigentesEncargos<T extends { inicio: CompetenciaEncargo; revisao: number }>(
  itens: T[], mes: string, chave: (item: T) => string,
) {
  const competencia = competenciaEncargo(mes), limite = competencia.ano * 12 + competencia.mes;
  const resultado = new Map<string, T>();
  for (const item of itens) {
    const inicio = item.inicio.ano * 12 + item.inicio.mes;
    if (inicio > limite) continue;
    const anterior = resultado.get(chave(item));
    const mesAnterior = anterior ? anterior.inicio.ano * 12 + anterior.inicio.mes : -1;
    if (!anterior || inicio > mesAnterior || (inicio === mesAnterior && item.revisao > anterior.revisao))
      resultado.set(chave(item), item);
  }
  return resultado;
}
export function campoPrincipalEncargo(grupoId: string, campos: CampoEncargo[], catalogo: CatalogoEncargos, mes: string) {
  const principal = vigentesEncargos(catalogo.principais, mes, item => item.grupoId).get(grupoId);
  const inicio = competenciaEncargo(mes);
  const disponiveis = campos.filter(campo => campo.grupoId === grupoId && campo.ativo && campo.tipo === 'moeda' &&
    campo.anoCriacao * 12 + campo.mesCriacao <= inicio.ano * 12 + inicio.mes);
  return principal ? disponiveis.find(campo => campo.id === principal.campoId)
    : disponiveis.length === 1 ? disponiveis[0] : undefined;
}
export async function requisicaoEncargos<T>(caminho: string, dados?: object): Promise<T> {
  const resposta = await fetch('/api/encargos/' + caminho, {
    credentials: 'include', cache: 'no-store',
    ...(dados ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) } : {}),
  });
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new Error(corpo?.erro ?? 'Não foi possível acessar os encargos.');
  if (!corpo) throw new Error('Resposta de encargos inválida.');
  return corpo as T;
}
