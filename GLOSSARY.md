# Assistente Virtual Pessoal

Sistema de assistentes independentes por área da vida do usuário (como **Assistente Pessoal**, futuro Assistente de Corrida e futuro Assistente Financeiro), começando pelo **Assistente Pessoal** focado em agenda, tarefas e acompanhamento diário.

## Language

**Assistente**:
Um agente independente dedicado a uma única área da vida do usuário (como o **Assistente Pessoal**, o futuro Assistente de Corrida ou o futuro Assistente Financeiro), operando em seu próprio canal e escopo.
_Avoid_: Bot, orquestrador, super-agente

**Compromisso**:
Um evento com data e horário definidos na agenda do usuário, podendo incluir **Convidados**.
_Avoid_: Evento, agendamento, tarefa

**Tarefa**:
Um item de ação que o usuário precisa concluir, gerenciado separadamente de **Compromissos** e sem exigência de horário fixo.
_Avoid_: Compromisso, to-do, pendência

**Convidado**:
Uma pessoa externa incluída em um **Compromisso** (por exemplo, a noiva do usuário) para receber convite e atualizações de agenda.
_Avoid_: Participante, contato

**Contato Conhecido**:
Um registro que associa um apelido (ex: "noiva") a um endereço de e-mail para inclusão automática como **Convidado** em **Compromissos**.
_Avoid_: Agenda de contatos, destinatário

**Resumo Matinal**:
Uma mensagem proativa enviada no início do dia consolidando os **Compromissos** de hoje e as **Tarefas** pendentes.
_Avoid_: Briefing, relatório diário

**Prévia da Véspera**:
Uma mensagem proativa enviada na noite anterior listando os **Compromissos** do dia seguinte, destacando os que possuem **Convidados** ou fogem da rotina.
_Avoid_: Lembrete antecipado, aviso de véspera

**Confirmação**:
Uma etapa explícita de aprovação pelo usuário antes de efetivar qualquer criação, edição ou cancelamento de **Compromisso**.
_Avoid_: Validação, aprovação
