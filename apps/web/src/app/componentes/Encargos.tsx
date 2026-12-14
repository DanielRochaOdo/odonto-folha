'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PencilSquareIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { campoPrincipalEncargo, competenciaEncargo, mesEncargoAtual, requisicaoEncargos, vigentesEncargos,
  type BaseEncargo, type CampoEncargo, type CatalogoEncargos, type GrupoEncargo, type RegraEncargo } from '../encargos';

type Formulario = { id: string; nome: string; percentual: string; mes: string; ativo: boolean;
  bases: BaseEncargo[]; versaoEsperada: number; editando: boolean };
const chaveBase = (base: BaseEncargo) => base.tipo === 'grupo' ? 'grupo:' + base.grupoId : 'encargo:' + base.encargoId;
const formatarPercentual = (valor: number) => valor.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) + '%';

export default function Encargos({ grupos, campos, aoSincronizar }: {
  grupos: GrupoEncargo[]; campos: CampoEncargo[]; aoSincronizar: () => Promise<void>;
}) {
  const [catalogo, setCatalogo] = useState<CatalogoEncargos | null>(null);
  const [mes, setMes] = useState(mesEncargoAtual), [pesquisa, setPesquisa] = useState('');
  const [erro, setErro] = useState(''), [aviso, setAviso] = useState('');
  const [formulario, setFormulario] = useState<Formulario | null>(null);
  const [passo, setPasso] = useState(0), [salvando, setSalvando] = useState(false);
  const [erroModal, setErroModal] = useState('');
  const ocupado = useRef(false), dialogo = useRef<HTMLDialogElement>(null), tituloPasso = useRef<HTMLHeadingElement>(null);
  const botaoAnterior = useRef<HTMLElement | null>(null);
  const aberto = formulario !== null;
  useEffect(() => {
    let ativo = true;
    requisicaoEncargos<CatalogoEncargos>('catalogo').then(dados => { if (ativo) setCatalogo(dados); })
      .catch(e => { if (ativo) setErro(e.message); });
    return () => { ativo = false; };
  }, []);
  useEffect(() => {
    if (!aberto) return;
    const elemento = dialogo.current;
    elemento?.showModal();
    return () => { elemento?.close(); botaoAnterior.current?.focus(); };
  }, [aberto]);
  useEffect(() => { if (aberto) tituloPasso.current?.focus(); }, [passo, aberto]);
  const vigentes = catalogo ? [...vigentesEncargos(catalogo.regras, mes, regra => regra.encargoId).values()] : [];
  const regrasBase = catalogo && formulario ? [...vigentesEncargos(catalogo.regras, formulario.mes, regra => regra.encargoId).values()]
    .filter(regra => regra.ativo && regra.encargoId !== formulario.id) : [];
  function nomeBase(base: BaseEncargo) {
    return base.tipo === 'grupo' ? grupos.find(grupo => grupo.id === base.grupoId)?.nome ?? 'Cadastro indisponível'
      : (catalogo ? vigentesEncargos(catalogo.regras, formulario?.mes ?? mes, regra => regra.encargoId)
        .get(base.encargoId)?.nome : undefined) ?? 'Encargo indisponível';
  }
  function abrir(regra?: RegraEncargo) {
    if (!catalogo) return;
    botaoAnterior.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFormulario({ id: regra?.encargoId ?? crypto.randomUUID(), nome: regra?.nome ?? '',
      percentual: String(regra?.percentual ?? ''), mes, ativo: regra?.ativo ?? true,
      bases: regra ? [...regra.bases] : [], versaoEsperada: catalogo.versao, editando: !!regra });
    setPasso(0); setErroModal('');
  }
  function alternarBase(base: BaseEncargo) {
    setFormulario(atual => atual ? { ...atual, bases: atual.bases.some(item => chaveBase(item) === chaveBase(base))
      ? atual.bases.filter(item => chaveBase(item) !== chaveBase(base)) : [...atual.bases, base] } : atual);
  }
  async function avancar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault(); if (!formulario || ocupado.current) return;
    setErroModal('');
    if (passo === 1 && !formulario.bases.length) { setErroModal('Selecione pelo menos um vínculo para a base.'); return; }
    if (passo < 2) { setPasso(passo + 1); return; }
    ocupado.current = true; setSalvando(true);
    try {
      await requisicaoEncargos('regras', { id: formulario.id, nome: formulario.nome,
        percentual: Number(formulario.percentual), inicio: competenciaEncargo(formulario.mes),
        ativo: formulario.ativo, bases: formulario.bases, versaoEsperada: formulario.versaoEsperada });
      setMes(formulario.mes); setFormulario(null); setAviso('Encargo salvo.'); setErro('');
      try { setCatalogo(await requisicaoEncargos<CatalogoEncargos>('catalogo')); await aoSincronizar(); }
      catch { setErro('O encargo foi salvo. Atualize a tela para conferir os dados.'); }
    } catch (e) { setErroModal(e instanceof Error ? e.message : 'Não foi possível salvar o encargo.'); }
    finally { ocupado.current = false; setSalvando(false); }
  }
  const titulos = ['Identificação e percentual', 'Composição da base', 'Revisar encargo'];
  return <>
    <div className="config-linha-acoes"><div><h3>Encargos</h3>
      <p>Calcule percentuais sobre os valores principais e acompanhe o custo por funcionário.</p></div>
      <button type="button" className="acao-principal" aria-haspopup="dialog" disabled={!catalogo}
        onClick={() => abrir()}>+ Criar encargo</button></div>
    <div className="config-campos-form encargos-filtros">
      <label>Competência de consulta<input type="month" min="2000-01" max="2200-12" required
        value={mes} onChange={evento => setMes(evento.target.value)} /></label>
      <label>Pesquisar encargo<input type="search" value={pesquisa} placeholder="Nome do encargo"
        onChange={evento => setPesquisa(evento.target.value)} /></label>
    </div>
    {erro && <p role="alert" className="erro">{erro}</p>}
    {aviso && <p role="status" className="feedback">{aviso}</p>}
    {!catalogo && !erro && <p role="status">Carregando encargos…</p>}
    {catalogo && vigentes.length === 0 && <div className="config-vazio"><strong>Nenhum encargo nessa competência.</strong>
      <p>Crie um encargo ou selecione a competência de sua vigência.</p></div>}
    <div className="encargos-lista">{vigentes.filter(regra => regra.nome.toLocaleLowerCase('pt-BR')
      .includes(pesquisa.toLocaleLowerCase('pt-BR'))).map(regra => <article className="encargo-cartao" key={regra.encargoId}>
      <div><h4>{regra.nome}</h4><strong>{formatarPercentual(regra.percentual)}</strong>
        <span className="encargo-status">{regra.ativo ? 'Ativo' : 'Inativo'}</span></div>
      <p>Base: {regra.bases.map(nomeBase).join(' + ')}</p>
      <small>Vigente desde {String(regra.inicio.mes).padStart(2, '0')}/{regra.inicio.ano}</small>
      <button className="botao-secundario" type="button" aria-label={'Editar encargo ' + regra.nome}
        onClick={() => abrir(regra)}><PencilSquareIcon className="icone-inline" aria-hidden="true" /> Editar</button>
    </article>)}</div>
    {formulario && <dialog ref={dialogo} className="config-modal encargos-modal" aria-labelledby="encargo-titulo"
      aria-describedby="encargo-descricao" onCancel={evento => { evento.preventDefault(); if (!ocupado.current) setFormulario(null); }}>
      <form onSubmit={avancar}>
        <header className="config-modal-topo"><div><h3 id="encargo-titulo">{formulario.editando ? 'Editar encargo' : 'Criar encargo'}</h3>
          <p id="encargo-descricao">Etapa {passo + 1} de 3. As alterações são salvas ao finalizar.</p></div>
          <button className="config-modal-fechar" type="button" aria-label="Fechar encargo" disabled={salvando}
            onClick={() => setFormulario(null)}><XMarkIcon className="icone-inline" aria-hidden="true" /></button></header>
        <ol className="config-progresso">{titulos.map((titulo, indice) =>
          <li key={titulo} className={indice === passo ? 'atual' : ''} aria-current={indice === passo ? 'step' : undefined}>{titulo}</li>)}</ol>
        <div className="config-modal-corpo">
          <h4 ref={tituloPasso} tabIndex={-1}>{titulos[passo]}</h4>
          {passo === 0 && <div className="config-campos-form">
            <label>Nome do encargo<input required maxLength={160} value={formulario.nome} disabled={salvando}
              onChange={evento => setFormulario({ ...formulario, nome: evento.target.value })} /></label>
            <label>Percentual (%)<input type="number" min="0" max="99999999.9999" step="0.0001" required
              value={formulario.percentual} onChange={evento => setFormulario({ ...formulario, percentual: evento.target.value })} /></label>
            <label>A partir da competência<input type="month" required min="2000-01" max="2200-12" value={formulario.mes}
              onChange={evento => setFormulario({ ...formulario, mes: evento.target.value })} /></label>
            {formulario.editando && <label><input type="checkbox" checked={formulario.ativo}
              onChange={evento => setFormulario({ ...formulario, ativo: evento.target.checked })} /> Encargo ativo a partir da vigência</label>}
          </div>}
          {passo === 1 && <>
            <p>Selecione os cadastros. Cada vínculo usa somente seu valor principal. Os valores são calculados por funcionário.</p>
            {(['BENEFICIO', 'COMISSAO'] as const).map(origem => <fieldset key={origem} className="encargos-vinculos">
              <legend>{origem === 'BENEFICIO' ? 'Benefícios' : 'Comissões'}</legend>
              {grupos.filter(grupo => grupo.origem === origem && grupo.ativo).map(grupo => {
                const principal = catalogo && campoPrincipalEncargo(grupo.id, campos, catalogo, formulario.mes);
                const base: BaseEncargo = { tipo: 'grupo', grupoId: grupo.id };
                return <label key={grupo.id}><input type="checkbox" disabled={!principal && formulario.ativo}
                  checked={formulario.bases.some(item => chaveBase(item) === chaveBase(base))} onChange={() => alternarBase(base)} />
                  <span>{grupo.nome}<small>{principal ? 'Principal: ' + principal.nome
                    : 'Defina o campo principal no cadastro para esta vigência.'}</small></span></label>;
              })}
              {!grupos.some(grupo => grupo.origem === origem && grupo.ativo) && <p>Nenhum cadastro ativo.</p>}
            </fieldset>)}
            <fieldset className="encargos-vinculos"><legend>Outros encargos</legend>
              {regrasBase.map(regra => { const base: BaseEncargo = { tipo: 'encargo', encargoId: regra.encargoId };
                return <label key={regra.encargoId}><input type="checkbox"
                  checked={formulario.bases.some(item => chaveBase(item) === chaveBase(base))} onChange={() => alternarBase(base)} />
                  <span>{regra.nome}<small>{formatarPercentual(regra.percentual)} · valor calculado</small></span></label>; })}
              {!regrasBase.length && <p>Nenhum outro encargo ativo nessa vigência.</p>}
            </fieldset>
          </>}
          {passo === 2 && <div className="encargo-revisao">
            <dl><div><dt>Nome</dt><dd>{formulario.nome}</dd></div>
              <div><dt>Percentual</dt><dd>{formatarPercentual(Number(formulario.percentual))}</dd></div>
              <div><dt>Vigência</dt><dd>{formulario.mes.slice(5, 7)}/{formulario.mes.slice(0, 4)}</dd></div>
              <div><dt>Situação</dt><dd>{formulario.ativo ? 'Ativo' : 'Inativo'}</dd></div></dl>
            <p><strong>Base:</strong> {formulario.bases.map(nomeBase).join(' + ')}</p>
            <p>Encargo = soma dos valores principais vinculados × {formatarPercentual(Number(formulario.percentual))}.</p>
            <p>Custo funcionário = Total aritmético + soma dos encargos.</p>
          </div>}
          {erroModal && <p role="alert" className="erro">{erroModal}</p>}
        </div>
        <footer className="config-modal-acoes">
          <button className="botao-secundario" type="button" disabled={salvando} onClick={() => setFormulario(null)}>Cancelar</button>
          {passo > 0 && <button className="botao-secundario" type="button" disabled={salvando}
            onClick={() => { setPasso(passo - 1); setErroModal(''); }}>Voltar</button>}
          <button className="acao-principal" type="submit" disabled={salvando}>
            {salvando ? 'Salvando…' : passo === 2 ? 'Finalizar' : 'Próximo'}</button>
        </footer>
      </form>
    </dialog>}
  </>;
}
