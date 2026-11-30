# Google Calendar e Google Tasks como fonte de verdade

**Compromissos** e **Tarefas** vivem exclusivamente no Google Calendar e no Google Tasks, sem espelhamento ou sincronização bidirecional local. O SQLite local armazena apenas estado operacional do assistente (histórico recente de conversa, ações aguardando **Confirmação**, registro de disparo do **Resumo Matinal** / **Prévia da Véspera** para evitar duplicidade, e **Contatos Conhecidos**).

## Considered Options

- **Banco local sincronizado com o Google**: permitiria consultas instantâneas e offline, mas introduz complexidade alta de sincronização bidirecional e risco de divergência com o que aparece no celular do usuário.
