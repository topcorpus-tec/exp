/* =========================================================================
   Chat ao vivo do webinário: servidor (Cloudflare Worker + Durable Object)

   Cada webinário é uma sala com nome próprio, pedida no endereço:
       wss://<este worker>/sala/<nome-da-sala>
   Todas as pessoas que abrem a página entram na mesma sala, venham do
   exp-fb, do exp-gg ou do exp-org.

   Conversa (JSON pelo WebSocket):

   página -> servidor
     { t: "entrar", uid, nome?, chave? }  primeira coisa ao conectar
     { t: "nome", nome }                  escolhe ou troca o nome
     { t: "msg", texto }                  manda uma mensagem
     { t: "reacao", e }                   manda um emoji voador
     só a equipe (quem entrou com a chave certa):
     { t: "apagar", id }   { t: "fixar", id }   { t: "desafixar" }
     { t: "bloquear", id } { t: "lento", s }

   servidor -> página
     { t: "bemvindo", equipe, historico, fixada, online, lento }
     { t: "msg", m }        m = { id, nome, texto, ts, equipe }
     { t: "apagada", ids }  { t: "fixada", m|null }  { t: "lento", s }
     { t: "reacoes", r }    r = { "❤️": 3, "👏": 1 } (somadas a cada 0,7 s)
     { t: "online", n }     quantas pessoas estão com a página aberta
     { t: "erro", motivo }  aviso só para quem mandou

   Moderação
   - Ninguém além da equipe manda link nem telefone (anti-spam e para
     ninguém puxar as alunas para fora).
   - Nomes como "Equipe", "TopCorpus" e "Ana Martha" são reservados para
     ninguém se passar pela equipe.
   - Palavrão e mensagem de quem foi bloqueado não vão para os outros: a
     própria pessoa vê a mensagem dela normalmente, só os outros não.
     Assim quem foi bloqueado não percebe e não tenta de novo com outro
     nome.
   - O bloqueio é pelo navegador da pessoa, não pelo IP: no celular, muita
     gente sai pelo mesmo IP da operadora, e bloquear o IP calaria quem
     não fez nada.
   ========================================================================= */
import { DurableObject } from "cloudflare:workers";

const LIMITE_TEXTO = 200;
const LIMITE_NOME = 30;
const HISTORICO = 50;          // mensagens que quem chega recebe
const GUARDAR = 3000;          // mensagens guardadas por sala
const LENTO_PADRAO = 3;        // segundos entre duas mensagens da mesma pessoa
const REACOES = ["❤️", "😂", "👏", "🙏", "😮", "🔥"];
const REACOES_JANELA = 4000;   // no máximo 8 reações a cada 4 s por pessoa
const REACOES_MAX = 8;

