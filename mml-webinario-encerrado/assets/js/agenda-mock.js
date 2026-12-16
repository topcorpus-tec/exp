/* =========================================================================
   Copiado da página da Black (revisao-webnario/assets/js/agenda-mock.js)
   em 10/12/2026, sem mudanças: aqui ele mostra o Presente 1.

   Bônus 2 · Clube Agenda Cheia — mockup do WhatsApp (conversa animada, cópia do gerador de post)
   Roteiro: "oi" → perguntinhas → foto → imagem + legenda → baixar.
   - Começa quando o telefone aparece na tela; recomeça se sair antes do fim.
   - prefers-reduced-motion: mostra direto o resultado final.
   - Tocar na imagem do post abre o post ampliado.
   Para trocar a arte: POST_ART abaixo + o src do <img> no <dialog data-lightbox>.
   ========================================================================= */
(function () {
  "use strict";

  var POST_ART = "assets/img/agenda/postCriado.webp?v=1";
  var PHOTO_ART = "assets/img/agenda/fotoEnviada.webp?v=1";

  var root = document.querySelector("[data-mock]");
  if (!root) return;

  var screen   = root.querySelector(".gp-phone__screen");
  var chat     = root.querySelector("[data-wa-chat]");
  var msgs     = root.querySelector("[data-wa-msgs]");
  var inputBox = root.querySelector(".wa__input");
  var inputTxt = root.querySelector("[data-wa-input]");
  var bar      = root.querySelector(".wa__bar");
  var cam      = root.querySelector("[data-wa-cam]");
  var sendBtn  = root.querySelector("[data-wa-send]");
  var statusEl = root.querySelector("[data-wa-status]");
  var toast    = root.querySelector("[data-wa-toast]");
  var chip     = root.querySelector("[data-mock-chip]") || document.createElement("i");
  var steps    = [].slice.call(root.querySelectorAll("[data-mock-steps] li"));
  var replay   = root.querySelector("[data-mock-replay]") || document.createElement("button");
  var box      = document.querySelector("[data-lightbox]");

  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var token = 0;       // cada execução tem o seu; mudar cancela a anterior
  var finished = false;
  var clockEl  = root.querySelector("[data-wa-clock]");

  var CAPTION = [
    ["Seu corpo leve em uma sessão. 💜 A drenagem linfática é cuidado, é bem-estar e é leveza de verdade. ", ""],
    ["Já pensou em começar a semana se sentindo mais leve? Chama no WhatsApp e agenda o seu horário!", ""],
    ["#massoterapia #drenagemlinfatica", "tag"]
  ];

  /* ---------- utilidades ---------- */
  function sleep(ms, t) {
    return new Promise(function (res, rej) {
      if (reduce) return t === token ? res() : rej("cancel");
      setTimeout(function () { t === token ? res() : rej("cancel"); }, ms);
    });
  }
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }
  // Horário REAL do aparelho (formato do iOS: sem zero à esquerda na hora).
  function stamp() {
    var d = new Date(), m = d.getMinutes();
    return d.getHours() + ":" + (m < 10 ? "0" + m : m);
  }
  function tick() { if (clockEl) clockEl.textContent = stamp(); }
  tick();
  setInterval(tick, 10000);
  var CHECK = '<svg class="wa-m__ck" viewBox="0 0 16 11"><path d="M1 5.8l3.2 3.2L10.5 1.7M6 8.6l.9.9L13.6 1.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function scrollDown() {
    chat.scrollTo({ top: chat.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }
  function add(node) { msgs.appendChild(node); scrollDown(); return node; }

  function setStep(n) {
    steps.forEach(function (li, i) {
      li.classList.toggle("is-on", i + 1 === n);
      li.classList.toggle("is-done", i + 1 < n || (n > 4));
    });
  }
  function setTyping(on) {
    statusEl.textContent = on ? "digitando…" : "online";
    statusEl.classList.toggle("is-typing", on);
  }

  function tap(target) {
    if (reduce) return;
    var s = screen.getBoundingClientRect(), r = target.getBoundingClientRect();
    var d = el("span", "wa-tap");
    d.style.left = (r.left + r.width / 2 - s.left) + "px";
    d.style.top  = (r.top + r.height / 2 - s.top) + "px";
    screen.appendChild(d);
    target.classList.add("is-pressed");
    setTimeout(function () { d.remove(); }, 750);
  }

  /* ---------- balões ---------- */
  function bubble(kind, html, extra) {
    var read = kind === "out";
    var m = el("div", "wa-m wa-m--" + kind + (extra ? " " + extra : ""),
      html + '<span class="wa-m__t">' + stamp() + (read ? CHECK : "") + "</span>");
    add(m);
    return m;
  }
  function markRead(m, t) {
    var ck = m.querySelector(".wa-m__ck");
    return sleep(500, t).then(function () { if (ck) ck.classList.add("is-read"); });
  }

  // O usuário digita na barra e envia.
  function userSays(text, t, photo) {
    return (function () {
      if (reduce) return Promise.resolve();
      bar.classList.add("is-typing");
      inputBox.classList.add("has-text");
      setTyping(false);
      var i = 0;
      return new Promise(function (res, rej) {
        (function next() {
          if (t !== token) return rej("cancel");
          if (i <= text.length) { inputTxt.textContent = text.slice(0, i++); return setTimeout(next, 85); }
          res();
        })();
      }).then(function () { return sleep(350, t); })
        .then(function () { tap(sendBtn); return sleep(180, t); });
    })().then(function () {
      inputTxt.textContent = "";
      inputBox.classList.remove("has-text");
      bar.classList.remove("is-typing");
      sendBtn.classList.remove("is-pressed");
      var m = bubble("out", text);
      markRead(m, t).catch(function () {});
      return sleep(450, t);
    });
  }

  // O assistente "digita" e responde.
  function botSays(html, t, wait, extra) {
    var typing = el("div", "wa-m wa-m--in wa-typing", "<i></i><i></i><i></i>");
    if (!reduce) { setTyping(true); add(typing); }
    return sleep(wait == null ? 1100 : wait, t).then(function () {
      typing.remove();
      setTyping(false);
      return bubble("in", html, extra);
    });
  }

  /* ---------- cenas ---------- */
  function scenePhoto(t) {
    cam.classList.add("is-hint");
    return sleep(1100, t).then(function () {
      cam.classList.remove("is-hint");
      tap(cam);
      return sleep(450, t);
    }).then(function () {
      cam.classList.remove("is-pressed");
      var m = el("div", "wa-m wa-m--out wa-photo",
        '<span class="wa-photo__img">' + '<img src="' + PHOTO_ART + '" alt="" width="491" height="614" />' + '<span class="wa-m__t">' + stamp() + CHECK + "</span></span>");
      add(m);
      markRead(m, t).catch(function () {});
      return sleep(600, t);
    });
  }

  function sceneGenerate(t) {
    var g = el("div", "wa-m wa-m--in wa-gen",
      '<div class="wa-gen__t">Criando o seu post ✨</div>' +
      '<div class="wa-gen__row" data-g="1"><span class="wa-gen__dot"></span>Montando a arte</div>' +
      '<div class="wa-gen__row" data-g="2"><span class="wa-gen__dot"></span>Escrevendo a legenda</div>' +
      '<div class="wa-gen__bar"><i></i></div>');
    add(g);
    var rows = g.querySelectorAll(".wa-gen__row"), fill = g.querySelector(".wa-gen__bar i");
    function on(i) { rows[i].classList.add("is-on"); }
    function ok(i) { rows[i].classList.remove("is-on"); rows[i].classList.add("is-ok"); }
    on(0);
    if (!reduce) requestAnimationFrame(function () { requestAnimationFrame(function () { fill.style.width = "100%"; }); });
    return sleep(1100, t).then(function () { ok(0); on(1); return sleep(1100, t); })
      .then(function () { ok(1); return sleep(450, t); })
      .then(function () { g.remove(); });
  }

  function scenePost(t) {
    var img = el("div", "wa-post__img");
    img.innerHTML = '<img src="' + POST_ART + '" alt="Post gerado" width="491" height="614" />' +
      '<span class="wa-post__shine"></span>' +
      '<span class="wa-post__dl is-hint"><svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></span>';
    var cap = el("div", "wa-post__cap");
    var m = el("div", "wa-m wa-m--in wa-post");
    m.appendChild(img);
    m.appendChild(cap);
    m.insertAdjacentHTML("beforeend", '<span class="wa-m__t">' + stamp() + "</span>");
    add(m);
    setStep(4);

    var dl = img.querySelector(".wa-post__dl");
    var delay = 0;
    CAPTION.forEach(function (c) {
      var s = el("span", c[1], c[0]);
      s.style.animationDelay = (reduce ? 0 : 900 + delay) + "ms";
      cap.appendChild(s);
      delay += 650;
    });
    // a legenda empurra o balão: acompanha a rolagem enquanto entra
    var iv = setInterval(scrollDown, 250);
    return sleep(900 + delay + 500, t).then(function () {
      clearInterval(iv);
      scrollDown();
      dl.classList.remove("is-hint");
      tap(dl);
      return sleep(350, t);
    }).then(function () {
      dl.classList.remove("is-pressed");
      dl.classList.add("is-done");
      dl.innerHTML = '<svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      toast.classList.add("is-on");
      chip.classList.add("is-on");
      return sleep(2600, t);
    }).then(function () {
      toast.classList.remove("is-on");
    }).catch(function (e) { clearInterval(iv); throw e; });
  }

  /* ---------- roteiro ---------- */
  function resetChat() {
    msgs.innerHTML = "";
    inputTxt.textContent = "";
    inputBox.classList.remove("has-text");
    bar.classList.remove("is-typing");
    toast.classList.remove("is-on");
    chip.classList.remove("is-on");
    replay.hidden = true;
    setTyping(false);
    setStep(1);
  }

  function run() {
    var t = ++token;
    finished = false;
    resetChat();
    var QR = '<div class="wa-qr"><div class="wa-qr__b">Drenagem linfática</div><div class="wa-qr__b">Massagem relaxante</div><div class="wa-qr__b">Massagem modeladora</div></div>';

    sleep(250, t)
      .then(function () { return userSays("oi", t); })
      .then(function () { return botSays("Oi! 💜 Eu sou o assistente do <b>Clube Agenda Cheia</b>. Vou criar o seu post de hoje, é rapidinho. Qual é o seu nome?", t, 1300); })
      .then(function () { setStep(2); return sleep(700, t); })
      .then(function () { return userSays("Ana", t); })
      .then(function () { return botSays("Prazer, Ana. Qual massagem você quer divulgar hoje?", t, 1000); })
      .then(function () {
        var q = add(el("div", "wa-qr", QR.replace(/^<div class="wa-qr">|<\/div>$/g, "")));
        return sleep(1100, t).then(function () {
          var b = q.querySelector(".wa-qr__b");
          tap(b);
          return sleep(380, t).then(function () { q.classList.add("is-done"); return sleep(250, t); }).then(function () {
            q.remove();
            var m = bubble("out", "Drenagem linfática");
            markRead(m, t).catch(function () {});
            return sleep(450, t);
          });
        });
      })
      .then(function () { return botSays("Boa escolha! E qual é o seu @ do Instagram?", t, 1000); })
      .then(function () { return userSays("@massagemtopcorpus", t); })
      .then(function () { return botSays("Perfeito! Agora me manda uma foto sua ou do seu espaço 📸", t, 1000); })
      .then(function () { setStep(3); return scenePhoto(t); })
      .then(function () { return sceneGenerate(t); })
      .then(function () { return botSays("Pronto, Ana! ✨ Aqui está o seu post:", t, 700); })
      .then(function () { return scenePost(t); })
      .then(function () {
        /* Loop contínuo: segura o resultado um instante e recomeça sozinho (parado se a pessoa preferir menos movimento). */
        if (reduce) { finished = true; return; }
        return sleep(3500, t).then(function () { if (t === token) run(); });
      })
      .catch(function (e) { if (e !== "cancel") throw e; });
  }

  /* ---------- gatilhos ---------- */
  replay.addEventListener("click", run);

  // Toque na imagem do post → ampliado com botão de baixar
  msgs.addEventListener("click", function (e) {
    if (!finished || !box || !e.target.closest(".wa-post__img")) return;
    if (box.showModal) box.showModal();
  });
  msgs.addEventListener("keydown", function () {});
  if (box) box.addEventListener("click", function (e) { if (e.target === box) box.close(); });

  if (!("IntersectionObserver" in window)) { run(); return; }
  new IntersectionObserver(function (entries) {
    var vis = entries[0].isIntersecting;
    if (vis && !finished) run();
    else if (!vis && !finished) token++; // saiu antes do fim: cancela e recomeça ao voltar
  }, { threshold: 0.4 }).observe(root.querySelector(".gp-phone"));
})();
