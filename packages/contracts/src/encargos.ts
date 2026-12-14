import { z } from 'zod';
import { competenciaSchema } from './folha';

export const baseEncargoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('grupo'), grupoId: z.uuid() }).strict(),
  z.object({ tipo: z.literal('encargo'), encargoId: z.uuid() }).strict(),
]);
export const percentualEncargoSchema = z.number().finite().min(0).max(99999999.9999)
  .refine(valor => Math.abs(valor * 10000 - Math.round(valor * 10000)) < 0.0001,
    'Use até quatro casas decimais no percentual.');
export const salvarEncargoSchema = z.object({
  id: z.uuid(), nome: z.string().trim().min(1).max(160),
  percentual: percentualEncargoSchema, inicio: competenciaSchema,
  ativo: z.boolean(), bases: z.array(baseEncargoSchema).min(1).max(100),
  versaoEsperada: z.number().int().nonnegative(),
}).strict().refine(dados => new Set(dados.bases.map(base =>
  base.tipo === 'grupo' ? `grupo:${base.grupoId}` : `encargo:${base.encargoId}`)).size === dados.bases.length,
'Selecione cada benefício, comissão ou encargo uma única vez.');
export const salvarPrincipalSchema = z.object({
  grupoId: z.uuid(), campoId: z.uuid(), inicio: competenciaSchema,
  versaoEsperada: z.number().int().nonnegative(),
}).strict();

export type BaseEncargo = z.infer<typeof baseEncargoSchema>;
export type SalvarEncargo = z.infer<typeof salvarEncargoSchema>;
export type SalvarPrincipal = z.infer<typeof salvarPrincipalSchema>;
export type RegraEncargo = Omit<SalvarEncargo, 'id' | 'versaoEsperada'> & {
  id: string; encargoId: string; revisao: number;
};
export type PrincipalGrupo = Omit<SalvarPrincipal, 'versaoEsperada'> & {
  id: string; revisao: number;
};
export type CatalogoEncargos = {
  versao: number; regras: RegraEncargo[]; principais: PrincipalGrupo[];
};
