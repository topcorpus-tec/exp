/* =========================================================================
   Chat ao vivo do webinário: servidor (Cloudflare Worker + Durable Object)

   Cada webinário é uma sala com nome próprio, pedida no endereço:
       wss://<este worker>/sala/<nome-da-sala>
   Todas as pessoas que abrem a página entram na mesma sala, venham do
   exp-fb, do exp-gg ou do exp-org.

   Conversa (JSON pelo WebSocket):

   página -> servidor
     { t: "entrar", uid, nome?, chave?, tel?, utm? }
                                           primeira coisa ao conectar; tel e utm
                                           vêm da entrada da aula (nome + WhatsApp)
     { t: "nome", nome }                   escolhe ou troca o nome
     { t: "msg", texto, resp? }            mensagem (resp = id da respondida)
     { t: "curtir", id }                   curte / descurte uma mensagem
     { t: "reacao", e }                    emoji voador
     { t: "votar", id, op }                voto na enquete aberta
     só a equipe (quem entrou com a chave certa):
     { t: "apagar", id }   { t: "fixar", id }   { t: "desafixar" }
     { t: "bloquear", id } { t: "lento", s }
     { t: "enquete", pergunta, opcoes }    abre enquete (2 a 4 opções)
     { t: "enquete_fechar" }               encerra (o resultado fica)
     { t: "enquete_tirar" }                tira a enquete do chat
     { t: "limpar" }                       zera o chat (ver limpar())
     { t: "roteiro_agora", fator? }        roteiro automático começa agora
     { t: "roteiro_parar" }                para o roteiro automático

   servidor -> página
     { t: "bemvindo", equipe, historico, curtidas, fixada, enquete, online, lento }
     { t: "msg", m }        m = { id, nome, texto, ts, equipe, c, r }
                            c = curtidas; r = { id, nome, texto } da respondida
     { t: "curtidas", c }   { id: total, ... } (somadas a cada 1 s)
     { t: "curti", id, sim }               confirmação só para quem curtiu
     { t: "apagada", ids }  { t: "fixada", m|null }  { t: "lento", s }
     { t: "enquete", e|null }              e = { id, pergunta, opcoes, aberta, votos, total, meu? }
     { t: "votos", id, votos, total }      (somados a cada 1 s)
     { t: "votei", id, op }                confirmação só para quem votou
     { t: "reacoes", r }    r = { "❤️": 3, "👏": 1 } (somadas a cada 0,7 s)
     { t: "limpo" }         o chat foi zerado pela equipe
     { t: "roteiro", r }    situação do roteiro automático (só para a equipe)
     { t: "online", n }     quantas pessoas estão com a página aberta
     { t: "erro", motivo }  aviso só para quem mandou

   Inscritas
   Quem entra na aula informa nome e WhatsApp. O WhatsApp nunca vai para o
   chat: fica na tabela "inscritas" da sala, com o subdomínio de onde a
   pessoa veio (exp-fb, exp-gg, exp-org) e as UTMs. A equipe baixa a lista
   em planilha (CSV, separada por ponto e vírgula, que o Excel abre direto):
       https://<este worker>/sala/<nome-da-sala>/inscritas.csv?chave=<CHAVE_EQUIPE>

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
import { ROTEIRO, LINK as LINK_INSCRICAO, NOME_ROTEIRO, SALA_PRINCIPAL } from "./roteiro.js";

const LIMITE_TEXTO = 200;
const LIMITE_NOME = 30;
const HISTORICO = 50;          // mensagens que quem chega recebe
const GUARDAR = 3000;          // mensagens guardadas por sala
const LENTO_PADRAO = 3;        // segundos entre duas mensagens da mesma pessoa
const REACOES = ["❤️", "😂", "👏", "🙏", "😮", "🔥"];
const JANELA = 4000;           // limites por pessoa a cada 4 s:
const REACOES_MAX = 8;         //   reações
const CURTIDAS_MAX = 10;       //   curtidas

const RESERVADOS = /(equipe|topcorpus|top corpus|ana martha|anamartha|suporte|moderador|admin)/;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|br|io|ly|me|app|site|online|link|info|xyz|shop|store)\b|@[a-z0-9_.]{3,})/i;
const TELEFONE = /(?:\d[\s().-]{0,2}){8,}/;   // 8 dígitos ou mais, com ou sem separador
const PALAVRAO = /\b(porra|caralh\w*|puta|putas|puto|merda|foda|fodase|foder|fdp|vtnc|tnc|pqp|arrombad\w*|cuzao|buceta|viado|viadinho|piranha|vagabund\w*)\b/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const lista = url.pathname.match(/^\/sala\/([a-z0-9-]{1,40})\/inscritas\.csv$/);
    if (lista) return planilha(req, env, lista[1]);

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

// A lista de inscritas, só com a chave da equipe.
async function planilha(req, env, nomeSala) {
  const chave = new URL(req.url).searchParams.get("chave") || "";
  if (!env.CHAVE_EQUIPE || chave !== env.CHAVE_EQUIPE) {
    return new Response("Chave da equipe errada.", { status: 401 });
  }
  return env.SALAS.get(env.SALAS.idFromName(nomeSala)).fetch(req);
}

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT, nome TEXT, texto TEXT, ts INTEGER,
      equipe INTEGER DEFAULT 0, apagada INTEGER DEFAULT 0,
      resp_id INTEGER, resp_nome TEXT, resp_texto TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS curtidas (msg_id INTEGER, uid TEXT, PRIMARY KEY (msg_id, uid))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS votos (enquete INTEGER, uid TEXT, op INTEGER, PRIMARY KEY (enquete, uid))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bloqueados (uid TEXT PRIMARY KEY, ts INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS estado (k TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS inscritas (
      uid TEXT PRIMARY KEY, nome TEXT, tel TEXT, origem TEXT,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
      primeiro INTEGER, ultimo INTEGER)`);

    // A página manda "ping" a cada 25 s para a conexão não cair por falta de
    // uso; a Cloudflare responde sozinha, sem acordar a sala.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));

    // Estes vivem só na memória: se a sala dormir, recomeçam do zero.
    this.reacoesPendentes = {};
    this.curtidasPendentes = new Set();
    this.timers = {};
    this.nomeSala = this.lerEstado("nome") || "";
  }

  async fetch(req) {
    if (new URL(req.url).pathname.endsWith("/inscritas.csv")) return this.csv();

    const nomeSala = (new URL(req.url).pathname.match(/^\/sala\/([a-z0-9-]{1,40})/) || [])[1] || "";
    if (nomeSala && nomeSala !== this.nomeSala) {
      this.nomeSala = nomeSala;
      this.gravarEstado("nome", nomeSala);
    }
    if (this.nomeSala === SALA_PRINCIPAL) await this.prepararRoteiro();

    // De qual subdomínio a pessoa veio (exp-fb, exp-gg, exp-org).
    const origem = (req.headers.get("Origin") || "").replace(/^https?:\/\//, "").split(".")[0].slice(0, 30);
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    this.ctx.acceptWebSocket(servidor);
    servidor.serializeAttachment({ uid: "", nome: "", equipe: false, ultima: 0, j: 0, rn: 0, cn: 0, origem });
    this.avisarOnline();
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
    if (d.t === "msg") return this.mensagem(ws, eu, d.texto, Number(d.resp) || 0);
    if (d.t === "curtir") return this.curtir(ws, eu, Number(d.id));
    if (d.t === "reacao") return this.reacao(ws, eu, d.e);
    if (d.t === "votar") return this.votar(ws, eu, Number(d.id), Number(d.op));

    if (!eu.equipe) return;
    if (d.t === "apagar") return this.apagar([Number(d.id)]);
    if (d.t === "fixar") return this.fixar(Number(d.id));
    if (d.t === "desafixar") return this.desafixar();
    if (d.t === "bloquear") return this.bloquear(Number(d.id));
    if (d.t === "lento") return this.mudarLento(Number(d.s));
    if (d.t === "enquete") return this.abrirEnquete(ws, d.pergunta, d.opcoes);
    if (d.t === "enquete_fechar") return this.fecharEnquete();
    if (d.t === "enquete_tirar") return this.tirarEnquete();
    if (d.t === "limpar") return this.limpar();
    if (d.t === "roteiro_agora") return this.roteiroAgora(Number(d.fator) || 1);
    if (d.t === "roteiro_parar") return this.roteiroParar();
  }

  async webSocketClose(ws) {
    try { ws.close(1000, "tchau"); } catch (e) {}
    this.avisarOnline();
  }

  async webSocketError() {
    this.avisarOnline();
  }

  avisarOnline() {
    this.depois("online", 2000, () => this.enviarTodos({ t: "online", n: this.ctx.getWebSockets().length }));
  }

  /* ---------------------------------------------------------------- entrada */
  entrar(ws, eu, d) {
    eu.uid = /^[a-z0-9]{8,40}$/i.test(String(d.uid || "")) ? String(d.uid) : crypto.randomUUID().replace(/-/g, "");

    const chave = String(d.chave || "");
    eu.equipe = Boolean(chave && this.env.CHAVE_EQUIPE && chave === this.env.CHAVE_EQUIPE);

    const nome = limpar(d.nome, LIMITE_NOME);
    eu.nome = nome && (eu.equipe || this.nomeLivre(nome)) ? nome : "";
    ws.serializeAttachment(eu);
    this.inscrever(eu, nome, d.tel, d.utm);

    const historico = this.sql
      .exec(`SELECT m.*, (SELECT COUNT(*) FROM curtidas c WHERE c.msg_id = m.id) AS c
             FROM msgs m WHERE m.apagada = 0 ORDER BY m.id DESC LIMIT ?`, HISTORICO)
      .toArray()
      .reverse()
      .map(paraPagina);
    const primeira = historico.length ? historico[0].id : 0;
    const curtidas = this.sql
      .exec(`SELECT msg_id FROM curtidas WHERE uid = ? AND msg_id >= ?`, eu.uid, primeira)
      .toArray()
      .map((l) => l.msg_id);

    enviar(ws, {
      t: "bemvindo",
      uid: eu.uid,
      nome: eu.nome,
      equipe: eu.equipe,
      chaveErrada: Boolean(chave) && !eu.equipe,
      historico,
      curtidas,
      fixada: this.lerEstado("fixada"),
      enquete: this.enqueteCompleta(eu.uid),
      online: this.ctx.getWebSockets().length,
      lento: this.lento(),
      roteiro: eu.equipe ? this.statusRoteiro() : undefined,
    });
  }

  // Guarda (ou atualiza) quem entrou na aula. A cada nova conexão a mesma
  // pessoa só atualiza nome, WhatsApp e a hora da última visita; a origem e
  // as UTMs ficam as da primeira vez.
  inscrever(eu, nome, telBruto, utmBruto) {
    const tel = "+" + String(telBruto || "").replace(/\D/g, "");
    if (!/^\+\d{10,15}$/.test(tel)) return;
    const utm = utmBruto && typeof utmBruto === "object" ? utmBruto : {};
    const u = (k) => limpar(utm[k], 100);
    const agora = Date.now();
    this.sql.exec(
      `INSERT INTO inscritas (uid, nome, tel, origem, utm_source, utm_medium, utm_campaign, utm_content, utm_term, primeiro, ultimo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET nome = excluded.nome, tel = excluded.tel, ultimo = excluded.ultimo`,
      eu.uid, nome || "", tel, eu.origem || "",
      u("utm_source"), u("utm_medium"), u("utm_campaign"), u("utm_content"), u("utm_term"), agora, agora);
  }

  csv() {
    const linhas = this.sql.exec(`SELECT * FROM inscritas ORDER BY primeiro`).toArray();
    const hora = (ts) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    // Telefone do Brasil fica "(12) 99999-8888"; o link wa.me abre a conversa.
    const bonito = (tel) => {
      const n = tel.slice(3);
      if (!tel.startsWith("+55") || (n.length !== 10 && n.length !== 11)) return tel;
      const corte = n.length === 11 ? 7 : 6;
      return "(" + n.slice(0, 2) + ") " + n.slice(2, corte) + "-" + n.slice(corte);
    };
    // Aspas em tudo, e apóstrofo na frente do que o Excel leria como fórmula.
    const cel = (v) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const cab = ["nome", "whatsapp", "telefone", "entrou_em", "ultima_visita", "origem",
                 "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
    const corpo = linhas.map((l) => [
      l.nome, "https://wa.me/" + l.tel.slice(1), bonito(l.tel), hora(l.primeiro), hora(l.ultimo), l.origem,
      l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term,
    ].map(cel).join(";"));
    // O BOM no começo faz o Excel ler os acentos certo.
    const texto = String.fromCharCode(0xFEFF) + [cab.join(";")].concat(corpo).join("\r\n");
    return new Response(texto, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="inscritas-webinario.csv"',
        "Cache-Control": "no-store",
      },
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
  mensagem(ws, eu, bruto, respId) {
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

    // A respondida tem de existir e não estar apagada; dela guardamos só o
    // começo do texto, que é o que aparece na citação.
    let r = null;
    if (respId > 0) {
      const l = this.sql.exec(`SELECT id, nome, texto FROM msgs WHERE id = ? AND apagada = 0`, respId).toArray()[0];
      if (l) r = { id: l.id, nome: l.nome, texto: Array.from(l.texto).slice(0, 90).join("") };
    }

    // Bloqueado ou palavrão: só a própria pessoa vê (ver o topo do arquivo).
    const escondida = !eu.equipe && (this.bloqueado(eu.uid) || PALAVRAO.test(normalizar(texto)));
    if (escondida) {
      return this.paraMim(eu.uid, { t: "msg", m: { id: -agora, nome: eu.nome, texto, ts: agora, equipe: false, c: 0, r } });
    }

    const linha = this.sql
      .exec(`INSERT INTO msgs (uid, nome, texto, ts, equipe, resp_id, resp_nome, resp_texto)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        eu.uid, eu.nome, texto, agora, eu.equipe ? 1 : 0, r ? r.id : null, r ? r.nome : null, r ? r.texto : null)
      .one();
    this.enviarTodos({ t: "msg", m: { id: linha.id, nome: eu.nome, texto, ts: agora, equipe: eu.equipe, c: 0, r } });

    if (linha.id % 200 === 0) {
      this.sql.exec(`DELETE FROM curtidas WHERE msg_id <= ?`, linha.id - GUARDAR);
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

  // Conta por pessoa numa janela de 4 s (reações e curtidas).
  dentroDoLimite(ws, eu, campo, max) {
    const agora = Date.now();
    if (agora - (eu.j || 0) > JANELA) { eu.j = agora; eu.rn = 0; eu.cn = 0; }
    if ((eu[campo] || 0) >= max) return false;
    eu[campo] = (eu[campo] || 0) + 1;
    ws.serializeAttachment(eu);
    return true;
  }

  /* --------------------------------------------------------------- curtidas */
  curtir(ws, eu, id) {
    if (!Number.isInteger(id) || id <= 0) return;
    if (!this.dentroDoLimite(ws, eu, "cn", CURTIDAS_MAX)) return;
    const existe = this.sql.exec(`SELECT 1 FROM msgs WHERE id = ? AND apagada = 0`, id).toArray().length > 0;
    if (!existe) return;

    const ja = this.sql.exec(`SELECT 1 FROM curtidas WHERE msg_id = ? AND uid = ?`, id, eu.uid).toArray().length > 0;
    if (ja) this.sql.exec(`DELETE FROM curtidas WHERE msg_id = ? AND uid = ?`, id, eu.uid);
    else this.sql.exec(`INSERT INTO curtidas (msg_id, uid) VALUES (?, ?)`, id, eu.uid);
    this.paraMim(eu.uid, { t: "curti", id, sim: !ja });

    // Os totais saem juntos a cada 1 s: numa mensagem muito curtida, são
    // poucos avisos em vez de um por clique.
    this.curtidasPendentes.add(id);
    this.depois("curtidas", 1000, () => {
      const c = {};
      for (const mid of this.curtidasPendentes) {
        c[mid] = this.sql.exec(`SELECT COUNT(*) AS n FROM curtidas WHERE msg_id = ?`, mid).one().n;
      }
      this.curtidasPendentes.clear();
      this.enviarTodos({ t: "curtidas", c });
    });
  }

  /* ---------------------------------------------------------------- reações */
  reacao(ws, eu, e) {
    if (!REACOES.includes(e)) return;
    if (!this.dentroDoLimite(ws, eu, "rn", REACOES_MAX)) return;
    this.reacoesPendentes[e] = (this.reacoesPendentes[e] || 0) + 1;
    this.depois("reacoes", 700, () => {
      const r = this.reacoesPendentes;
      this.reacoesPendentes = {};
      this.enviarTodos({ t: "reacoes", r });
    });
  }

  /* ---------------------------------------------------------------- enquete */
  abrirEnquete(ws, pergunta, opcoes) {
    const p = limpar(pergunta, 120);
    const ops = (Array.isArray(opcoes) ? opcoes : []).map((o) => limpar(o, 40)).filter(Boolean).slice(0, 4);
    if (!p || ops.length < 2) {
      return enviar(ws, { t: "erro", motivo: "A enquete precisa de uma pergunta e de pelo menos 2 opções." });
    }
    const e = { id: Date.now(), pergunta: p, opcoes: ops, aberta: true };
    this.gravarEstado("enquete", e);
    this.enviarTodos({ t: "enquete", e: { ...e, votos: ops.map(() => 0), total: 0, meu: null } });
  }

  votar(ws, eu, id, op) {
    const e = this.lerEstado("enquete");
    if (!e || !e.aberta || e.id !== id || !Number.isInteger(op) || op < 0 || op >= e.opcoes.length) return;
    this.sql.exec(`INSERT OR REPLACE INTO votos (enquete, uid, op) VALUES (?, ?, ?)`, id, eu.uid, op);
    this.paraMim(eu.uid, { t: "votei", id, op });
    this.depois("votos", 1000, () => {
      const atual = this.lerEstado("enquete");
      if (atual) this.enviarTodos({ t: "votos", id: atual.id, ...this.contarVotos(atual) });
    });
  }

  contarVotos(e) {
    const votos = e.opcoes.map(() => 0);
    for (const l of this.sql.exec(`SELECT op, COUNT(*) AS n FROM votos WHERE enquete = ? GROUP BY op`, e.id).toArray()) {
      if (l.op >= 0 && l.op < votos.length) votos[l.op] = l.n;
    }
    return { votos, total: votos.reduce((a, b) => a + b, 0) };
  }

  enqueteCompleta(uid) {
    const e = this.lerEstado("enquete");
    if (!e) return null;
    const meu = this.sql.exec(`SELECT op FROM votos WHERE enquete = ? AND uid = ?`, e.id, uid).toArray()[0];
    return { ...e, ...this.contarVotos(e), meu: meu ? meu.op : null };
  }

  // Ao encerrar, cada página mantém o voto que já marcou: o aviso não leva
  // o "meu", e a página não o apaga quando ele não vem.
  fecharEnquete() {
    const e = this.lerEstado("enquete");
    if (!e) return;
    e.aberta = false;
    this.gravarEstado("enquete", e);
    this.enviarTodos({ t: "enquete", e: { ...e, ...this.contarVotos(e) } });
  }

  tirarEnquete() {
    const e = this.lerEstado("enquete");
    if (e) this.sql.exec(`DELETE FROM votos WHERE enquete = ?`, e.id);
    this.sql.exec(`DELETE FROM estado WHERE k = 'enquete'`);
    this.enviarTodos({ t: "enquete", e: null });
  }

  /* ---------------------------------------------------- roteiro automático */
  // As mensagens da equipe que saem sozinhas durante a aula (roteiro.js).
  // O estado guarda: base (o data-inicio lido da página), inicio (ms), i
  // (a próxima mensagem), parado e fator (acelerado, só em sala de teste).
  // Cada mensagem tem um alarme da Cloudflare: a sala acorda na hora,
  // manda e marca o alarme da seguinte.

  // Na sala da aula, olha a página no máximo a cada 5 min. Se a data da
  // live mudou, o roteiro é armado de novo para a nova data. Uma live que
  // já passou não manda nada: as mensagens com mais de 1 min de atraso
  // são puladas.
  async prepararRoteiro() {
    const agora = Date.now();
    if (this.roteiroVisto && agora - this.roteiroVisto < 5 * 60 * 1000) return;
    this.roteiroVisto = agora;
    let base = "";
    try {
      const resp = await fetch(this.env.PAGINA, { cf: { cacheTtl: 60 } });
      base = ((await resp.text()).match(/data-inicio="([^"]+)"/) || [])[1] || "";
    } catch (e) {
      return;
    }
    const inicio = Date.parse(base);
    if (!inicio) return;
    const r = this.lerEstado("roteiro");
    if (r && r.base === base) return;
    await this.armarRoteiro({ base, inicio, fator: 1 });
  }

  async armarRoteiro({ base, inicio, fator }) {
    const r = { base, inicio, fator, i: this.primeiraPendente(inicio, fator), parado: false };
    this.gravarEstado("roteiro", r);
    await this.agendarRoteiro(r);
    this.avisarEquipe();
  }

  quandoSai(r, i) {
    return r.inicio + (ROTEIRO[i].s * 1000) / (r.fator || 1);
  }

  primeiraPendente(inicio, fator) {
    let i = 0;
    while (i < ROTEIRO.length && this.quandoSai({ inicio, fator }, i) < Date.now() - 60000) i += 1;
    return i;
  }

  async agendarRoteiro(r) {
    if (r.parado || r.i >= ROTEIRO.length) return this.ctx.storage.deleteAlarm();
    return this.ctx.storage.setAlarm(Math.max(Date.now() + 50, this.quandoSai(r, r.i)));
  }

  async alarm() {
    const r = this.lerEstado("roteiro");
    if (!r || r.parado) return;
    const agora = Date.now();
    while (r.i < ROTEIRO.length && this.quandoSai(r, r.i) <= agora + 500) {
      const m = ROTEIRO[r.i];
      const atraso = agora - this.quandoSai(r, r.i);
      r.i += 1;
      if (atraso > 120000) continue; // atrasada demais (a sala estava fora do ar): pula
      if (m.link && !LINK_INSCRICAO) continue; // sem link configurado: pula
      this.postarRoteiro(m);
    }
    this.gravarEstado("roteiro", r);
    await this.agendarRoteiro(r);
    this.avisarEquipe();
  }

  postarRoteiro(m) {
    const texto = m.texto.replace("{LINK}", LINK_INSCRICAO);
    const agora = Date.now();
    const linha = this.sql
      .exec(`INSERT INTO msgs (uid, nome, texto, ts, equipe) VALUES (?, ?, ?, ?, 1) RETURNING id`,
        "roteiro", NOME_ROTEIRO, texto, agora)
      .one();
    this.enviarTodos({ t: "msg", m: { id: linha.id, nome: NOME_ROTEIRO, texto, ts: agora, equipe: true, c: 0, r: null } });
    if (m.fixar) this.fixar(linha.id);
  }

  // "Começar agora", no painel da equipe: para quando a live atrasou. Em
  // sala de teste (teste-…) dá para acelerar (fator 60 = a aula inteira em
  // pouco mais de 1 minuto), só para conferir a sequência.
  async roteiroAgora(fator) {
    const r = this.lerEstado("roteiro") || {};
    const f = this.nomeSala.startsWith("teste-") && fator > 1 ? Math.min(fator, 120) : 1;
    await this.armarRoteiro({ base: r.base || "manual", inicio: Date.now(), fator: f });
  }

  async roteiroParar() {
    const r = this.lerEstado("roteiro");
    if (!r) return;
    r.parado = true;
    this.gravarEstado("roteiro", r);
    await this.ctx.storage.deleteAlarm();
    this.avisarEquipe();
  }

  statusRoteiro() {
    const r = this.lerEstado("roteiro");
    if (!r) return null;
    const falta = !r.parado && r.i < ROTEIRO.length;
    return {
      inicio: r.inicio,
      enviadas: r.i,
      total: ROTEIRO.length,
      parado: Boolean(r.parado),
      fator: r.fator || 1,
      proxima: falta ? this.quandoSai(r, r.i) : null,
      link: Boolean(LINK_INSCRICAO),
    };
  }

  avisarEquipe() {
    const s = JSON.stringify({ t: "roteiro", r: this.statusRoteiro() });
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.equipe) { try { ws.send(s); } catch (e) {} }
    }
  }

  /* ------------------------------------------------------------- moderação */
  // Zera o chat para todo mundo: mensagens, curtidas, fixada e enquete.
  // A lista de inscritas e os bloqueios ficam. Os números das mensagens
  // continuam de onde estavam, para não confundir com as antigas.
  limpar() {
    this.sql.exec(`DELETE FROM msgs`);
    this.sql.exec(`DELETE FROM curtidas`);
    this.sql.exec(`DELETE FROM votos`);
    this.sql.exec(`DELETE FROM estado WHERE k IN ('fixada', 'enquete')`);
    this.enviarTodos({ t: "limpo" });
  }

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
      .exec(`SELECT m.*, 0 AS c FROM msgs m WHERE m.id = ? AND m.apagada = 0`, id)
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

  /* ----------------------------------------------------------------- apoio */
  // Junta avisos parecidos: o primeiro pedido marca a hora, os seguintes
  // dentro do prazo vão no mesmo envio. Numa entrada em massa (início do
  // webinário), centenas de conexões geram um aviso de "online", não
  // centenas.
  depois(nome, ms, fn) {
    if (this.timers[nome]) return;
    this.timers[nome] = setTimeout(() => {
      this.timers[nome] = null;
      fn();
    }, ms);
  }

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
  return {
    id: l.id,
    nome: l.nome,
    texto: l.texto,
    ts: l.ts,
    equipe: Boolean(l.equipe),
    c: l.c || 0,
    r: l.resp_id ? { id: l.resp_id, nome: l.resp_nome, texto: l.resp_texto } : null,
  };
}

// Tira caracteres de controle e invisíveis (menos o "colador" de emoji, o
// U+200D, que junta emojis compostos, como as famílias), junta espaços e
// corta no limite sem partir emoji no meio.
function limpar(s, max) {
  const t = String(s ?? "")
    .replace(/[\u0000-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(t).slice(0, max).join("").trim();
}

// Minúsculas e sem acento, para os filtros não dependerem de grafia.
function normalizar(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase();
}
