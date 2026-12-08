# Telas mais simples — design

## Por quê
Luiz olha os campos de cada tela e não entende o que cada um faz. Os menus (lateral e o seletor de pasta no topo) estão bons e ficam como estão. O problema está dentro das rotas: texto demais, botões competindo, nomes internos e um visual com “cara de IA”.

## Objetivo
Em cada tela, quem abre entende em poucos segundos: o que preencher, em que ordem e qual botão aperta no fim.

## Não-objetivos
- Mudar a navegação lateral, o seletor de pasta/ramo do topo ou a ordem dos menus.
- Mudar regras de negócio, fluxos de Git/Jira/Azure/Gemini ou o que cada ação faz.
- Trocar a paleta inteira ou o tema claro/escuro.

## Anti-objetivos (seria falha mesmo funcionando)
- Esconder informação necessária para decidir (ex.: o aviso de que o stash não é reaplicado).
- Trocar textos claros por ícones sem rótulo.
- Trocar um visual genérico por outro visual genérico (gradientes, brilho, emojis).

## Abordagens consideradas
1. **Limpeza tela a tela, fluxo igual** — escolhida. Ataca a confusão direto, risco baixo, revisável por tela.
2. Redesenhar os fluxos como assistentes passo a passo — mais simples para quem nunca usou, mas muda lógica que funciona e é grande demais de uma vez.
3. Design system novo antes das telas — mais consistente, porém demora a mostrar resultado.

Luiz deixou a escolha comigo (“pode começar por qualquer uma”); a escolha é minha.

## Regras que valem para todas as telas
Baseadas em NN/g (placeholders e rótulos), guias de design systems (um botão principal) e listas de padrões de UI gerada por IA.

1. **Rótulo diz o que é, em palavras do dia a dia.** Sem jargão interno quando houver palavra comum (“Gerar Gem” → “Enviar para o Gemini”; “Criação dinâmica de ramos” → “Criar vários ramos de uma vez”).
2. **Placeholder só como exemplo de formato**, nunca como instrução (“Ex.: DDVENDAS-61611”).
3. **No máximo uma linha de ajuda por campo**, só quando o rótulo não basta. Parágrafos explicativos saem da tela; o que for importante vira uma frase curta perto do botão que causa o efeito.
4. **Um botão principal por tela/painel** (cheio, cor de destaque). Os demais são secundários (contorno ou texto). Ações raras vão para um menu “Mais” ou para o fim da tela.
5. **Ordem visual = ordem de uso.** Campos de cima para baixo na sequência em que são preenchidos; o botão principal no fim, alinhado à direita.
6. **Sem enfeites de IA:** sem rótulos pequenos em caixa alta acima dos títulos (“PREPARAR · REVISAR · GERAR”, “ENTREGA · JIRA”, “1 · Origem”), sem brilho/glow em bordas, sem selos decorativos (“Padrão”, “Preencher” em cada campo), sem gradientes.
7. **Subtítulo da página em uma frase**, só quando acrescenta algo ao título.
8. **Estados vazios curtos:** uma frase dizendo o próximo passo, sem ícone grande decorativo.
9. **Componente único de campo** (`Field`: rótulo, ajuda opcional, erro) usado em todas as telas, para tudo ficar igual.

## Mudanças por tela (a partir dos prints de 08/12/2026)
- **Jira:** tirar “ENTREGA · JIRA” e o parágrafo sobre sessão; a faixa laranja de token vira um aviso discreto de uma linha com link para Configurações; “Carregar tarefa” é o botão principal; “Limpar tarefa…” vira secundário; estado vazio com uma frase.
- **Gemini:** um botão principal (enviar ao Gemini); “Copiar texto” e “Abrir no navegador” viram secundários agrupados; tirar “PREPARAR · REVISAR · GERAR”, o parágrafo de rascunho e o “Preencher” de cada campo (campo vazio já mostra que falta); contador de campos fica.
- **Relatório jira:** separar em duas linhas — (1) “Pessoas da squad” com campo + Adicionar + Adicionar eu; (2) “Período” + Gerar relatório (principal). “Desbloquear todos” sai da linha principal. O parágrafo sobre tipos de tarefa vira uma linha curta ou some.
- **Criar / Alterar ramo:** “Se houver alterações locais” vira “Se houver arquivos sem commit”; tirar o selo “Padrão”; o rótulo “Trocar para ramo = –” some (o botão já diz); o interruptor vira “Criar vários ramos de uma vez”.
- **Cherry-pick:** tirar “1 · Origem” / “2 · Destinos” acima dos títulos; destinos 2 e 3 rotulados só “Destino 2 (opcional)”; texto final em uma frase.
- **Histórico, Alterações e commit, Criar pull request:** só ajustes de texto e hierarquia de botões (já estão próximos do ideal).
- **Início, Resumos para IA, Configurações:** mesmas regras; Configurações com descrições de uma linha por opção.
- **Global (CSS):** remover glow do seletor de pasta *apenas no estilo*, mantendo posição e função; padronizar espaçamentos dos campos.

## Restrições
- Testes e2e (`tests/e2e`) e de tela localizam elementos por nome de botão/rótulo: toda troca de texto atualiza os testes no mesmo passo.
- Tema claro e escuro precisam continuar funcionando.
- `npm run typecheck`, `npm test` e os e2e afetados passam ao fim de cada tela.

## Ordem de trabalho
Uma tela por vez, com print antes/depois para Luiz conferir: Jira → Gemini → Relatório jira → Criar/Alterar ramo → Cherry-pick → demais.

## Fica para quem implementa
Palavras exatas de cada rótulo (seguindo as regras acima), detalhes de espaçamento e qual estilo exato o botão secundário usa, desde que consistente.
