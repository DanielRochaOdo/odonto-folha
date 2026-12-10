'use client';

import { useEffect, useRef, useState } from 'react';
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type { Consolidacao, Funcionario } from '../consolidacao';

type Grupo = { id: string; nome: string; origem: 'BENEFICIO' | 'COMISSAO'; ativo: boolean };
type Catalogo = { grupos: Grupo[]; funcionariosPorGrupo: Record<string, string[]> };
type Props = { funcionario: Funcionario; competenciaId: string; consolidado: Consolidacao;
  aoFechar: () => void; aoAtualizar: () => Promise<void> };

async function lerCatalogo(signal?: AbortSignal): Promise<Catalogo> {
  const resposta = await fetch('/api/configuracao/campos', { credentials: 'include', cache: 'no-store', signal });
  if (!resposta.ok) throw new Error('Não foi possível carregar os benefícios e comissões.');
  return resposta.json() as Promise<Catalogo>;
}

export default function EditorVinculosFuncionario({ funcionario, competenciaId,
  consolidado, aoFechar, aoAtualizar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const operacao = useRef(false);
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [busca, setBusca] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [feedback, setFeedback] = useState('');
  const [desatualizado, setDesatualizado] = useState(false);
  const camposIds = new Set(consolidado.vinculos.filter(v => v.funcionarioId === funcionario.id).map(v => v.campoId));
  const gruposNaCompetencia = new Set(consolidado.colunas.filter(c => camposIds.has(c.id)).map(c => c.grupoId));
  const termo = busca.trim().toLocaleLowerCase('pt-BR');
  const grupos = catalogo?.grupos.filter(g => (g.ativo || gruposNaCompetencia.has(g.id) ||
    catalogo.funcionariosPorGrupo[g.id]?.includes(funcionario.id)) && g.nome.toLocaleLowerCase('pt-BR').includes(termo)) ?? [];

  useEffect(() => {
    const controle = new AbortController();
    const gatilho = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const elemento = dialogo.current;
    elemento?.showModal();
    void lerCatalogo(controle.signal).then(setCatalogo).catch(e => {
      if (!controle.signal.aborted) setErro(e instanceof Error ? e.message : 'Não foi possível carregar a lista.');
    });
    return () => { controle.abort(); elemento?.close(); gatilho?.focus(); };
  }, []);

  async function atualizar() {
    if (operacao.current) return;
    operacao.current = true; setOcupado(true); setErro('');
    try {
      await aoAtualizar();
      setCatalogo(await lerCatalogo()); setDesatualizado(false);
    } catch { setErro('Não foi possível atualizar. Tente novamente.'); setDesatualizado(true); }
    finally { operacao.current = false; setOcupado(false); }
  }

  async function alterar(grupo: Grupo, vinculado: boolean) {
    if (operacao.current || desatualizado || consolidado.fechadaEm) return;
    operacao.current = true; setOcupado(true); setErro(''); setFeedback('Salvando...');
    let salvo = false;
    try {
      const resposta = await fetch(`/api/configuracao/funcionarios/${encodeURIComponent(funcionario.id)}/grupos/${encodeURIComponent(grupo.id)}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ competenciaId, vinculado, versaoEsperada: consolidado.revisao }),
      });
      if (!resposta.ok) {
        const corpo = await resposta.json().catch(() => null) as { erro?: string } | null;
        throw new Error(corpo?.erro ?? 'Não foi possível alterar o vínculo.');
      }
      const resultado = await resposta.json() as { camposAplicaveis: number };
      salvo = true;
      await aoAtualizar();
      setCatalogo(await lerCatalogo());
      setFeedback(vinculado
        ? resultado.camposAplicaveis ? `${grupo.nome} adicionado ao cadastro e à competência.`
          : `${grupo.nome} adicionado ao cadastro. Não há campos ativos com vigência nesta competência.`
        : `${grupo.nome} removido do cadastro e da competência. Lançamentos anteriores foram preservados.`);
    } catch (e) {
      setDesatualizado(true);
      setFeedback('');
      setErro(salvo ? 'Vínculo salvo. Atualize a lista para conferir o resultado.'
        : `${e instanceof Error ? e.message : 'Não foi possível confirmar a alteração.'} Atualize a lista antes de tentar novamente.`);
    } finally { operacao.current = false; setOcupado(false); }
  }

  return <dialog ref={dialogo} className="config-modal modal-vinculos-consolidado"
    aria-labelledby="titulo-vinculos-consolidado" aria-describedby="ajuda-vinculos-consolidado"
    onCancel={evento => { evento.preventDefault(); if (!operacao.current) aoFechar(); }}>
    <div className="config-modal-topo">
      <div><h3 id="titulo-vinculos-consolidado">Benefícios e comissões</h3><p>{funcionario.nome}</p></div>
      <button type="button" className="config-modal-fechar" disabled={ocupado} onClick={aoFechar} aria-label="Fechar vínculos">
        <XMarkIcon className="icone-inline" aria-hidden="true" />
      </button>
    </div>
    <div className="config-modal-corpo">
      <p id="ajuda-vinculos-consolidado">Cada alteração é salva no cadastro permanente e nesta competência.
        Outras competências existentes e lançamentos históricos são preservados.</p>
      <label className="busca-vinculos-consolidado">Buscar benefício ou comissão
        <input autoFocus type="search" value={busca} onChange={evento => setBusca(evento.target.value)} />
      </label>
      {erro && <p role="alert" className="erro">{erro}</p>}
      <p role="status" className="feedback-vinculos-consolidado">{feedback}</p>
      {(!catalogo || desatualizado) && erro && <button type="button" className="botao-secundario"
        disabled={ocupado} onClick={() => void atualizar()}>Atualizar lista</button>}
      {!catalogo && !erro && <p role="status">Carregando benefícios e comissões...</p>}
      {consolidado.fechadaEm && <p role="status">Competência fechada. Reabra para alterar os vínculos.</p>}
      {(['BENEFICIO', 'COMISSAO'] as const).map(origem => {
        const itens = grupos.filter(grupo => grupo.origem === origem);
        if (!itens.length) return null;
        return <section className="secao-vinculos-consolidado" key={origem}>
          <h4>{origem === 'BENEFICIO' ? 'Benefícios' : 'Comissões'}</h4>
          <ul>{itens.map(grupo => {
            const permanente = !!catalogo?.funcionariosPorGrupo[grupo.id]?.includes(funcionario.id);
            const mensal = gruposNaCompetencia.has(grupo.id);
            const atribuido = permanente || mensal;
            return <li key={grupo.id}>
              <div><strong>{grupo.nome}{!grupo.ativo ? ' (inativo)' : ''}</strong>
                <span>{permanente && mensal ? 'Cadastro e competência' : permanente ? 'Somente no cadastro'
                  : mensal ? 'Somente nesta competência' : 'Não atribuído'}</span></div>
              <div className="acoes-vinculo-consolidado">
                {grupo.ativo && (!permanente || !mensal) && <button type="button" className="botao-secundario"
                  aria-label={`Adicionar ${grupo.nome} a ${funcionario.nome}`}
                  disabled={ocupado || desatualizado || !!consolidado.fechadaEm} onClick={() => void alterar(grupo, true)}>
                  <PlusIcon className="icone-inline" aria-hidden="true" />Adicionar
                </button>}
                {atribuido && <button type="button" className="botao-secundario"
                  aria-label={`Remover ${grupo.nome} de ${funcionario.nome}`}
                  disabled={ocupado || desatualizado || !!consolidado.fechadaEm} onClick={() => void alterar(grupo, false)}>
                  <XMarkIcon className="icone-inline" aria-hidden="true" />Remover
                </button>}
              </div>
            </li>;
          })}</ul>
        </section>;
      })}
      {catalogo && !grupos.length && <p>Nenhum benefício ou comissão encontrado.</p>}
    </div>
    <div className="config-modal-acoes"><button type="button" className="botao-secundario"
      disabled={ocupado} onClick={aoFechar}>Concluir</button></div>
  </dialog>;
}
