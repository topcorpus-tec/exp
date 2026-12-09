/* =========================================================================
   Entrada da aula: nome + WhatsApp antes de assistir

   Pedido de 08/12/2026: para assistir, a pessoa informa o nome e o
   WhatsApp (com o +55 já preenchido). O nome é o que aparece no chat; o
   WhatsApp nunca aparece, vai só para a lista de inscritas da equipe (ver
   chat-servidor/src/index.js, "Inscritas").

   Fica guardado no navegador (aula-entrada): quem volta entra direto, sem
   preencher de novo. O script do <head> põe a classe "entrou" no <html>
   antes de a página aparecer; sem ela, o CSS mostra o formulário numa
   janela por cima da página da aula, que fica desfocada no fundo. Atrás
   da janela a página fica "inerte": não dá para clicar nem chegar nela
   pelo teclado.

   Ao entrar, este arquivo avisa o chat (evento "aula:entrou"), que passa
   a usar o nome da pessoa e manda o WhatsApp para a lista de inscritas.

   As UTMs da primeira visita ficam guardadas e vão junto com a inscrição.
   ========================================================================= */
(function () {
  "use strict";

  var raiz = document.documentElement;
  var form = document.querySelector("[data-entrada-form]");
  if (!form) return;

  var campoNome = form.querySelector('[name="nome"]');
  var campoTel = form.querySelector('[name="tel"]');
  var elErro = form.querySelector("[data-entrada-erro]");
  var elQuando = document.querySelector("[data-entrada-quando]");
  var fundo = document.querySelectorAll(".topo, .titulo, .palco, .rodape");
  function inerte(sim) {
    for (var i = 0; i < fundo.length; i++) {
      if (sim) fundo[i].setAttribute("inert", ""); else fundo[i].removeAttribute("inert");
    }
  }
  if (!raiz.classList.contains("entrou")) inerte(true);

  function ler(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function gravar(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ------------------------------------------------------------ UTMs */
  var CAMPOS_UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  (function guardarUtm() {
    var q = new URLSearchParams(location.search);
    var utm = {};
    var tem = false;
    CAMPOS_UTM.forEach(function (k) { var v = q.get(k); if (v) { utm[k] = v.slice(0, 100); tem = true; } });
    if (tem && !ler("aula-utm")) gravar("aula-utm", JSON.stringify(utm));
  })();

  /* ------------------------------------------- "Ao vivo hoje às 20h" */
  var video = document.querySelector("[data-video]");
  var inicio = video ? Date.parse(video.getAttribute("data-inicio")) : NaN;
  if (elQuando && inicio) {
    var fuso = { timeZone: "America/Sao_Paulo" };
    var dia = function (t) { return new Date(t).toLocaleDateString("pt-BR", fuso); };
    var h = new Date(inicio).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
    var hora = h.replace(/^0/, "").replace(/:00$/, "h").replace(":", "h");
    var quando = dia(inicio) === dia(Date.now()) ? "hoje às " + hora
               : dia(inicio) === dia(Date.now() + 864e5) ? "amanhã às " + hora
               : dia(inicio).slice(0, 5) + " às " + hora;
    // Depois da live (a aula dura 1h16; 2 h de folga), não é mais "ao vivo":
    // fica só "Aula prática", sem o ponto vermelho.
    var acabou = Date.now() >= inicio + 2 * 3600e3;
    elQuando.textContent = acabou ? "Aula prática" : Date.now() >= inicio ? "Ao vivo agora" : "Ao vivo " + quando;
    var ponto = document.querySelector(".entrada__ponto");
    if (acabou && ponto) ponto.hidden = true;
  }

  /* --------------------------------------------------- máscara do WhatsApp */
  // Brasil: +55 (12) 99999-8888. Outro país: + e os dígitos.
  function formatar(v) {
    var d = v.replace(/\D/g, "");
    if (!d) return "+";
    if (d.indexOf("55") !== 0) return "+" + d.slice(0, 15);
    var n = d.slice(2, 13);
    var s = "+55";
    if (n.length) s += " (" + n.slice(0, 2) + (n.length >= 2 ? ")" : "");
    var resto = n.slice(2);
    if (resto) {
      var corte = resto.length > 8 ? 5 : 4;
      s += " " + resto.slice(0, corte) + (resto.length > corte ? "-" + resto.slice(corte) : "");
    }
    return s;
  }

  var digitosAntes = "";
  campoTel.addEventListener("beforeinput", function () { digitosAntes = campoTel.value.replace(/\D/g, ""); });
  campoTel.addEventListener("input", function (ev) {
    var d = campoTel.value.replace(/\D/g, "");
    // Apagar um parêntese ou traço não apaga dígito nenhum: aí sai o último
    // dígito, senão a máscara devolveria o mesmo texto e o apagar "travaria".
    if (ev.inputType && ev.inputType.indexOf("delete") === 0 && d === digitosAntes) d = d.slice(0, -1);
    campoTel.value = formatar(d);
    campoTel.setSelectionRange(campoTel.value.length, campoTel.value.length);
  });
  campoTel.addEventListener("focus", function () {
    if (!campoTel.value || campoTel.value === "+") campoTel.value = "+55 ";
  });

  function telValido(v) {
    var d = v.replace(/\D/g, "");
    if (d.indexOf("55") === 0) {
      var n = d.slice(2);
      if (n.length !== 10 && n.length !== 11) return false;
      if (n[0] === "0" || n[1] === "0") return false;   // DDD vai de 11 a 99
      if (n.length === 11 && n[2] !== "9") return false; // celular começa com 9
      return true;
    }
    return d.length >= 8 && d.length <= 15;
  }

  /* ----------------------------------------------------------- envio */
  function erro(texto, campo) {
    elErro.textContent = texto;
    elErro.hidden = !texto;
    if (campo) { campo.setAttribute("aria-invalid", "true"); campo.focus(); }
  }
  [campoNome, campoTel].forEach(function (c) {
    c.addEventListener("input", function () { c.removeAttribute("aria-invalid"); erro(""); });
  });

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nome = campoNome.value.replace(/\s+/g, " ").trim();
    if (nome.replace(/[^\p{L}]/gu, "").length < 2) return erro("Digite seu nome.", campoNome);
    if (!telValido(campoTel.value)) return erro("Digite seu WhatsApp com DDD.", campoTel);

    var utm = {};
    try { utm = JSON.parse(ler("aula-utm") || "{}"); } catch (e) {}
    gravar("aula-entrada", JSON.stringify({
      nome: nome.slice(0, 30),
      tel: "+" + campoTel.value.replace(/\D/g, ""),
      utm: utm,
      ts: Date.now()
    }));
    // O nome do chat passa a ser o da entrada.
    gravar("chat-nome", nome.slice(0, 30));

    raiz.classList.add("entrou");
    inerte(false);
    window.scrollTo(0, 0);
    window.dataLayer && window.dataLayer.push({ event: "aula_entrou" });
    document.dispatchEvent(new Event("aula:entrou"));
  });
})();
