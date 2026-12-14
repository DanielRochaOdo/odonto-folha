# Encargos e custo por funcionário

Implementação autorizada em 14/12/2026. O nome do módulo permanece pendente de decisão.

## Uso

1. Abra Benefícios e comissões. Selecione um benefício ou comissão.
2. Em **Valor principal para encargos**, confira o campo monetário. Se houver mais de um,
   use **Definir campo principal** e informe o campo e a competência inicial.
3. Abra a aba **Encargos** e escolha **Criar encargo**.
4. Informe nome, percentual e vigência. Selecione os benefícios, comissões ou outros encargos.
5. Revise e escolha **Finalizar**. O sistema salva a regra inteira em uma transação.
6. Consulte a competência. **Custo funcionário** aparece ao lado de **Total aritmético**.
   Nos detalhes do funcionário, confira a base e o valor de cada encargo.

O encargo se aplica aos valores disponíveis de cada funcionário naquela competência.
Não há uma segunda lista de funcionários para preencher no cadastro do encargo.
Complementos e descontos automáticos não entram na base do campo principal.

Exemplo: quatro valores principais de R$ 100,00 formam base de R$ 400,00. Um encargo de
10% resulta em R$ 40,00. Um segundo encargo de 5% sobre o primeiro resulta em R$ 2,00.
O custo soma R$ 42,00 ao Total aritmético. Nenhuma alíquota legal é pré-configurada.

## Histórico e consistência

- Regras e campos principais têm versões por competência. Não são atualizados por sobrescrita.
- A vigência de uma mudança deve ser posterior à última competência fechada.
- Ao editar, informar uma nova competência preserva as versões anteriores.
- A taxa aceita até quatro casas decimais. O valor é arredondado a centavos depois da soma.
- Nenhum vínculo aplicável resulta em **Não aplicável**. Zero preenchido gera zero calculado.
- O encargo usa os valores principais já preenchidos, mesmo com outra base pendente.
  Seu valor parcial entra no custo e pode ser base de outro encargo, que também fica parcial.
  Se nenhuma base tiver valor, o resultado permanece vazio. Um campo não aplicável não é pendência.
- A API conserva `situacao: pendente` enquanto faltar alguma base. `valor` e `base` podem
  conter os resultados parciais; `null` indica que ainda não há nenhum valor para calcular.
- Uma dependência circular, ausente ou inativa impede o salvamento da regra.
- Uma revisão concorrente exige atualizar os dados antes de salvar novamente.
- O tipo e a vigência de um campo já indicado como principal são preservados.
- O Excel calcula com as referências preenchidas e inclui encargos parciais no custo.
  As referências vazias continuam na fórmula para recalcular quando forem preenchidas.
  O encargo só permanece vazio quando todas as bases aplicáveis estiverem vazias.

## Impacto operacional

- **Branch:** `feat/encargos-custo-funcionario`, baseada em `feat/filtro-preenchimento-beneficio`.
  A revisão do PR e o merge pertencem ao proprietário.
- **Backend:** cálculo de encargos, regras versionadas, principal, auditoria e integração à
  consolidação/exportação. Requer build e publicação da API para uso em um ambiente publicado.
- **Endpoints:** `GET /api/encargos/catalogo`, `POST /api/encargos/regras` e
  `POST /api/encargos/principais`, autenticados e restritos a DP/ADMIN. Os catálogos são globais,
  como os benefícios e comissões existentes; os resultados seguem as competências e funcionários
  retornados pela consolidação autorizada.
- **Serverless:** nenhuma função independente nova. Os endpoints pertencem à API Hono existente.
- **SQL:** nenhuma função SQL nova. Quatro tabelas novas, com índices e chaves estrangeiras.
- **Migration:** `packages/database/drizzle/0006_encargos_custo_funcionario.sql`, gerada offline
  pelo Drizzle e aplicada apenas em homologação (`db_development`) com autorização do proprietário.
  Nenhuma migration foi aplicada em produção.
- **Correção de valores parciais:** nenhuma migration nova. Em homologação, a vigência do
  encargo existente e de seus campos principais foi antecipada para 10/2026 por novas versões
  auditadas. Os lançamentos e valores dos funcionários não foram alterados.
- **Frontend:** exige build e publicação da web para disponibilizar a nova aba no ambiente publicado.
  Nenhuma dependência nova, variável nova, permissão de banco ou recurso de infraestrutura foi criado.
- **Produção:** permanece pendente de autorização e verificação do ambiente. Atualizar o código
  por Git não executa migration nem publica a aplicação. A migration deve preceder a nova API.

## Validação

`pnpm check` cobre build, lint, tipagem e testes automáticos. Os testes de domínio usam somente
dados fictícios. Há casos para principal, complemento, percentual, vigência, ciclos, dependências,
zero, pendência, autor da sessão, rejeição de acesso e fórmulas do XLSX.

O teste `encargos-postgres.integracao.test.ts` é opt-in. Ele exige autorização, conexão direta
de homologação previamente verificada, `MIGRATION_TARGET=development`,
`TESTAR_ENCARGOS_HOMOLOGACAO=1` e `ENCARGOS_HOST_VERIFICADO` correspondente ao destino.
O teste usa registros fictícios e uma transação externa revertida, incluindo verificações
posteriores de ausência dos registros. Não executar contra produção.

O teste real de persistência e rollback foi executado com sucesso em homologação em 14/12/2026.

Em 14/12/2026, após a correção dos valores parciais, `pnpm check` passou: build, lint,
tipagem, 107 testes da API e dois testes de contratos executados. O teste de integração
fica desativado no gate normal; sua execução separada ocorreu antes desta correção.
O lint mantém o aviso anterior de dependência de
`atualizarConsolidacao` em `page.tsx`; não há erro de lint.

A conferência com Playwright usou a interface local e uma API simulada, apenas com dados
fictícios. Foram verificados criação, vínculos, encargo dependente, volta entre etapas,
salvamento do campo principal, Escape, retorno do foco, detalhes do funcionário e custo.
Também houve conferência visual em desktop claro e celular escuro. O exemplo exibiu
Total aritmético de R$ 2.450,00, encargos de R$ 40,00 e R$ 2,00 e custo de R$ 2.492,00.
O script de testes de UI do projeto ainda é um marcador; esta conferência foi separada.

A correção dos valores parciais teve regressões verificadas no domínio, na API e no XLSX.
A API recalcula o custo após preencher a base pendente e retira a indicação de parcial.
Uma nova conferência com Playwright usou dados fictícios gerados pelo cálculo do domínio:
Total aritmético de R$ 2.080,00, encargos parciais de R$ 8,00 e R$ 4,00 e custo de R$ 2.092,00.
A tela exibiu os valores parciais no cartão, nos encargos e no rodapé dos detalhes.
