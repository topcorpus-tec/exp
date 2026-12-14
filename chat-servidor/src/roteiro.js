/* =========================================================================
   Roteiro automático do chat: mensagens da equipe durante a aula

   Pedido de 09/12/2026. Cada mensagem sai sozinha, uma vez só, para todo
   mundo, no segundo "s" contado a partir do início da live. Elas saem com
   o selo EQUIPE, no nome NOME_ROTEIRO; nenhuma se passa por aluna.

   De onde vem a hora do início: do data-inicio da caixa do vídeo na página
   (PAGINA, no wrangler.toml). Trocou a data da live na página, o roteiro
   acompanha. A equipe também pode, no painel do chat (#equipe), "Começar
   agora" (se a live atrasou) ou "Parar".

   Os tempos foram estimados pela transcrição da aula gravada ("Live MML -
   Webinario de ascensão.mp4", 1h16min25s): posição da fala no texto ×
   duração, mais uns 20 s. Podem errar 1 ou 2 minutos; para acertar, ver o
   vídeo e corrigir o "s" de cada uma.

   De propósito, a equipe não repete promessa de ganho nem resultado de
   aluna: isso fica só na fala da Ana.

   "s" negativo = antes do início (enquanto roda o teaser).
   link: true = só sai se LINK estiver preenchido; {LINK} vira o link.
   fixar: true = a mensagem entra fixada no topo do chat.
   ========================================================================= */

export const SALA_PRINCIPAL = "webinario";
export const NOME_ROTEIRO = "Equipe TopCorpus";

// O link de inscrição que a equipe manda no chat na hora da oferta. Na
// página, o chat.js troca o exp-fb pelo subdomínio de quem está assistindo
// (exp-fb, exp-gg ou exp-org) e leva junto os utm da visita.
export const LINK = "https://exp-fb.topcorpus.com.br/mml-webinario/";

export const ROTEIRO = [
  // ---------------------------------------------------- antes de começar
  { s: -900, texto: "Boa noite! 💚 A aula já vai começar. Enquanto isso, conta aqui: de qual cidade você vai assistir?" },
  { s: -480, texto: "Deixe papel e caneta por perto ✍️ Hoje a Ana ensina 3 técnicas de massagem na prática." },
  { s: -120, texto: "O vídeo começa sem som: toque no botão verde “Toque para ativar o som” 🔊" },

  // --------------------------------------------------------------- aula
  { s: 120,  texto: "Começou! 🎉 Sejam bem-vindas. Hoje são 3 técnicas que não precisam de maca, nem de espaço, nem de experiência para começar." },
  { s: 200,  texto: "A Ana pediu 👉 se você já mentalizou o seu espaço, escreve aqui: Já mentalizei" },
  { s: 425,  texto: "Quem guarda segredo? 🤫 Escreve aqui: Eu guardo segredo" },
  { s: 475,  texto: "Anota o 1º segredo ✍️ TRILOGIA HOLÍSTICA: 3 massagens para 3 partes diferentes do corpo" },
  { s: 630,  texto: "Técnica 1: TOP FACE 💆 drenagem linfática facial com terapêutica" },
  { s: 855,  texto: "Reparou a diferença entre os dois lados do rosto da Carol? Conta aqui o que você notou 👀" },
  { s: 1000, texto: "Anota o 2º segredo ✍️ EXPERIÊNCIA DE SPA: aromaterapia, música e cuidado com o ambiente" },
  { s: 1075, texto: "Técnica 2: TOP REFLEXO 🦶 reflexologia podal: os pontos dos pés refletem no corpo" },
  { s: 1200, texto: "Pergunta da Ana: você conhece alguém com dor? Conta aqui quem você gostaria de ajudar 💚" },
  { s: 1435, texto: "Até aqui ✍️ 1º segredo: trilogia holística · 2º segredo: experiência de spa" },
  { s: 1480, texto: "Anota o 3º segredo ✍️ AGENDA MAGNÉTICA: como fazer as clientes chegarem até você" },
  { s: 1605, texto: "Técnica 3: LIBERAÇÃO MIOTÓP 🙌 nas costas, pode ser feita até por cima da roupa" },
  { s: 1770, texto: "Escreve aqui para não esquecer a manobra: Ponte do amor 💚" },
  { s: 1840, texto: "Bola de neve ❄️ a cada pessoa indicada que vem receber massagem, quem indicou ganha outra massagem de presente" },
  { s: 2150, texto: "E aí, está fazendo sentido? Escreve aqui 👉 Tá fazendo sentido" },

  // -------------------------------------------------------------- oferta
  { s: 2225, texto: "O próximo passo que a Ana apresentou é o Método Mãos Lucrativas: curso online com os 3 segredos em passo a passo e certificado 🎓" },
  { s: 2905, texto: "Presentes para quem entra hoje 🎁 Clube Agenda Cheia (2 assistentes no WhatsApp por 6 meses) · Caixa de ferramentas da massoterapeuta · Top Bronzeadora (só até 23:59)" },
  { s: 3060, texto: "Valor: 12x de R$ 28,94 no cartão ou R$ 297 à vista no Pix 💳" },
  { s: 3105, texto: "🔗 Link de inscrição: {LINK} (também está no grupo do WhatsApp)", link: true, fixar: true },
  { s: 3150, texto: "Depois que o pagamento é aprovado, o acesso chega na hora no seu e-mail 📩" },
  { s: 3190, texto: "Garantia da mulher satisfeita: 15 dias. Se não for para você, a Ana devolve todo o valor 🤝" },
  { s: 3355, texto: "Nunca fez massagem? As 3 técnicas foram pensadas para quem está começando: sem força, sem maca e sem faculdade." },
  { s: 3420, texto: "Na caixa de ferramentas vêm o guia de contraindicações e a ficha de anamnese, para atender com segurança ✅" },
  { s: 3515, texto: "Sem maca e sem espaço: dá para atender na cama da cliente, numa cadeira, em casa ou numa sala alugada por hora." },
  { s: 3905, texto: "O curso é online: dá para assistir pelo celular, no seu horário 📱" },
  { s: 4335, texto: "São 12 meses de acesso para ver e rever as aulas quantas vezes quiser." },
  { s: 4370, texto: "Dá para pagar no Pix (R$ 297) ou em 12x de R$ 28,94 no cartão 💳" },
  { s: 4575, texto: "Obrigada por ficar até o final! 💚 Boas-vindas às novas alunas. Dúvidas sobre a inscrição? Escreve aqui que a equipe responde." },
];
