/* =========================================================================
   netlify/functions/get-transcript.js
   -------------------------------------------------------------------------
   Esta é a "peça que roda na nuvem" (função serverless). Ela NÃO roda no
   computador do usuário — roda nos servidores do Netlify. O navegador do
   usuário só chama este endereço e recebe a resposta pronta.

   O que ela faz:
   1. Recebe um ID de vídeo do YouTube.
   2. Busca a página pública do vídeo.
   3. Procura, dentro dessa página, a lista de legendas disponíveis
      (é uma informação que o próprio YouTube expõe a qualquer visitante).
   4. Escolhe a legenda em inglês (feita por humano, ou automática).
   5. Baixa o texto dessa legenda em inglês.
   6. Baixa também a mesma legenda traduzida para português (recurso de
      tradução automática que o próprio YouTube oferece).
   7. Devolve tudo já organizado em frases com tempo de início/fim.

   IMPORTANTE — leia isto antes de usar em escala grande:
   Esta técnica não é uma API oficial e documentada do YouTube. Ela lê uma
   informação que a página do YouTube já entrega publicamente a qualquer
   pessoa que assiste ao vídeo (a legenda), mas não existe garantia de que
   o YouTube vá manter esse formato para sempre — ele pode mudar e quebrar
   esta função, exigindo ajuste depois. Para uso pessoal e esporádico
   (como o desta plataforma), o risco é baixo, mas não é zero.
   ========================================================================= */

const YT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  // Evita a página de "consentimento de cookies" da União Europeia, que
  // substituiria o HTML do vídeo por uma tela de consentimento.
  "Cookie": "CONSENT=YES+cb; PREF=hl=en"
};

/* Extrai a lista de faixas de legenda de dentro do HTML da página do vídeo.
   Função pura — não depende de rede — para poder ser testada isoladamente. */
function parseCaptionTracksFromHtml(html) {
  const marker = '"captionTracks":';
  const idx = html.indexOf(marker);
  if (idx === -1) return null;

  const afterMarker = html.slice(idx + marker.length);
  const match = afterMarker.match(/^\[(.*?)\]/);
  if (!match) return null;

  try {
    return JSON.parse("[" + match[1] + "]");
  } catch (e) {
    return null;
  }
}

/* Escolhe, entre as faixas disponíveis, a melhor opção em inglês.
   Prioriza legenda feita por humano; se só existir a automática, usa essa. */
function pickEnglishTrack(tracks) {
  if (!tracks || tracks.length === 0) return null;
  const english = tracks.filter(t => (t.languageCode || "").toLowerCase().startsWith("en"));
  if (english.length === 0) return null;
  const manual = english.find(t => t.kind !== "asr");
  return manual || english[0];
}

/* Decodifica as entidades HTML mais comuns que aparecem no texto da legenda */
function decodeHtmlEntities(str) {
  return str
    .replace(/<[^>]+>/g, "")       // remove marcações internas (ex: <font>)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/\n/g, " ")
    .trim();
}

/* Interpreta o XML de legenda (formato padrão do timedtext do YouTube) e
   devolve uma lista de { start, end, text }. Função pura, testável. */
function parseTimedTextXml(xml) {
  const regex = /<text start="([^"]+)" dur="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
  const cues = [];
  let m;
  while ((m = regex.exec(xml)) !== null) {
    const start = parseFloat(m[1]);
    const dur = parseFloat(m[2]);
    const text = decodeHtmlEntities(m[3]);
    if (text) {
      cues.push({ start, end: start + dur, text });
    }
  }
  return cues;
}

/* Junta as legendas em inglês e em português pelo índice (mesma ordem de
   tempo). Se a quantidade de frases for diferente, usa só até o menor
   tamanho — evita frases "orfãs" sem par. */
function mergeSentences(enCues, ptCues) {
  const count = Math.min(enCues.length, ptCues.length);
  const sentences = [];
  for (let i = 0; i < count; i++) {
    sentences.push({
      start: enCues[i].start,
      end: enCues[i].end,
      en: enCues[i].text,
      pt: ptCues[i] ? ptCues[i].text : "(tradução não disponível)",
      pron: "(pronúncia não disponível para transcrição automática)"
    });
  }
  return sentences;
}

/* Extrai o título do vídeo de dentro do HTML da página (mesmo bloco de
   dados onde ficam as legendas). Se não encontrar, devolve null. */
function parseVideoTitleFromHtml(html) {
  const match = html.match(/"title":"((?:[^"\\]|\\.)*)"/);
  if (!match) return null;
  try {
    return JSON.parse('"' + match[1] + '"');
  } catch (e) {
    return null;
  }
}

/* Detecta se a página recebida é uma "tela de verificação" do YouTube
   (bloqueio anti-robô ou pedido de consentimento de cookies) em vez da
   página de verdade do vídeo. Isso costuma acontecer quando o pedido vem
   de um servidor na nuvem em vez de uma pessoa navegando normalmente. */
function looksLikeBlockedPage(html) {
  if (!html || html.length < 5000) return true;
  const blockedSignals = [
    "Our systems have detected unusual traffic",
    "consent.youtube.com",
    "recaptcha",
    "unusual traffic from your computer network"
  ];
  return blockedSignals.some(signal => html.includes(signal));
}

async function fetchText(url) {
  const res = await fetch(url, { headers: YT_HEADERS });
  if (!res.ok) throw new Error("status_" + res.status);
  return res.text();
}

exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*"
  };

  const videoId = event.queryStringParameters && event.queryStringParameters.videoId;
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, reason: "invalid_id" }) };
  }

  try {
    const html = await fetchText(`https://www.youtube.com/watch?v=${videoId}&hl=en`);

    if (looksLikeBlockedPage(html)) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: false, reason: "blocked_by_youtube" }) };
    }

    const tracks = parseCaptionTracksFromHtml(html);

    if (!tracks || tracks.length === 0) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: false, reason: "no_captions" }) };
    }

    const englishTrack = pickEnglishTrack(tracks);
    if (!englishTrack) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: false, reason: "no_english_captions" }) };
    }

    const enXml = await fetchText(englishTrack.baseUrl);
    const enCues = parseTimedTextXml(enXml);

    if (enCues.length === 0) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: false, reason: "empty_captions" }) };
    }

    let ptCues = [];
    try {
      const ptXml = await fetchText(englishTrack.baseUrl + "&tlang=pt");
      ptCues = parseTimedTextXml(ptXml);
    } catch (e) {
      ptCues = []; // segue sem tradução automática em vez de falhar tudo
    }

    const sentences = mergeSentences(enCues, ptCues.length ? ptCues : enCues.map(c => ({ text: "(tradução não disponível)" })));
    const title = parseVideoTitleFromHtml(html);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        sourceKind: englishTrack.kind === "asr" ? "automatica" : "humana",
        title: title || null,
        sentences
      })
    };
  } catch (err) {
    return { statusCode: 200, headers, body: JSON.stringify({ success: false, reason: "fetch_error" }) };
  }
};

/* Exportado só para os testes automatizados locais (não afeta o Netlify) */
if (typeof module !== "undefined") {
  module.exports.parseCaptionTracksFromHtml = parseCaptionTracksFromHtml;
  module.exports.pickEnglishTrack = pickEnglishTrack;
  module.exports.parseTimedTextXml = parseTimedTextXml;
  module.exports.mergeSentences = mergeSentences;
  module.exports.decodeHtmlEntities = decodeHtmlEntities;
  module.exports.parseVideoTitleFromHtml = parseVideoTitleFromHtml;
  module.exports.looksLikeBlockedPage = looksLikeBlockedPage;
}
