/* =========================================================================
   Chat ao vivo do webinário: a parte da página

   O HTML do chat está no index.html (bloco <aside class="chat">); este
   arquivo liga as peças ao servidor do chat, que é um Worker da Cloudflare
   à parte (pasta /chat-servidor/ do repositório).

   - data-servidor, no <aside>: endereço wss:// do servidor;
   - data-sala: nome da sala. Webinário novo, sala nova: com o mesmo nome,
     quem chega vê as mensagens do webinário anterior.

   No navegador de cada pessoa ficam guardados o nome que ela escolheu e um
   código aleatório (chat-uid) que identifica o navegador para o bloqueio.

   Equipe: abrir a página com #equipe no fim do endereço. A página pede a
   chave uma vez e passa a mostrar, em cada mensagem, os botões de fixar,
   apagar e bloquear, e no topo do chat o modo lento.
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
                "👋 🙋 ❤️ 💜 💖 💕 ✨ 🔥 🎉 ✅ 💯 👀 🌸 🌷 💆 🤲").split(" ");
  var MAX_NA_TELA = 150;     // mensagens no máximo na lista (as velhas saem)
  var PERTO_DO_FIM = 80;     // px: abaixo disso, a lista acompanha as novas

  /* ---------------------------------------------------------------- peças */
  function peca(nome) { return raiz.querySelector("[data-chat-" + nome + "]"); }
  var lista = peca("lista");
  var elOnline = peca("online");
  var elStatus = peca("status");
  var elFixada = peca("fixada");
  var elNovas = peca("novas");
  var elVoo = peca("voo");
  var elAviso = peca("aviso");
  var formNome = peca("form-nome");
  var formMsg = peca("form");
  var campoNome = formNome.querySelector("input");
  var campoTexto = formMsg.querySelector("input");
  var elMeuNome = peca("meu-nome");
  var elMeuAv = peca("meu-av");
  var btnEmoji = peca("emoji-btn");
  var painelEmojis = peca("emojis");
  var elReagir = peca("reagir");
  var elEquipe = peca("equipe");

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

  if (location.hash === "#equipe" && !ler("chat-chave")) {
    var digitada = window.prompt("Chave da equipe do chat:");
    if (digitada) gravar("chat-chave", digitada.trim());
  }

  /* --------------------------------------------------------- o servidor */
  var servidor = raiz.getAttribute("data-servidor") || "";
  var sala = raiz.getAttribute("data-sala") || "webinario";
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
  var enviadasPorMim = [];       // textos que mandei há pouco, para marcar como "minha"
  var reacoesMinhas = {};        // as minhas já voaram na hora; não voam de novo

  function conectar() {
    if (!servidor) { status("Chat indisponível no momento."); return; }
    clearTimeout(timerVolta);
    status(tentativas ? "Reconectando…" : "Conectando…");
    try {
      ws = new WebSocket(servidor.replace(/\/$/, "") + "/sala/" + encodeURIComponent(sala));
    } catch (e) { voltarDepois(); return; }

    ws.onopen = function () {
      mandar({ t: "entrar", uid: uid, nome: meuNome, chave: ler("chat-chave") });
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
    status("Reconectando…");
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
        lista.textContent = "";
        (d.historico || []).forEach(function (m) { adicionar(m, false); });
        rolarParaOFim();
        mostrarFixada(d.fixada);
        online(d.online);
        mostrarLento(d.lento);
        liberarEnvio();
        break;
      case "msg":
        adicionar(d.m, true);
        break;
      case "apagada":
        (d.ids || []).forEach(function (id) {
          var li = lista.querySelector('[data-id="' + Number(id) + '"]');
          if (li) li.remove();
        });
        break;
      case "fixada":
        mostrarFixada(d.m);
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
  function adicionar(m, nova) {
    if (!m || !m.texto) return;

    var li = document.createElement("li");
    li.className = "chat__msg";
    li.setAttribute("data-id", m.id);
    if (m.equipe) li.classList.add("chat__msg--equipe");
    if (ehMinha(m)) li.classList.add("chat__msg--minha");

    li.appendChild(avatar(m.nome));

    var corpo = document.createElement("div");
    corpo.className = "chat__corpo";
    var nome = document.createElement("span");
    nome.className = "chat__nome";
    nome.textContent = m.nome;
    corpo.appendChild(nome);
    if (m.equipe) {
      var selo = document.createElement("span");
      selo.className = "chat__selo";
      selo.textContent = "Equipe";
      corpo.appendChild(selo);
    }
    var texto = document.createElement("span");
    texto.className = "chat__texto";
    texto.textContent = m.texto;
    corpo.appendChild(texto);
    li.appendChild(corpo);

    if (souEquipe && m.id > 0) li.appendChild(ferramentas(m));

    lista.appendChild(li);
    while (lista.children.length > MAX_NA_TELA) lista.removeChild(lista.firstElementChild);

    if (!nova) return;
    if (grudado || li.classList.contains("chat__msg--minha")) rolarParaOFim();
    else elNovas.hidden = false;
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

  // Bolinha com a inicial, na mesma cor sempre para o mesmo nome.
  function avatar(nome) {
    var av = document.createElement("span");
    av.className = "chat__av";
    av.setAttribute("aria-hidden", "true");
    var inicial = Array.from(String(nome || "?").trim())[0] || "?";
    av.textContent = inicial.toUpperCase();
    var h = 0;
    for (var i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) % 360;
    av.style.setProperty("--matiz", h);
    return av;
  }

  function pertoDoFim() {
    return lista.scrollHeight - lista.scrollTop - lista.clientHeight < PERTO_DO_FIM;
  }
  function rolarParaOFim() {
    lista.scrollTop = lista.scrollHeight;
    grudado = true;
    elNovas.hidden = true;
  }
  // "Grudado" = a pessoa está no fim da lista e quer acompanhar as novas.
  // Se ela subiu para ler, a lista para de andar e aparece o botão
  // "Novas mensagens".
  var grudado = true;
  lista.addEventListener("scroll", function () {
    grudado = pertoDoFim();
    if (grudado) elNovas.hidden = true;
  });
  elNovas.addEventListener("click", rolarParaOFim);

  // Quando o pé do chat muda de altura (aviso, painel de emojis, teclado do
  // celular), a lista encolhe: quem estava no fim continua no fim, e os
  // emojis voadores e o botão "Novas mensagens" sobem junto com o pé.
  var pe = raiz.querySelector(".chat__rodape");
  function medirPe() { raiz.style.setProperty("--chat-pe", pe.offsetHeight + "px"); }
  if (window.ResizeObserver) {
    new ResizeObserver(medirPe).observe(pe);
    new ResizeObserver(function () { if (grudado) lista.scrollTop = lista.scrollHeight; }).observe(lista);
  }
  medirPe();

  /* ------------------------------------------------------------ fixada */
  function mostrarFixada(m) {
    elFixada.textContent = "";
    if (!m) { elFixada.hidden = true; return; }
    var alfinete = document.createElement("span");
    alfinete.className = "chat__alfinete";
    alfinete.setAttribute("aria-hidden", "true");
    alfinete.textContent = "📌";
    var nome = document.createElement("span");
    nome.className = "chat__nome";
    nome.textContent = m.nome;
    var texto = document.createElement("span");
    texto.className = "chat__texto";
    texto.textContent = m.texto;
    var corpo = document.createElement("div");
    corpo.className = "chat__corpo";
    corpo.appendChild(nome);
    if (m.equipe) {
      var selo = document.createElement("span");
      selo.className = "chat__selo";
      selo.textContent = "Equipe";
      corpo.appendChild(selo);
    }
    corpo.appendChild(texto);
    elFixada.appendChild(alfinete);
    elFixada.appendChild(corpo);
    if (souEquipe) {
      var tirar = document.createElement("button");
      tirar.type = "button";
      tirar.className = "chat__ferr";
      tirar.textContent = "Desafixar";
      tirar.addEventListener("click", function () { mandar({ t: "desafixar" }); });
      elFixada.appendChild(tirar);
    }
    elFixada.hidden = false;
  }

  /* ------------------------------------------------- equipe: ferramentas */
  function ferramentas(m) {
    var caixa = document.createElement("span");
    caixa.className = "chat__ferramentas";
    [["Fixar", function () { mandar({ t: "fixar", id: m.id }); }],
     ["Apagar", function () { mandar({ t: "apagar", id: m.id }); }],
     ["Bloquear", function () {
       if (window.confirm("Bloquear " + m.nome + "? As mensagens dessa pessoa somem do chat e as próximas só ela vê.")) {
         mandar({ t: "bloquear", id: m.id });
       }
     }]
    ].forEach(function (par) {
      if (par[0] === "Bloquear" && m.equipe) return;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chat__ferr";
      b.textContent = par[0];
      b.addEventListener("click", par[1]);
      caixa.appendChild(b);
    });
    return caixa;
  }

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
      elMeuAv.replaceWith(elMeuAv = avatar(meuNome));
      elMeuAv.setAttribute("data-chat-meu-av", "");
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

  /* --------------------------------------------------------- mensagem */
  formMsg.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var texto = campoTexto.value.trim();
    if (!texto) return;
    if (!mandar({ t: "msg", texto: texto })) { aviso("Sem conexão com o chat. Tentando de novo…"); return; }
    enviadasPorMim.push({ texto: texto.replace(/\s+/g, " "), ts: Date.now() });
    campoTexto.value = "";
    painelEmojis.hidden = true;
    btnEmoji.setAttribute("aria-expanded", "false");
    window.dataLayer && window.dataLayer.push({ event: "chat_mensagem" });
  });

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
    if (ev.key === "Escape" && !painelEmojis.hidden) {
      painelEmojis.hidden = true;
      btnEmoji.setAttribute("aria-expanded", "false");
      btnEmoji.focus();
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
  definirNome(meuNome);
  liberarEnvio();
  conectar();
})();
