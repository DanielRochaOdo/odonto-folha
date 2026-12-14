'use client';

import { ChevronRightIcon } from '@heroicons/react/24/outline';
import type { Consolidacao, Linha } from '../consolidacao';
import { rotulosPreenchimentoBeneficio, type PreenchimentoBeneficio } from '../consolidacao';

const dinheiro = (valor: number) => new Intl.NumberFormat('pt-BR',
  { style: 'currency', currency: 'BRL' }).format(valor);

type Props = {
  linha: Linha; nomes: Consolidacao['nomes']; bloqueado: boolean;
  selecionado: boolean; aoSelecionar: (selecionado: boolean) => void; aoAbrir: () => void;
  beneficio?: PreenchimentoBeneficio & { nome: string };
};

export default function CartaoFuncionarioConsolidado({ linha, nomes, bloqueado,
  selecionado, beneficio, aoSelecionar, aoAbrir }: Props) {
  const { funcionario } = linha;
  return <article className={`cartao-resumo-consolidado${selecionado ? ' selecionado' : ''}`}>
    <button type="button" className="cartao-resumo-abrir" aria-haspopup="dialog"
      aria-describedby={beneficio ? `preenchimento-beneficio-${funcionario.id}` : undefined}
      aria-label={`Ver detalhes de ${funcionario.nome}`} onClick={aoAbrir}>
      <strong className="nome-resumo-consolidado" title={funcionario.nome}>{funcionario.nome}</strong>
      <span className="empresa-resumo-consolidado" title={nomes.empresas[funcionario.empresaContratanteId]}>
        {nomes.empresas[funcionario.empresaContratanteId] ?? 'Empresa não identificada'}
      </span>
      <span className="setor-resumo-consolidado" title={nomes.setores[funcionario.setorLotacaoId]}>
        {nomes.setores[funcionario.setorLotacaoId] ?? 'Setor não identificado'}
      </span>
      {beneficio && <span className="preenchimento-beneficio-cartao"
        id={`preenchimento-beneficio-${funcionario.id}`}>
        <span>{beneficio.nome}</span>
        <strong>{rotulosPreenchimentoBeneficio[beneficio.situacao]}</strong>
        {beneficio.aplicaveis > 0 && <span>
          {beneficio.preenchidos} de {beneficio.aplicaveis} campo(s) preenchido(s)
        </span>}
      </span>}
      <span className="rodape-resumo-consolidado">
        <span><span className="rotulo-total-resumo">Total aritmético</span>
          <strong>{dinheiro(linha.totalAritmetico)}</strong></span>
        <span><span className="rotulo-total-resumo">Custo funcionário</span>
          <strong>{dinheiro(linha.custoFuncionario)}</strong></span>
        {linha.custoParcial && <span className="status-resumo-consolidado">Parcial</span>}
        <ChevronRightIcon className="icone-inline" aria-hidden="true" />
      </span>
    </button>
    <label className="selecao-resumo-consolidado">
      <input type="checkbox" aria-label={`Selecionar ${funcionario.nome} para edição em massa`}
        checked={selecionado} disabled={bloqueado}
        onChange={evento => aoSelecionar(evento.target.checked)} />
    </label>
  </article>;
}