const RESERVADOS = /(equipe|topcorpus|top corpus|ana martha|anamartha|suporte|moderador|admin)/;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|br|io|ly|me|app|site|online|link|info|xyz|shop|store)\b|@[a-z0-9_.]{3,})/i;
const TELEFONE = /(?:\d[\s().-]{0,2}){8,}/;   // 8 dígitos ou mais, com ou sem separador
const PALAVRAO = /\b(porra|caralh\w*|puta|putas|puto|merda|foda|fodase|foder|fdp|vtnc|tnc|pqp|arrombad\w*|cuzao|buceta|viado|viadinho|piranha|vagabund\w*)\b/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/sala\/([a-z0-9-]{1,40})$/);
    if (!m) return new Response("chat do webinário: ok", { status: url.pathname === "/" ? 200 : 404 });

    if (req.headers.get("Upgrade") !== "websocket") {
      return new Response("Esta sala só aceita WebSocket.", { status: 426 });
    }
    const origem = req.headers.get("Origin") || "";
    const permitidas = String(env.ORIGENS || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!permitidas.includes(origem)) {
      return new Response("Origem não permitida.", { status: 403 });
    }

    const sala = env.SALAS.get(env.SALAS.idFromName(m[1]));
    return sala.fetch(req);
  },
};

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT, nome TEXT, texto TEXT, ts INTEGER,
      equipe INTEGER DEFAULT 0, apagada INTEGER DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bloqueados (uid TEXT PRIMARY KEY, ts INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS estado (k TEXT PRIMARY KEY, v TEXT)`);

    // A página manda "ping" a cada 25 s para a conexão não cair por falta de
    // uso; a Cloudflare responde sozinha, sem acordar a sala.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));

    // Estes dois vivem só na memória: se a sala dormir, recomeçam do zero.
    this.reacoesPendentes = {};
    this.timerReacoes = null;
    this.timerOnline = null;
  }

  async fetch() {
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    this.ctx.acceptWebSocket(servidor);
    servidor.serializeAttachment({ uid: "", nome: "", equipe: false, ultima: 0, rj: 0, rn: 0 });
    this.agendarOnline();
    return new Response(null, { status: 101, webSocket: cliente });
  }

  async webSocketMessage(ws, bruto) {
    if (typeof bruto !== "string" || bruto.length > 2000) return;
    let d;
    try { d = JSON.parse(bruto); } catch (e) { return; }
    if (!d || typeof d.t !== "string") return;

    const eu = ws.deserializeAttachment() || {};

    if (d.t === "entrar") return this.entrar(ws, eu, d);
    if (!eu.uid) return; // tudo o mais só depois de entrar

    if (d.t === "nome") return this.trocarNome(ws, eu, d.nome);
    if (d.t === "msg") return this.mensagem(ws, eu, d.texto);
    if (d.t === "reacao") return this.reacao(ws, eu, d.e);

    if (!eu.equipe) return;
    if (d.t === "apagar") return this.apagar([Number(d.id)]);
    if (d.t === "fixar") return this.fixar(Number(d.id));
    if (d.t === "desafixar") return this.desafixar();
    if (d.t === "bloquear") return this.bloquear(Number(d.id));
    if (d.t === "lento") return this.mudarLento(Number(d.s));
  }

  async webSocketClose(ws) {
    try { ws.close(1000, "tchau"); } catch (e) {}
    this.agendarOnline();
  }

  async webSocketError() {
    this.agendarOnline();
  }

  /* ---------------------------------------------------------------- entrada */
  entrar(ws, eu, d) {
    eu.uid = /^[a-z0-9]{8,40}$/i.test(String(d.uid || "")) ? String(d.uid) : crypto.randomUUID().replace(/-/g, "");

    const chave = String(d.chave || "");
    eu.equipe = Boolean(chave && this.env.CHAVE_EQUIPE && chave === this.env.CHAVE_EQUIPE);

    const nome = limpar(d.nome, LIMITE_NOME);
    eu.nome = nome && (eu.equipe || this.nomeLivre(nome)) ? nome : "";
    ws.serializeAttachment(eu);

    const historico = this.sql
      .exec(`SELECT id, nome, texto, ts, equipe FROM msgs WHERE apagada = 0 ORDER BY id DESC LIMIT ?`, HISTORICO)
      .toArray()
      .reverse()
      .map(paraPagina);

    enviar(ws, {
      t: "bemvindo",
      uid: eu.uid,
      nome: eu.nome,
      equipe: eu.equipe,
      chaveErrada: Boolean(chave) && !eu.equipe,
      historico,
      fixada: this.lerEstado("fixada"),
      online: this.ctx.getWebSockets().length,
      lento: this.lento(),
    });
  }

  trocarNome(ws, eu, bruto) {
    const nome = limpar(bruto, LIMITE_NOME);
    if (Array.from(nome).length < 2) return enviar(ws, { t: "erro", motivo: "Escreva um nome com pelo menos 2 letras." });
    if (!eu.equipe && !this.nomeLivre(nome)) {
      return enviar(ws, { t: "erro", motivo: "Esse nome é reservado para a equipe. Escolha outro." });
    }
    eu.nome = nome;
    ws.serializeAttachment(eu);
    enviar(ws, { t: "nome", nome });
  }

  nomeLivre(nome) {
    return !RESERVADOS.test(normalizar(nome));
  }

  /* --------------------------------------------------------------- mensagem */
  mensagem(ws, eu, bruto) {
    if (!eu.nome) return enviar(ws, { t: "erro", motivo: "Escolha um nome para comentar." });
    const texto = limpar(bruto, LIMITE_TEXTO);
    if (!texto) return;

    const agora = Date.now();
    if (!eu.equipe) {
      const espera = this.lento() * 1000 - (agora - (eu.ultima || 0));
      if (espera > 0) {
        return enviar(ws, { t: "erro", motivo: `Modo lento: aguarde ${Math.ceil(espera / 1000)} s para mandar outra mensagem.` });
      }
      if (LINK.test(texto) || TELEFONE.test(texto)) {
        return enviar(ws, { t: "erro", motivo: "Links, @ e telefones não são permitidos no chat." });
      }
    }
    eu.ultima = agora;
    ws.serializeAttachment(eu);

    // Bloqueado ou palavrão: só a própria pessoa vê (ver o topo do arquivo).
    const escondida = !eu.equipe && (this.bloqueado(eu.uid) || PALAVRAO.test(normalizar(texto)));
    if (escondida) {
      return this.paraMim(eu.uid, { t: "msg", m: { id: -agora, nome: eu.nome, texto, ts: agora, equipe: false } });
    }

    const linha = this.sql
      .exec(`INSERT INTO msgs (uid, nome, texto, ts, equipe) VALUES (?, ?, ?, ?, ?) RETURNING id`,
        eu.uid, eu.nome, texto, agora, eu.equipe ? 1 : 0)
      .one();
    const m = { id: linha.id, nome: eu.nome, texto, ts: agora, equipe: eu.equipe };
    this.enviarTodos({ t: "msg", m });

    if (linha.id % 200 === 0) {
      this.sql.exec(`DELETE FROM msgs WHERE id <= ?`, linha.id - GUARDAR);
    }
  }

  bloqueado(uid) {
    return this.sql.exec(`SELECT 1 FROM bloqueados WHERE uid = ?`, uid).toArray().length > 0;
  }

  // Manda só para as abas abertas da própria pessoa.
  paraMim(uid, obj) {
    const s = JSON.stringify(obj);
    for (const outro of this.ctx.getWebSockets()) {
      const a = outro.deserializeAttachment() || {};
      if (a.uid === uid) { try { outro.send(s); } catch (e) {} }
    }
  }

  /* ---------------------------------------------------------------- reações */
  reacao(ws, eu, e) {
    if (!REACOES.includes(e)) return;
    const agora = Date.now();
    if (agora - (eu.rj || 0) > REACOES_JANELA) { eu.rj = agora; eu.rn = 0; }
    if (eu.rn >= REACOES_MAX) return;
    eu.rn += 1;
    ws.serializeAttachment(eu);

    this.reacoesPendentes[e] = (this.reacoesPendentes[e] || 0) + 1;
    if (this.timerReacoes) return;
    this.timerReacoes = setTimeout(() => {
      const r = this.reacoesPendentes;
      this.reacoesPendentes = {};
      this.timerReacoes = null;
      this.enviarTodos({ t: "reacoes", r });
    }, 700);
  }

  /* ------------------------------------------------------------- moderação */
  apagar(ids) {
    const validos = ids.filter((id) => Number.isInteger(id) && id > 0);
    if (!validos.length) return;
    for (const id of validos) this.sql.exec(`UPDATE msgs SET apagada = 1 WHERE id = ?`, id);
    const fixada = this.lerEstado("fixada");
    if (fixada && validos.includes(fixada.id)) this.desafixar();
    this.enviarTodos({ t: "apagada", ids: validos });
  }

  fixar(id) {
    const linha = this.sql
      .exec(`SELECT id, nome, texto, ts, equipe FROM msgs WHERE id = ? AND apagada = 0`, id)
      .toArray()[0];
    if (!linha) return;
    const m = paraPagina(linha);
    this.gravarEstado("fixada", m);
    this.enviarTodos({ t: "fixada", m });
  }

  desafixar() {
    this.sql.exec(`DELETE FROM estado WHERE k = 'fixada'`);
    this.enviarTodos({ t: "fixada", m: null });
  }

  // Bloqueia quem escreveu a mensagem e apaga tudo o que essa pessoa já
  // mandou na sala.
  bloquear(id) {
    const linha = this.sql.exec(`SELECT uid, equipe FROM msgs WHERE id = ?`, id).toArray()[0];
    if (!linha || linha.equipe) return;
    this.sql.exec(`INSERT OR REPLACE INTO bloqueados (uid, ts) VALUES (?, ?)`, linha.uid, Date.now());
    const ids = this.sql
      .exec(`SELECT id FROM msgs WHERE uid = ? AND apagada = 0`, linha.uid)
      .toArray()
      .map((l) => l.id);
    this.apagar(ids);
  }

  mudarLento(s) {
    if (!Number.isFinite(s)) return;
    const segundos = Math.max(0, Math.min(120, Math.round(s)));
    this.gravarEstado("lento", segundos);
    this.enviarTodos({ t: "lento", s: segundos });
  }

  lento() {
    const v = this.lerEstado("lento");
    return typeof v === "number" ? v : LENTO_PADRAO;
  }

  /* -------------------------------------------------------- quantos online */
  // Espera 2 s e manda o número uma vez só: numa entrada em massa (início do
  // webinário), centenas de conexões geram um aviso, não centenas.
  agendarOnline() {
    if (this.timerOnline) return;
    this.timerOnline = setTimeout(() => {
      this.timerOnline = null;
      this.enviarTodos({ t: "online", n: this.ctx.getWebSockets().length });
    }, 2000);
  }

  /* ----------------------------------------------------------------- apoio */
  enviarTodos(obj) {
    const s = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(s); } catch (e) {}
    }
  }

  lerEstado(k) {
    const linha = this.sql.exec(`SELECT v FROM estado WHERE k = ?`, k).toArray()[0];
    if (!linha) return null;
    try { return JSON.parse(linha.v); } catch (e) { return null; }
  }

  gravarEstado(k, v) {
    this.sql.exec(`INSERT OR REPLACE INTO estado (k, v) VALUES (?, ?)`, k, JSON.stringify(v));
  }
}

function enviar(ws, obj) {
  try { ws.send(JSON.stringify(obj)); } catch (e) {}
}

function paraPagina(l) {
  return { id: l.id, nome: l.nome, texto: l.texto, ts: l.ts, equipe: Boolean(l.equipe) };
}

// Tira caracteres de controle e invisíveis (menos o "colador" de emoji, o
// U+200D, que junta emojis compostos, como as famílias), junta espaços e corta no limite
// sem partir emoji no meio.
function limpar(s, max) {
  const t = String(s ?? "")
    .replace(/[\u0000-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(t).slice(0, max).join("").trim();
}

// Minúsculas e sem acento, para os filtros não dependerem de grafia.
function normalizar(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
