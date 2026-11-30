# Serviço próprio em TypeScript com Gemini API oficial

Construiremos o backend como um serviço próprio enxuto em TypeScript (Node.js) consumindo a Gemini API oficial (`GEMINI_API_KEY`, custeada pelos créditos mensais da assinatura Google AI Pro), em vez de envolver CLIs com login OAuth de consumidor ou adotar frameworks de agentes pesados. Isso garante execução headless confiável na transição da máquina local para uma VPS 24/7, sem quebras de sessão.

## Considered Options

- **Wrapper sobre Gemini CLI (OAuth de consumidor)**: aproveitaria a cota de CLI diretamente, mas exige fluxo de login interativo e tende a quebrar em execução desassistida 24/7 em servidor.
- **Framework pronto (ex: Open Interpreter / plataformas always-on)**: acelera protótipos genéricos, mas adiciona camadas opacas que dificultam depurar falhas de integração (como o problema anterior com Google Calendar).
