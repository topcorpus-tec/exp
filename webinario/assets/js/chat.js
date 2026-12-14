/* =========================================================================
   Chat ao vivo do webinário: a parte da página

   O HTML do chat está no index.html (bloco <aside class="chat">); este
   arquivo liga as peças ao servidor do chat, que é um Worker da Cloudflare
   à parte (pasta /chat-servidor/ do repositório).

   - data-servidor, no <aside>: endereço wss:// do servidor;
   - data-sala: nome da sala. Webinário novo, sala nova: com o mesmo nome,
     quem chega vê as mensagens do webinário anterior.

   O que a pessoa faz no chat: comenta, responde a uma mensagem, curte
   mensagens, manda emojis voando e vota na enquete. O nome é o que ela
   deu na entrada da aula (entrada.js); dá para trocar no "trocar".

   O chat conecta já na abertura da página, para as mensagens aparecerem
   no fundo desfocado atrás da entrada. Quando a pessoa entra (evento
   "aula:entrou"), ele se apresenta de novo ao servidor com o nome, o
   WhatsApp e as UTMs da entrada; o servidor guarda o WhatsApp na lista
   de inscritas, e ele nunca aparece no chat.

   No navegador de cada pessoa ficam guardados o nome que ela escolheu, um
   código aleatório (chat-uid) que identifica o navegador para o bloqueio e
   os números das mensagens que ela mandou (para destacar respostas a ela).

   Equipe: abrir a página com #equipe no fim do endereço. A página pede a
   chave uma vez e passa a mostrar, em cada mensagem, os botões de fixar,
   apagar e bloquear, e no topo do chat o modo lento, a enquete, o "Zerar
   chat" e o roteiro automático (as mensagens da equipe que saem sozinhas
   durante a aula; ver chat-servidor/src/roteiro.js).
   ========================================================================= */
