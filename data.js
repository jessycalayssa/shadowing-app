/* =========================================================================
   data.js
   Versão simplificada: só guarda 1 atividade de exemplo, para você testar
   a tela de shadowing sem precisar colar um link na primeira vez.

   >>> Você não precisa editar este arquivo no uso normal. <<<
   Quando você cola um link e cria uma atividade pelo próprio site, ela é
   salva automaticamente no navegador (localStorage) — não precisa mexer
   em código para isso.
   ========================================================================= */

const EXAMPLE_ACTIVITY = {
  id: "exemplo-rotina",
  title: "Exemplo: rotina diária",
  youtubeId: "jNQXAC9IVRw", // vídeo simples, usado só para você testar a mecânica
  duration: "0:20 (trecho de exemplo)",
  description: "Atividade de exemplo, já pronta, para você testar o funcionamento antes de colar seus próprios vídeos.",
  sentences: [
    { start: 0, end: 3,  en: "I usually wake up at five.",            pt: "Eu geralmente acordo às cinco.",         pron: "Ai iújuâli uêikâp ét fáiv." },
    { start: 3, end: 6,  en: "Then I take a shower and get dressed.", pt: "Depois eu tomo banho e me visto.",       pron: "Dên ai téik a xáuâr end guét drést." },
    { start: 6, end: 9,  en: "I have breakfast at six thirty.",       pt: "Eu tomo café da manhã às seis e meia.",  pron: "Ai réav brékfâst ét síks tiriti." }
  ]
};
