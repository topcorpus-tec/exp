/* =========================================================================
   Página de vendas do webinário · Método Mãos Lucrativas

     1. botões de compra ([data-checkout])
     2. prazo dos presentes (data-prazo no <html>) e contagens ([data-cont]);
        depois dele, a contagem até quarta 23h59 (data-quarta, [data-cq])
     3. entradas suaves ao rolar ([data-rv])
     4. barra fixa: aparece quando nenhum botão de compra está na tela
     5. carrossel das técnicas, que passa sozinho no celular
     6. perguntas: abrir uma fecha as outras

   O celular do Clube Agenda Cheia tem o próprio arquivo (agenda-mock.js).
   Carregar com defer.
   ========================================================================= */
(function () {
  "use strict";

  /* =======================================================================
     1. DESTINO DA COMPRA

     Duas ofertas na Hotmart, as duas de R$ 297:
       - segunda o dia todo, até 23h59 (com os 3 presentes): ime7gde5
       - fora disso (com os 2 bônus, até quarta 23h59): wso17iok
     Os botões ([data-checkout]) vão para a oferta do momento. Como nas
     outras páginas do repo, o link vai puro e o GTM cola nele os parâmetros
     da visita (utm, sck...). Se a segunda acabar com a página aberta, os
     botões trocam sozinhos para a oferta de quarta (poeDestino é chamada de
     novo no item 2) e só o off muda, sem perder o que o GTM colou.
     ======================================================================= */
  // links com a aparência da página de pagamento (checkoutMode=10), a pedido
  // do Daniel em 14/12
  var CHECKOUT_SEGUNDA = "https://pay.hotmart.com/U95068016I?off=ime7gde5&checkoutMode=10";
  var CHECKOUT_QUARTA = "https://pay.hotmart.com/U95068016I?off=wso17iok&checkoutMode=10";

  var reduzido = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var temIO = "IntersectionObserver" in window;

  var botoes = [].slice.call(document.querySelectorAll("[data-checkout]"));
  var oferta = "";
  function poeDestino() {
    var url = document.documentElement.classList.contains("prazo-acabou") ? CHECKOUT_QUARTA : CHECKOUT_SEGUNDA;
    var base = url.split("?")[0];
    oferta = /[?&]off=([^&]+)/.exec(url)[1];
    botoes.forEach(function (a) {
      if (a.href.indexOf(base) === 0) {
        var atual = new URL(a.href);
        atual.searchParams.set("off", oferta);
        atual.searchParams.set("checkoutMode", "10");
        a.href = atual.toString();
      } else {
        a.href = url;
      }
    });
  }
  poeDestino();
  botoes.forEach(function (a) {
    a.addEventListener("click", function () {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: "clique_checkout",
        pagina: "mml-webinario",
        oferta: oferta,
        rotulo: (a.textContent || "").replace(/\s+/g, " ").trim()
      });
    });
  });

  /* =======================================================================
     2. PRAZO DOS PRESENTES

     A data fica no <html data-prazo="...">. Até ela, as contagens andam;
     passou, a página troca de estado sem recarregar: some tudo o que tem
     [data-ate-prazo] (CSS, pela classe prazo-acabou), aparece o que tem
     [data-depois-prazo], os textos com data-depois trocam para a versão
     dos 2 bônus exclusivos e começa a contagem até quarta 23h59 (data-quarta
     no <html>), em dias, horas e minutos. Se a quarta passar com a página
     aberta, a contagem segue para a quarta seguinte. E se chegar segunda
     00h00 (data-volta) com a página aberta, ela recarrega para entrar com os
     3 presentes e o checkout de segunda.
     ======================================================================= */
  var raiz = document.documentElement;
  var prazo = Date.parse(raiz.getAttribute("data-prazo") || "");
  var contadores = [].slice.call(document.querySelectorAll("[data-cont]"));
  var p2 = function (n) { return (n < 10 ? "0" : "") + n; };

  var quarta = Date.parse(raiz.getAttribute("data-quarta") || "");
  var contQuarta = [].slice.call(document.querySelectorAll("[data-cq]"));
  var relogioQuarta = 0;
  var volta = Date.parse(raiz.getAttribute("data-volta") || "");
  // quinta 00h00: com a página aberta, recarrega para entrar com a faixa das
  // matrículas encerradas (o script do <head> decide o estado)
  var encerra = Date.parse(raiz.getAttribute("data-encerra") || "");
  var encerrado = raiz.classList.contains("encerrado");

  function tiqueQuarta() {
    var agora = Date.now();
    if (volta && agora >= volta) { clearInterval(relogioQuarta); location.reload(); return; }
    if (!encerrado && encerra && agora >= encerra) { clearInterval(relogioQuarta); location.reload(); return; }
    while (quarta - agora <= 0) quarta += 7 * 864e5;
    var s = Math.floor((quarta - agora) / 1000);
    var d = Math.floor(s / 86400), h = p2(Math.floor(s / 3600) % 24), m = p2(Math.floor(s / 60) % 60);
    contQuarta.forEach(function (el) {
      var k = el.getAttribute("data-cq");
      el.textContent = k === "d" ? d : k === "h" ? h : k === "m" ? m :
        k === "rot" ? (d === 1 ? "dia" : "dias") : (d ? d + "d " : "") + h + "h " + m + "m";
    });
  }

  function acabou() {
    raiz.classList.add("prazo-acabou");
    poeDestino();
    [].slice.call(document.querySelectorAll("[data-depois]")).forEach(function (el) {
      el.textContent = encerrado && el.hasAttribute("data-depois-enc") ? el.getAttribute("data-depois-enc") : el.getAttribute("data-depois");
    });
    if (quarta && !relogioQuarta) {
      tiqueQuarta();
      relogioQuarta = setInterval(tiqueQuarta, 1000);
    }
  }

  function tique() {
    var falta = prazo - Date.now();
    if (falta <= 0) { acabou(); return false; }
    var s = Math.floor(falta / 1000);
    // horas corridas (passa de 24 se o prazo for de outro dia)
    var v = { h: p2(Math.floor(s / 3600)), m: p2(Math.floor(s / 60) % 60), s: p2(s % 60) };
    contadores.forEach(function (el) { el.textContent = v[el.getAttribute("data-cont")]; });
    return true;
  }

  if (!prazo) {
    acabou(); // sem data válida, nada de contagem nem de presente com prazo
  } else if (tique()) {
    var relogio = setInterval(function () { if (!tique()) clearInterval(relogio); }, 1000);
  }

  /* =======================================================================
     3. ENTRADAS SUAVES
     ======================================================================= */
  var alvos = [].slice.call(document.querySelectorAll("[data-rv]"));
  if (!temIO || reduzido) {
    alvos.forEach(function (el) { el.classList.add("in"); });
  } else {
    var io = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    alvos.forEach(function (el) { io.observe(el); });
  }

  /* Como na Black: as faixas, a luz e os arcos do topo param quando o topo
     sai da tela (não gastam bateria com o que ninguém está vendo). */
  var topoHero = document.querySelector(".hero");
  if (topoHero && temIO) {
    new IntersectionObserver(function (en) {
      topoHero.classList.toggle("is-off", !en[0].isIntersecting);
    }).observe(topoHero);
  }

  /* =======================================================================
     4. BARRA FIXA

     Some enquanto algum botão de compra, a caixa do preço ou o rodapé está
     na tela, e também no alto da página (o botão do topo já está ali).
     ======================================================================= */
  var barra = document.querySelector("[data-barra]");
  if (barra && temIO) {
    var vistos = new Set();
    var hero = document.querySelector(".hero");
    var atualiza = function () { barra.classList.toggle("is-on", vistos.size === 0); };
    var io2 = new IntersectionObserver(function (en) {
      en.forEach(function (e) { if (e.isIntersecting) vistos.add(e.target); else vistos.delete(e.target); });
      atualiza();
    });
    [].slice.call(document.querySelectorAll("main [data-checkout], .preco__caixa, .rodape")).forEach(function (el) { io2.observe(el); });
    if (hero) io2.observe(hero);
  }

  /* =======================================================================
     5. CARROSSEL DAS TÉCNICAS (celular)

     A faixa rola de lado com o dedo (scroll-snap). Sozinha, ela avança um
     cartão a cada 5 s enquanto está na tela; um toque pausa por 8 s. No
     computador os três cartões ficam lado a lado e nada disso roda.
     ======================================================================= */
  [].slice.call(document.querySelectorAll("[data-carrossel]")).forEach(function (car) {
    var faixa = car.querySelector("[data-carrossel-faixa]");
    var pontos = car.querySelector("[data-carrossel-pontos]");
    if (!faixa) return;
    var cartoes = [].slice.call(faixa.children);
    var marcas = cartoes.map(function () {
      var s = document.createElement("span");
      pontos && pontos.appendChild(s);
      return s;
    });

    var atual = 0;
    function marca() {
      var centro = faixa.scrollLeft + faixa.clientWidth / 2;
      var melhor = 0, dist = Infinity;
      cartoes.forEach(function (c, i) {
        var d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - centro);
        if (d < dist) { dist = d; melhor = i; }
      });
      atual = melhor;
      marcas.forEach(function (m, i) { m.classList.toggle("is-on", i === atual); });
    }
    faixa.addEventListener("scroll", function () { window.requestAnimationFrame(marca); }, { passive: true });
    marca();

    if (reduzido) return;
    var visivel = false, pausaAte = 0;
    var rolavel = function () { return faixa.scrollWidth > faixa.clientWidth + 4; };
    function pausa() { pausaAte = Date.now() + 8000; }
    faixa.addEventListener("touchstart", pausa, { passive: true });
    faixa.addEventListener("pointerdown", pausa);
    if (temIO) new IntersectionObserver(function (en) { visivel = en[0].isIntersecting; }, { threshold: 0.5 }).observe(faixa);
    setInterval(function () {
      if (!visivel || !rolavel() || Date.now() < pausaAte || document.hidden) return;
      var prox = cartoes[(atual + 1) % cartoes.length];
      faixa.scrollTo({ left: prox.offsetLeft - (faixa.clientWidth - prox.offsetWidth) / 2, behavior: "smooth" });
    }, 5000);
  });

  /* =======================================================================
     5b. LINHAS DOS FUNDOS CLAROS

     Uma linha a cada ~110 px em cada seção clara. Cada uma recebe uma
     duração (9 a 18 s) e um começo (fase) sorteados, então o brilho
     dourado desce por elas em momentos diferentes, sem padrão.
     ======================================================================= */
  [].slice.call(document.querySelectorAll(".sec--clara")).forEach(function (sec) {
    var caixa = document.createElement("div");
    caixa.className = "linhas";
    caixa.setAttribute("aria-hidden", "true");
    var n = Math.max(4, Math.round(sec.clientWidth / 110));
    for (var i = 0; i < n; i++) {
      var linha = document.createElement("span");
      var dur = 9 + Math.random() * 9;
      linha.style.left = ((i + 0.5) * 100 / n).toFixed(3) + "%";
      linha.style.setProperty("--dur", dur.toFixed(2) + "s");
      linha.style.setProperty("--atraso", (-Math.random() * dur).toFixed(2) + "s");
      caixa.appendChild(linha);
    }
    sec.insertBefore(caixa, sec.firstChild);
  });

  /* =======================================================================
     6. PERGUNTAS
     ======================================================================= */
  var itens = [].slice.call(document.querySelectorAll(".faq__item"));
  itens.forEach(function (d) {
    d.addEventListener("toggle", function () {
      if (d.open) itens.forEach(function (o) { if (o !== d) o.open = false; });
    });
  });
})();