(function () {
  "use strict";

  var raiz = document.querySelector("[data-chat]");
  if (!raiz) return;

  var REACOES = [
    { e: "❤️", nome: "coração" },
    { e: "😂", nome: "risada" },
    { e: "👏", nome: "palmas" },
    { e: "🙏", nome: "gratidão" },
    { e: "😮", nome: "surpresa" },
    { e: "🔥", nome: "fogo" }
  ];
  var EMOJIS = ("😀 😂 🥰 😍 😊 😉 🤩 😅 🥹 😮 😢 😭 🤔 😇 🤗 🙏 👏 🙌 👍 💪 " +
                "👋 🙋 ❤️ 💚 💖 💕 ✨ 🔥 🎉 ✅ 💯 👀 🌸 🌷 💆 🤲").split(" ");
  var MAX_NA_TELA = 150;     // mensagens no máximo na lista (as velhas saem)
  var PERTO_DO_FIM = 80;     // px: abaixo disso, a lista acompanha as novas

  /* ---------------------------------------------------------------- peças */
  function peca(nome) { return raiz.querySelector("[data-chat-" + nome + "]"); }
  var lista = peca("lista");
  var elOnline = peca("online");
  var elStatus = peca("status");
  var elFixada = peca("fixada");
  var elEnquete = peca("enquete");
  var elNovas = peca("novas");
  var elVoo = peca("voo");
  var elAviso = peca("aviso");
  var formNome = peca("form-nome");
  var formMsg = peca("form");
  var campoNome = formNome.querySelector("input");
  var campoTexto = formMsg.querySelector("input");
  var elMeuNome = peca("meu-nome");
  var elMeuAv = peca("meu-av");
  var elResposta = peca("resposta");
  var elContador = peca("contador");
  var btnEmoji = peca("emoji-btn");
  var painelEmojis = peca("emojis");
  var elReagir = peca("reagir");
  var elEquipe = peca("equipe");
  var formEnquete = peca("form-enquete");
  var pe = raiz.querySelector(".chat__rodape");
  var destaques = raiz.querySelector(".chat__destaques");

  /* ------------------------------------------------------ o que fica salvo */
  function ler(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function gravar(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }

  var uid = ler("chat-uid");
  if (!/^[a-z0-9]{8,40}$/i.test(uid)) {
    uid = Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) {
      return ("0" + b.toString(16)).slice(-2);
    }).join("");
    gravar("chat-uid", uid);
  }
  var meuNome = ler("chat-nome");

  function lerEntrada() {
    try { return JSON.parse(ler("aula-entrada") || "{}") || {}; } catch (e) { return {}; }
  }

  // Números das mensagens que mandei (as últimas 100), para marcar como
  // minhas depois de recarregar e para destacar quando alguém me responde.
  var minhas = new Set();
  try { JSON.parse(ler("chat-minhas") || "[]").forEach(function (id) { minhas.add(id); }); } catch (e) {}
  function guardarMinha(id) {
    minhas.add(id);
    gravar("chat-minhas", JSON.stringify(Array.from(minhas).slice(-100)));
  }

  if (location.hash === "#equipe" && !ler("chat-chave")) {
    var digitada = window.prompt("Chave da equipe do chat:");
    if (digitada) gravar("chat-chave", digitada.trim());
  }

  /* --------------------------------------------------------- o servidor */
  var servidor = raiz.getAttribute("data-servidor") || "";
  var sala = raiz.getAttribute("data-sala") || "webinario";
  // Teste no site de verdade sem misturar com a sala da aula: o endereço
  // com ?sala=teste-<qualquer coisa> usa outra sala, vazia.
  var salaTeste = new URLSearchParams(location.search).get("sala");
  if (salaTeste && /^teste-[a-z0-9-]{1,30}$/.test(salaTeste)) sala = salaTeste;
  // Só no computador de teste: ?chat-servidor=ws://127.0.0.1:8787
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
    var teste = new URLSearchParams(location.search).get("chat-servidor");
    if (teste) servidor = teste;
  }

  var ws = null;
  var conectado = false;
  var tentativas = 0;
  var souEquipe = false;
  var timerPing = null;
  var timerVolta = null;
  var enviadasPorMim = [];       // textos que mandei há pouco, à espera do número
  var reacoesMinhas = {};        // as minhas já voaram na hora; não voam de novo
  var curtidasMinhas = new Set();
  var respondendo = null;        // { id, nome, texto } da mensagem que estou respondendo
  var enquete = null;
  var enqueteMinimizada = {};    // id da enquete -> true: a pessoa minimizou o cartão

  function conectar() {
    if (!servidor) { status("Chat indisponível no momento."); return; }
    clearTimeout(timerVolta);
    status(tentativas ? "Reconectando…" : "Conectando…");
    try {
      ws = new WebSocket(servidor.replace(/\/$/, "") + "/sala/" + encodeURIComponent(sala));
    } catch (e) { voltarDepois(); return; }

    ws.onopen = function () {
      var entrada = lerEntrada();
      mandar({ t: "entrar", uid: uid, nome: meuNome, chave: ler("chat-chave"), tel: entrada.tel, utm: entrada.utm });
      clearInterval(timerPing);
      timerPing = setInterval(function () { if (ws && ws.readyState === 1) ws.send("ping"); }, 25000);
    };
    ws.onmessage = function (ev) {
      if (ev.data === "pong") return;
      var d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      receber(d);
    };
    ws.onclose = function () {
      conectado = false;
      clearInterval(timerPing);
      liberarEnvio();
      voltarDepois();
    };
    ws.onerror = function () { /* o onclose vem em seguida */ };
  }

  // Tenta de novo em 1, 2, 4, 8 s… até 15 s, com um pouco de sorteio para
  // a sala não receber todo mundo de volta no mesmo instante.
  function voltarDepois() {
    tentativas += 1;
    var espera = Math.min(15000, 1000 * Math.pow(2, tentativas - 1)) + Math.random() * 1000;
    status(tentativas > 3 ? "Chat indisponível no momento. Tentando de novo…" : "Reconectando…");
    clearTimeout(timerVolta);
    timerVolta = setTimeout(conectar, espera);
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && !conectado && servidor) {
      tentativas = Math.max(tentativas, 1);
      conectar();
    }
  });

  function mandar(obj) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  /* ------------------------------------------------------- o que chega */
  function receber(d) {
    switch (d.t) {
      case "bemvindo":
        conectado = true;
        tentativas = 0;
        status("");
        souEquipe = Boolean(d.equipe);
        raiz.classList.toggle("chat--equipe", souEquipe);
        if (elEquipe) elEquipe.hidden = !souEquipe;
        if (d.chaveErrada) {
          gravar("chat-chave", "");
          aviso("A chave da equipe está errada. Abra de novo com #equipe para tentar outra.");
        }
        var pedido = meuNome;
        definirNome(d.nome || "");
        if (pedido && !d.nome) aviso("Esse nome é reservado para a equipe. Escolha outro.");
        curtidasMinhas = new Set(d.curtidas || []);
        lista.textContent = "";
        lista.appendChild(boasVindas());
        (d.historico || []).forEach(function (m) { adicionar(m, false); });
        rolarParaOFim();
        mostrarFixada(d.fixada);
        mostrarEnquete(d.enquete);
        online(d.online);
        mostrarLento(d.lento);
        if (d.equipe) mostrarRoteiro(d.roteiro);
        liberarEnvio();
        break;
      case "roteiro":
        mostrarRoteiro(d.r);
        break;
      case "msg":
        adicionar(d.m, true);
        break;
      case "apagada":
        (d.ids || []).forEach(function (id) {
          var li = msgPorId(id);
          if (li) li.remove();
          if (respondendo && respondendo.id === Number(id)) responder(null);
        });
        break;
      case "curtidas":
        Object.keys(d.c || {}).forEach(function (id) { mostrarCurtidas(Number(id), d.c[id]); });
        break;
      case "curti":
        if (d.sim) curtidasMinhas.add(d.id); else curtidasMinhas.delete(d.id);
        var alvo = msgPorId(d.id);
        if (alvo) alvo.querySelector(".chat__curtir").setAttribute("aria-pressed", String(Boolean(d.sim)));
        break;
      case "fixada":
        mostrarFixada(d.m);
        break;
      case "limpo":
        lista.textContent = "";
        lista.appendChild(boasVindas());
        mostrarFixada(null);
        mostrarEnquete(null);
        responder(null);
        rolarParaOFim();
        break;
      case "enquete":
        // O aviso de "encerrada" vai igual para todos e não traz o voto de
        // cada um: quem já tinha votado continua com o voto marcado.
        if (d.e && enquete && d.e.id === enquete.id && d.e.meu === undefined) d.e.meu = enquete.meu;
        mostrarEnquete(d.e);
        break;
      case "votos":
        if (enquete && enquete.id === d.id) {
          enquete.votos = d.votos;
          enquete.total = d.total;
          desenharEnquete();
        }
        break;
      case "votei":
        if (enquete && enquete.id === d.id) { enquete.meu = d.op; desenharEnquete(); }
        break;
      case "reacoes":
        voarTodas(d.r || {});
        break;
      case "online":
        online(d.n);
        break;
      case "lento":
        mostrarLento(d.s);
        break;
      case "nome":
        definirNome(d.nome);
        window.dataLayer && window.dataLayer.push({ event: "chat_entrou" });
        campoTexto.focus();
        break;
      case "erro":
        aviso(d.motivo);
        break;
    }
  }

  /* ------------------------------------------------------------- lista */
  function msgPorId(id) { return lista.querySelector('[data-id="' + Number(id) + '"]'); }

  // A primeira linha da lista: as regras, em tom de recepção.
  function boasVindas() {
    var li = document.createElement("li");
    li.className = "chat__sistema";
    li.textContent = "Bem-vinda ao chat da aula! 💚 Comente, tire dúvidas e curta as mensagens. " +
                     "Para a segurança de todas, links e telefones não são permitidos.";
    return li;
  }

  function adicionar(m, nova) {
    if (!m || !m.texto) return;

    if (nova && m.id > 0 && ehMinha(m)) guardarMinha(m.id);
    var minha = minhas.has(m.id) || m.id < 0;

    var li = document.createElement("li");
    li.className = "chat__msg";
    li.setAttribute("data-id", m.id);
    if (nova) li.classList.add("chat__msg--nova");
    if (m.equipe) li.classList.add("chat__msg--equipe");
    if (minha) li.classList.add("chat__msg--minha");
    if (!minha && m.r && minhas.has(m.r.id)) li.classList.add("chat__msg--paramim");
    if (m.ts) li.title = new Date(m.ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

    li.appendChild(avatar(m.nome, m.equipe));

    var corpo = document.createElement("div");
    corpo.className = "chat__corpo";
    if (m.r) corpo.appendChild(citacao(m.r));

    var linha = document.createElement("div");
    linha.className = "chat__linha-msg";
    linha.appendChild(span("chat__nome", m.nome));
    if (m.equipe) linha.appendChild(selo());
    linha.appendChild(textoMsg(m));
    corpo.appendChild(linha);

    if (m.id > 0) corpo.appendChild(acoes(m));
    li.appendChild(corpo);
    if (m.id > 0) li.appendChild(botaoCurtir(m));

    lista.appendChild(li);
    // A linha de boas-vindas fica; saem as mensagens mais velhas.
    while (lista.children.length > MAX_NA_TELA + 1) lista.removeChild(lista.children[1]);

    if (!nova) return;
    if (grudado || minha) rolarParaOFim();
    else { naoLidas += 1; mostrarNovas(); }
  }

  // Só nas mensagens da equipe o link vira clicável (o servidor já barra
  // link de quem não é da equipe). O link da página de vendas abre no
  // mesmo subdomínio de quem está assistindo (exp-fb, exp-gg ou exp-org,
  // para os leads continuarem separados) e leva junto os utm da visita.
  function textoMsg(m) {
    var s = document.createElement("span");
    s.className = "chat__texto";
    var t = String(m.texto || "");
    if (!m.equipe) { s.textContent = t; return s; }
    var re = /https?:\/\/[^\s]+/g, ultimo = 0, x;
    while ((x = re.exec(t))) {
      s.appendChild(document.createTextNode(t.slice(ultimo, x.index)));
      var url = linkDaEquipe(x[0]);
      var a = document.createElement("a");
      a.className = "chat__link";
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = url.replace(/^https?:\/\//, "").replace(/\?.*$/, "");
      a.addEventListener("click", function (ev) { ev.stopPropagation(); });
      s.appendChild(a);
      ultimo = x.index + x[0].length;
    }
    s.appendChild(document.createTextNode(t.slice(ultimo)));
    return s;
  }

  function linkDaEquipe(u) {
    try {
      var url = new URL(u);
      var exp = /^exp-(fb|gg|org)\.topcorpus\.com\.br$/;
      if (exp.test(url.hostname) && exp.test(location.hostname)) url.hostname = location.hostname;
      new URLSearchParams(location.search).forEach(function (v, k) {
        if (/^(utm_[a-z]+|src|sck|xcod)$/.test(k) && !url.searchParams.has(k)) url.searchParams.set(k, v);
      });
      return url.toString();
    } catch (e) {
      return u;
    }
  }

  function span(classe, texto) {
    var s = document.createElement("span");
    s.className = classe;
    s.textContent = texto;
    return s;
  }

  function selo() {
    var s = document.createElement("span");
    s.className = "chat__selo";
    s.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" fill="currentColor"/></svg>';
    s.appendChild(document.createTextNode("Equipe"));
    return s;
  }

  // Linha de cima da resposta: a quem ela responde. Clicando, a lista vai
  // até a mensagem original (se ela ainda estiver na tela) e a acende.
  function citacao(r) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat__citacao";
    b.setAttribute("aria-label", "Resposta a " + r.nome + ": " + r.texto);
    b.appendChild(span("chat__citacao-nome", r.nome));
    b.appendChild(span("chat__citacao-texto", r.texto));
    b.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var alvo = msgPorId(r.id);
      if (!alvo) return;
      alvo.scrollIntoView({ block: "center", behavior: "smooth" });
      alvo.classList.remove("chat__msg--acesa");
      void alvo.offsetWidth;
      alvo.classList.add("chat__msg--acesa");
    });
    return b;
  }

  function ehMinha(m) {
    if (!meuNome || m.nome !== meuNome) return false;
    var agora = Date.now();
    enviadasPorMim = enviadasPorMim.filter(function (x) { return agora - x.ts < 15000; });
    for (var i = 0; i < enviadasPorMim.length; i++) {
      if (enviadasPorMim[i].texto === m.texto) { enviadasPorMim.splice(i, 1); return true; }
    }
    return false;
  }

  // Bolinha com a inicial, na mesma cor sempre para o mesmo nome. A da
  // equipe é dourada.
  function avatar(nome, equipe) {
    var av = document.createElement("span");
    av.className = "chat__av" + (equipe ? " chat__av--equipe" : "");
    av.setAttribute("aria-hidden", "true");
    av.textContent = (Array.from(String(nome || "?").trim())[0] || "?").toUpperCase();
    var h = 0;
    for (var i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) % 360;
    av.style.setProperty("--matiz", h);
    return av;
  }

  /* ------------------------------------------- ações de cada mensagem */
  // No computador aparecem ao passar o mouse; no celular, ao tocar na
  // mensagem.
  function acoes(m) {
    var caixa = document.createElement("div");
    caixa.className = "chat__acoes";
    caixa.appendChild(acao("Responder", function () { responder(m); }));
    if (souEquipe) {
      caixa.appendChild(acao("Fixar", function () { mandar({ t: "fixar", id: m.id }); }));
      caixa.appendChild(acao("Apagar", function () { mandar({ t: "apagar", id: m.id }); }));
      if (!m.equipe) {
        caixa.appendChild(acao("Bloquear", function () {
          if (window.confirm("Bloquear " + m.nome + "? As mensagens dessa pessoa somem do chat e as próximas só ela vê.")) {
            mandar({ t: "bloquear", id: m.id });
          }
        }));
      }
    }
    return caixa;
  }

  function acao(rotulo, fn) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat__acao";
    b.textContent = rotulo;
    b.addEventListener("click", function (ev) { ev.stopPropagation(); fn(); });
    return b;
  }

  lista.addEventListener("click", function (ev) {
    var li = ev.target.closest(".chat__msg");
    if (!li || ev.target.closest("button")) return;
    var aberta = li.classList.contains("chat__msg--aberta");
    var outras = lista.querySelectorAll(".chat__msg--aberta");
    for (var i = 0; i < outras.length; i++) outras[i].classList.remove("chat__msg--aberta");
    if (!aberta) li.classList.add("chat__msg--aberta");
  });

  /* ---------------------------------------------------------- curtir */
  var CORACAO = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.6s-7.4-4.5-9.4-8.9C1.2 8.4 3.2 4.8 6.8 4.8c2.1 0 3.5 1.1 4.3 2.4h1.8c.8-1.3 2.2-2.4 4.3-2.4 3.6 0 5.6 3.6 4.2 6.9-2 4.4-9.4 8.9-9.4 8.9z"/></svg>';

  function botaoCurtir(m) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat__curtir";
    b.setAttribute("aria-label", "Curtir a mensagem de " + m.nome);
    b.setAttribute("aria-pressed", String(curtidasMinhas.has(m.id)));
    b.innerHTML = CORACAO;
    b.appendChild(span("chat__curtir-n", ""));
    escreverCurtidas(b, m.c || 0);
    b.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (!mandar({ t: "curtir", id: m.id })) return;
      // Responde na hora; o total certo chega do servidor em até 1 s.
      var marcada = b.getAttribute("aria-pressed") === "true";
      b.setAttribute("aria-pressed", String(!marcada));
      escreverCurtidas(b, Math.max(0, Number(b.getAttribute("data-n")) + (marcada ? -1 : 1)));
      if (!marcada) {
        b.classList.remove("chat__curtir--pulo");
        void b.offsetWidth;
        b.classList.add("chat__curtir--pulo");
      }
    });
    return b;
  }

  function escreverCurtidas(b, n) {
    b.setAttribute("data-n", n);
    b.querySelector(".chat__curtir-n").textContent = n > 0 ? String(n) : "";
    b.classList.toggle("chat__curtir--tem", n > 0);
  }

  function mostrarCurtidas(id, n) {
    var li = msgPorId(id);
    if (li) escreverCurtidas(li.querySelector(".chat__curtir"), n);
  }

  /* --------------------------------------------------------- rolagem */
  // "Grudado" = a pessoa está no fim da lista e quer acompanhar as novas.
  // Se ela subiu para ler, a lista para de andar e aparece o botão com as
  // mensagens novas.
  var grudado = true;
  var naoLidas = 0;

  function pertoDoFim() {
    return lista.scrollHeight - lista.scrollTop - lista.clientHeight < PERTO_DO_FIM;
  }
  function rolarParaOFim() {
    lista.scrollTop = lista.scrollHeight;
    grudado = true;
    naoLidas = 0;
    elNovas.hidden = true;
  }
  function mostrarNovas() {
    elNovas.querySelector("span").textContent = naoLidas === 1 ? "1 mensagem nova" : naoLidas + " mensagens novas";
    elNovas.hidden = false;
  }
  lista.addEventListener("scroll", function () {
    grudado = pertoDoFim();
    if (grudado) { naoLidas = 0; elNovas.hidden = true; }
  });
  elNovas.addEventListener("click", rolarParaOFim);

  // Quando o pé do chat muda de altura (aviso, resposta, emojis, teclado do
  // celular), a lista encolhe: quem estava no fim continua no fim, e os
  // emojis voadores e o botão de mensagens novas sobem junto com o pé.
  function medirPe() { raiz.style.setProperty("--chat-pe", pe.offsetHeight + "px"); }
  if (window.ResizeObserver) {
    new ResizeObserver(medirPe).observe(pe);
    new ResizeObserver(function () { if (grudado) lista.scrollTop = lista.scrollHeight; }).observe(lista);
  }
  medirPe();

  // Fixada + enquete rolam por dentro quando não cabem; enquanto houver
  // mais embaixo, o pé do bloco esfuma.
  function marcarDestaques() {
    if (!destaques) return;
    var falta = destaques.scrollHeight - destaques.clientHeight - destaques.scrollTop;
    destaques.classList.toggle("chat__destaques--rola", falta > 2);
  }
  if (destaques) {
    destaques.addEventListener("scroll", marcarDestaques);
    if (window.ResizeObserver) new ResizeObserver(marcarDestaques).observe(destaques);
  }

  /* ------------------------------------------------------------ fixada */
  function mostrarFixada(m) {
    elFixada.textContent = "";
    if (!m) { elFixada.hidden = true; return; }
    var alfinete = document.createElement("span");
    alfinete.className = "chat__alfinete";
    alfinete.setAttribute("aria-hidden", "true");
    alfinete.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24"><path fill="currentColor" d="M16 3v2h-1v5.6l2.6 3.4H13v6l-1 1-1-1v-6H6.4L9 10.6V5H8V3z"/></svg>';
    var corpo = document.createElement("div");
    corpo.className = "chat__corpo";
    corpo.appendChild(span("chat__fixada-rot", "Mensagem fixada"));
    var linha = document.createElement("div");
    linha.className = "chat__linha-msg";
    linha.appendChild(span("chat__nome", m.nome));
    if (m.equipe) linha.appendChild(selo());
    linha.appendChild(textoMsg(m));
    corpo.appendChild(linha);
    elFixada.appendChild(alfinete);
    elFixada.appendChild(corpo);
    elFixada.classList.remove("chat__fixada--aberta");
    corpo.addEventListener("click", function () { elFixada.classList.toggle("chat__fixada--aberta"); });
    if (souEquipe) elFixada.appendChild(acao("Desafixar", function () { mandar({ t: "desafixar" }); }));
    elFixada.hidden = false;
    marcarDestaques();
  }

  /* ----------------------------------------------------------- enquete */
  function mostrarEnquete(e) {
    enquete = e || null;
    desenharEnquete();
  }

  // Antes de votar, a pessoa vê só as opções; depois do voto (ou com a
  // enquete encerrada), vê as barras com a porcentagem de cada uma. A
  // equipe vê as barras desde o começo. Dá para mudar o voto enquanto a
  // enquete está aberta.
  function desenharEnquete() {
    elEnquete.textContent = "";
    if (!enquete) { elEnquete.hidden = true; return; }
    var e = enquete;
    var votou = e.meu !== null && e.meu !== undefined;
    var verResultado = votou || !e.aberta || souEquipe;
    var minimizada = Boolean(enqueteMinimizada[e.id]);

    var topo = document.createElement("div");
    topo.className = "chat__enq-topo";
    var rot = span("chat__enq-rot", e.aberta ? "Enquete ao vivo" : "Enquete encerrada");
    if (e.aberta) rot.classList.add("chat__enq-rot--aberta");
    topo.appendChild(rot);
    var min = document.createElement("button");
    min.type = "button";
    min.className = "chat__enq-min";
    min.setAttribute("aria-expanded", String(!minimizada));
    min.textContent = minimizada ? "Abrir" : "Minimizar";
    min.addEventListener("click", function () {
      enqueteMinimizada[e.id] = !minimizada;
      desenharEnquete();
    });
    topo.appendChild(min);
    elEnquete.appendChild(topo);

    elEnquete.appendChild(span("chat__enq-perg", e.pergunta));
    elEnquete.classList.toggle("chat__enquete--min", minimizada);

    if (!minimizada) {
      var ops = document.createElement("div");
      ops.className = "chat__enq-ops";
      e.opcoes.forEach(function (texto, i) {
        var n = (e.votos && e.votos[i]) || 0;
        var pct = e.total ? Math.round((n / e.total) * 100) : 0;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "chat__enq-op";
        if (verResultado) b.classList.add("chat__enq-op--resultado");
        if (votou && e.meu === i) b.classList.add("chat__enq-op--minha");
        b.style.setProperty("--pct", (verResultado ? pct : 0) + "%");
        b.disabled = !e.aberta;
        b.setAttribute("aria-pressed", String(votou && e.meu === i));
        b.appendChild(span("chat__enq-txt", texto));
        if (verResultado) b.appendChild(span("chat__enq-pct", pct + "%"));
        b.addEventListener("click", function () {
          if (!mandar({ t: "votar", id: e.id, op: i })) return;
          window.dataLayer && window.dataLayer.push({ event: "chat_voto" });
        });
        ops.appendChild(b);
      });
      elEnquete.appendChild(ops);

      var rodape = document.createElement("div");
      rodape.className = "chat__enq-pe";
      rodape.appendChild(span("chat__enq-total", e.total === 1 ? "1 voto" : (e.total || 0) + " votos"));
      if (e.aberta && !votou) rodape.appendChild(span("chat__enq-dica", "Toque numa opção para votar"));
      if (souEquipe) {
        if (e.aberta) rodape.appendChild(acao("Encerrar", function () { mandar({ t: "enquete_fechar" }); }));
        rodape.appendChild(acao("Remover", function () { mandar({ t: "enquete_tirar" }); }));
      }
      elEnquete.appendChild(rodape);
    }
    elEnquete.hidden = false;
    marcarDestaques();
  }

  /* ------------------------------------------------- equipe: controles */
  var seletorLento = elEquipe && elEquipe.querySelector("select");
  if (seletorLento) {
    seletorLento.addEventListener("change", function () { mandar({ t: "lento", s: Number(seletorLento.value) }); });
  }
  function mostrarLento(s) {
    if (!seletorLento) return;
    var v = String(Number(s) || 0);
    if (!seletorLento.querySelector('option[value="' + v + '"]')) {
      var o = document.createElement("option");
      o.value = v;
      o.textContent = v + " s";
      seletorLento.appendChild(o);
    }
    seletorLento.value = v;
  }

  /* ------------------------------------------ equipe: roteiro automático */
  var elRoteiro = peca("roteiro-status");
  function mostrarRoteiro(r) {
    if (!elRoteiro) return;
    var hora = function (ms) {
      return new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    };
    var txt;
    if (!r) txt = "Roteiro automático: esperando o horário da live na página";
    else if (r.parado) txt = "Roteiro parado (" + r.enviadas + " de " + r.total + ")";
    else if (r.proxima == null) txt = "Roteiro terminado (" + r.total + " de " + r.total + ")";
    else txt = "Roteiro: " + r.enviadas + " de " + r.total + " · próxima " + hora(r.proxima) + (r.fator > 1 ? " · acelerado " + r.fator + "×" : "");
    if (r && !r.link) txt += " · sem link de inscrição";
    elRoteiro.textContent = txt;
  }
  // Só para testar: numa sala teste-…, o link com &acelerar=20 faz o roteiro
  // correr 20 vezes mais rápido (a aula inteira em uns 4 minutos). O servidor
  // ignora isso na sala da aula.
  var acelerar = sala.indexOf("teste-") === 0 ? Math.min(Number(new URLSearchParams(location.search).get("acelerar")) || 1, 120) : 1;
  var btnRoteiroAgora = peca("roteiro-agora");
  if (btnRoteiroAgora) {
    btnRoteiroAgora.addEventListener("click", function () {
      if (window.confirm("Começar o roteiro agora? Os tempos das mensagens passam a contar a partir deste segundo (use quando a live começar atrasada).")) {
        mandar(acelerar > 1 ? { t: "roteiro_agora", fator: acelerar } : { t: "roteiro_agora" });
      }
    });
  }
  var btnRoteiroParar = peca("roteiro-parar");
  if (btnRoteiroParar) {
    btnRoteiroParar.addEventListener("click", function () {
      if (window.confirm("Parar o roteiro automático? Nenhuma mensagem automática sai mais nesta aula.")) {
        mandar({ t: "roteiro_parar" });
      }
    });
  }

  var btnZerar = peca("zerar");
  if (btnZerar) {
    btnZerar.addEventListener("click", function () {
      if (window.confirm("Zerar o chat para todo mundo? Somem as mensagens, a fixada e a enquete. A lista de inscritas não é apagada.")) {
        mandar({ t: "limpar" });
      }
    });
  }

  var btnNovaEnquete = peca("nova-enquete");
  if (btnNovaEnquete && formEnquete) {
    btnNovaEnquete.addEventListener("click", function () {
      formEnquete.hidden = !formEnquete.hidden;
      if (!formEnquete.hidden) formEnquete.querySelector("input").focus();
    });
    formEnquete.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var campos = formEnquete.querySelectorAll("input");
      var pergunta = campos[0].value.trim();
      var opcoes = [].slice.call(campos, 1).map(function (c) { return c.value.trim(); }).filter(Boolean);
      if (!pergunta || opcoes.length < 2) { aviso("A enquete precisa de uma pergunta e de pelo menos 2 opções."); return; }
      if (!mandar({ t: "enquete", pergunta: pergunta, opcoes: opcoes })) return;
      formEnquete.reset();
    });
    formEnquete.addEventListener("reset", function () { setTimeout(function () { formEnquete.hidden = true; }, 0); });
  }

  /* ----------------------------------------------------------- topo */
  function online(n) {
    if (!elOnline || typeof n !== "number") return;
    elOnline.querySelector("b").textContent = n.toLocaleString("pt-BR");
    elOnline.hidden = false;
  }
  function status(texto) {
    elStatus.textContent = texto;
    elStatus.hidden = !texto;
  }

  var timerAviso = null;
  function aviso(texto) {
    elAviso.textContent = texto || "";
    elAviso.hidden = !texto;
    clearTimeout(timerAviso);
    if (texto) timerAviso = setTimeout(function () { elAviso.hidden = true; }, 5000);
  }

  /* ------------------------------------------------------------- nome */
  function definirNome(nome) {
    meuNome = nome || "";
    gravar("chat-nome", meuNome);
    var temNome = Boolean(meuNome);
    formNome.hidden = temNome;
    formMsg.hidden = !temNome;
    if (temNome) {
      elMeuNome.textContent = meuNome;
      var novo = avatar(meuNome, souEquipe);
      novo.setAttribute("data-chat-meu-av", "");
      elMeuAv.replaceWith(novo);
      elMeuAv = novo;
    } else {
      campoNome.value = ler("chat-nome-tentado");
    }
  }

  formNome.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nome = campoNome.value.trim();
    if (nome.length < 2) { aviso("Escreva um nome com pelo menos 2 letras."); return; }
    gravar("chat-nome-tentado", nome);
    if (!mandar({ t: "nome", nome: nome })) aviso("Sem conexão com o chat. Tentando de novo…");
  });

  elMeuNome.addEventListener("click", function () {
    formMsg.hidden = true;
    formNome.hidden = false;
    campoNome.value = meuNome;
    campoNome.focus();
    campoNome.select();
  });

  /* --------------------------------------------------------- resposta */
  function responder(m) {
    respondendo = m ? { id: m.id, nome: m.nome, texto: m.texto } : null;
    elResposta.textContent = "";
    elResposta.hidden = !respondendo;
    if (!respondendo) return;
    var txt = document.createElement("div");
    txt.className = "chat__resposta-txt";
    txt.appendChild(span("chat__resposta-rot", "Respondendo a " + m.nome));
    txt.appendChild(span("chat__resposta-cit", m.texto));
    var fechar = document.createElement("button");
    fechar.type = "button";
    fechar.className = "chat__resposta-x";
    fechar.setAttribute("aria-label", "Cancelar a resposta");
    fechar.textContent = "×";
    fechar.addEventListener("click", function () { responder(null); campoTexto.focus(); });
    elResposta.appendChild(txt);
    elResposta.appendChild(fechar);
    var aberta = lista.querySelector(".chat__msg--aberta");
    if (aberta) aberta.classList.remove("chat__msg--aberta");
    if (!formMsg.hidden) campoTexto.focus();
  }

  /* --------------------------------------------------------- mensagem */
  formMsg.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var texto = campoTexto.value.trim();
    if (!texto) return;
    var pedido = { t: "msg", texto: texto };
    if (respondendo) pedido.resp = respondendo.id;
    if (!mandar(pedido)) { aviso("Sem conexão com o chat. Tentando de novo…"); return; }
    enviadasPorMim.push({ texto: texto.replace(/\s+/g, " "), ts: Date.now() });
    campoTexto.value = "";
    contar();
    responder(null);
    painelEmojis.hidden = true;
    btnEmoji.setAttribute("aria-expanded", "false");
    window.dataLayer && window.dataLayer.push({ event: "chat_mensagem" });
  });

  function contar() {
    var n = campoTexto.value.length;
    elContador.textContent = n >= 150 ? n + "/200" : "";
  }
  campoTexto.addEventListener("input", contar);

  function liberarEnvio() {
    // Só os botões: dá para ir escrevendo enquanto a conexão volta.
    var botoes = raiz.querySelectorAll(".chat__rodape button");
    for (var i = 0; i < botoes.length; i++) botoes[i].disabled = !conectado;
  }

  /* ----------------------------------------------------------- emojis */
  EMOJIS.forEach(function (e) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat__emoji";
    b.textContent = e;
    b.setAttribute("aria-label", "Inserir " + e);
    b.addEventListener("click", function () {
      var ini = campoTexto.selectionStart == null ? campoTexto.value.length : campoTexto.selectionStart;
      var fim = campoTexto.selectionEnd == null ? ini : campoTexto.selectionEnd;
      var novo = campoTexto.value.slice(0, ini) + e + campoTexto.value.slice(fim);
      if (novo.length > campoTexto.maxLength) return;
      campoTexto.value = novo;
      contar();
      campoTexto.focus();
      campoTexto.setSelectionRange(ini + e.length, ini + e.length);
    });
    painelEmojis.appendChild(b);
  });

  btnEmoji.addEventListener("click", function () {
    painelEmojis.hidden = !painelEmojis.hidden;
    btnEmoji.setAttribute("aria-expanded", String(!painelEmojis.hidden));
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    if (!painelEmojis.hidden) {
      painelEmojis.hidden = true;
      btnEmoji.setAttribute("aria-expanded", "false");
      btnEmoji.focus();
    } else if (respondendo) {
      responder(null);
    }
  });

  /* ---------------------------------------------------------- reações */
  var calmo = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  REACOES.forEach(function (r) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat__reacao";
    b.textContent = r.e;
    b.setAttribute("aria-label", "Reagir com " + r.nome);
    b.addEventListener("click", function () {
      if (!mandar({ t: "reacao", e: r.e })) return;
      reacoesMinhas[r.e] = (reacoesMinhas[r.e] || 0) + 1;
      voar(r.e);
      b.classList.remove("chat__reacao--pulo");
      void b.offsetWidth;
      b.classList.add("chat__reacao--pulo");
    });
    elReagir.appendChild(b);
  });

  function voarTodas(r) {
    Object.keys(r).forEach(function (e) {
      var n = r[e] - (reacoesMinhas[e] || 0);
      reacoesMinhas[e] = Math.max(0, (reacoesMinhas[e] || 0) - r[e]);
      for (var i = 0; i < Math.min(n, 6); i++) setTimeout(voar, i * 140, e);
    });
  }

  function voar(e) {
    if (calmo || document.hidden || elVoo.childElementCount > 40) return;
    var s = document.createElement("span");
    s.className = "chat__voando";
    s.textContent = e;
    s.style.setProperty("--x", (Math.random() * 60 - 30).toFixed(0) + "px");
    s.style.setProperty("--giro", (Math.random() * 30 - 15).toFixed(0) + "deg");
    s.style.setProperty("--dur", (1.8 + Math.random() * 0.9).toFixed(2) + "s");
    s.addEventListener("animationend", function () { s.remove(); });
    elVoo.appendChild(s);
  }

  /* ------------------------------------------------------------ início */
  meuNome = ler("chat-nome") || lerEntrada().nome || "";
  definirNome(meuNome);
  liberarEnvio();
  conectar();

  document.addEventListener("aula:entrou", function () {
    meuNome = ler("chat-nome") || lerEntrada().nome || "";
    definirNome(meuNome);
    var entrada = lerEntrada();
    mandar({ t: "entrar", uid: uid, nome: meuNome, chave: ler("chat-chave"), tel: entrada.tel, utm: entrada.utm });
  });
})();
