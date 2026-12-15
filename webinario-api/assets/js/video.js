/* =========================================================================
   Vídeo do webinário: teaser até a hora da live, depois a live

   Tudo se configura no index.html, nos data-* da caixa do vídeo:
   - data-teaser: id do YouTube do teaser (roda em loop até a hora);
   - data-live:   id do YouTube da live;
   - data-inicio: dia e hora da live, com o fuso (-03:00 = Brasília).

   Antes da hora: o teaser toca sem som (o navegador só deixa vídeo
   começar sozinho assim), com a contagem regressiva por cima e o botão
   "Ativar o som". Na hora: a página troca para a live sozinha, sem a
   pessoa recarregar. Quem chega depois da hora já cai direto na live.

   A hora certa vem do servidor do site (cabeçalho Date da própria
   página), e não do relógio do celular, que pode estar adiantado ou
   atrasado.

   O player é o do YouTube, pelo domínio youtube-nocookie.com (não grava
   cookie de rastreio antes do play).
   ========================================================================= */
(function () {
  "use strict";

  var caixa = document.querySelector("[data-video]");
  if (!caixa) return;

  var TEASER = caixa.getAttribute("data-teaser");
  var LIVE = caixa.getAttribute("data-live");
  var inicioTexto = caixa.getAttribute("data-inicio");
  // Só no computador de teste: ?inicio=2026-12-08T15:40:00-03:00
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
    var teste = new URLSearchParams(location.search).get("inicio");
    if (teste) inicioTexto = teste;
  }
  var INICIO = Date.parse(inicioTexto);

  var alvo = caixa.querySelector("[data-video-player]");
  var elContagem = document.querySelector("[data-video-contagem]");
  var elQuando = document.querySelector("[data-video-quando]");
  var elFalta = document.querySelector("[data-video-falta]");
  var btnSom = caixa.querySelector("[data-video-som]");

  /* ------------------------------------------------------------ a hora */
  var desvio = 0;   // hora do servidor menos a hora do aparelho, em ms
  fetch(location.pathname, { method: "HEAD", cache: "no-store" })
    .then(function (r) {
      var d = Date.parse(r.headers.get("Date") || "");
      if (d) desvio = d - Date.now();
    })
    .catch(function () {});
  function agora() { return Date.now() + desvio; }
  function jaComecou() { return !INICIO || agora() >= INICIO; }

  // "hoje às 20h", "amanhã às 20h" ou "15/12 às 20h", no horário de Brasília.
  function quando() {
    var fuso = { timeZone: "America/Sao_Paulo" };
    var dia = function (t) { return new Date(t).toLocaleDateString("pt-BR", fuso); };
    var h = new Date(INICIO).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
    var hora = h.replace(/^0/, "").replace(/:00$/, "h").replace(":", "h");
    if (dia(INICIO) === dia(agora())) return "hoje às " + hora;
    if (dia(INICIO) === dia(agora() + 864e5)) return "amanhã às " + hora;
    return dia(INICIO).slice(0, 5) + " às " + hora;
  }

  function falta() {
    var s = Math.max(0, Math.floor((INICIO - agora()) / 1000));
    var d = Math.floor(s / 86400);
    var hh = Math.floor((s % 86400) / 3600);
    var mm = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    var dois = function (n) { return (n < 10 ? "0" : "") + n; };
    return (d ? d + "d " : "") + dois(hh) + ":" + dois(mm) + ":" + dois(ss);
  }

  /* ----------------------------------------------------------- o player */
  var player = null;
  var quadro = null;   // o iframe simples, quando a API do YouTube não carrega
  function endereco(id) {
    return "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&mute=1&playsinline=1&rel=0" +
           (id === TEASER ? "&loop=1&playlist=" + TEASER : "");
  }
  var atual = jaComecou() ? LIVE : TEASER;
  caixa.setAttribute("data-video-atual", atual === LIVE ? "live" : "teaser");

  window.onYouTubeIframeAPIReady = function () {
    player = new YT.Player(alvo, {
      host: "https://www.youtube-nocookie.com",
      videoId: atual,
      playerVars: {
        autoplay: 1,
        mute: 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3
      },
      events: {
        onReady: function (ev) {
          ev.target.mute();
          ev.target.playVideo();
          atualizar();
        },
        // No teaser, a legenda automática do YouTube ("[música]") entra
        // sozinha em alguns aparelhos; ela sai quando o vídeo começa.
        onApiChange: function (ev) {
          if (atual === TEASER && ev.target.unloadModule) ev.target.unloadModule("captions");
        },
        // O teaser recomeça quando acaba, até dar a hora da live.
        onStateChange: function (ev) {
          if (ev.data === YT.PlayerState.ENDED && atual === TEASER) {
            ev.target.seekTo(0);
            ev.target.playVideo();
          }
          if (ev.data === YT.PlayerState.PLAYING && atual === TEASER && ev.target.unloadModule) {
            ev.target.unloadModule("captions");
          }
        }
      }
    });
  };

  // O player nasce já na abertura da página: antes da entrada, o teaser
  // roda sem som no fundo desfocado, atrás da janela da entrada.
  var api = document.createElement("script");
  api.src = "https://www.youtube.com/iframe_api";
  api.async = true;
  document.head.appendChild(api);
  setTimeout(semApi, 10000);

  // Se a API do YouTube não carregar (bloqueador, rede ruim), entra o
  // vídeo direto, sem contagem nem botão de som.
  function semApi() {
    if (player || !alvo.isConnected) return;
    atual = jaComecou() ? LIVE : TEASER;
    var f = quadro = document.createElement("iframe");
    f.src = endereco(atual);
    f.title = "Vídeo da aula";
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.allowFullscreen = true;
    alvo.replaceWith(f);
  }

  function trocarParaLive() {
    atual = LIVE;
    caixa.setAttribute("data-video-atual", "live");
    if (player && player.loadVideoById) player.loadVideoById(LIVE);
    else if (quadro) quadro.src = endereco(LIVE);
    window.dataLayer && window.dataLayer.push({ event: "live_comecou" });
  }

  /* -------------------------------------------------- contagem e som */
  function atualizar() {
    var antes = !jaComecou();
    if (!antes && atual === TEASER) trocarParaLive();

    elContagem.hidden = !antes;
    if (antes) {
      elQuando.textContent = quando();
      elFalta.textContent = falta();
    }
    var mudo = player && player.isMuted ? player.isMuted() : false;
    btnSom.hidden = !mudo;
  }
  setInterval(atualizar, 1000);
  atualizar();

  btnSom.addEventListener("click", function () {
    if (!player || !player.unMute) return;
    player.unMute();
    player.setVolume(100);
    player.playVideo();
    btnSom.hidden = true;
    window.dataLayer && window.dataLayer.push({ event: "video_som" });
  });
})();
