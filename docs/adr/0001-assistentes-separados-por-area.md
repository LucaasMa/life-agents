# Assistentes separados por área da vida

Em vez de construir um único orquestrador central que gerencia todas as áreas da vida em uma mesma conversa, decidimos que cada área (ex: Assistente Pessoal, futuro Assistente de Corrida, futuro Assistente Financeiro) será um **Assistente** separado com seu próprio canal e escopo. Isso mantém cada assistente simples, isolado e fácil de evoluir sem poluir o contexto ou quebrar fluxos de outras áreas.

## Considered Options

- **Orquestrador único com especialistas internos**: facilitaria coordenação automática entre áreas (ex: remarcar treino por conflito de agenda), mas aumenta a complexidade inicial de roteamento, memória compartilhada e manutenção.
