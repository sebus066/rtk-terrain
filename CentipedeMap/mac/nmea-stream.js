// Extrait les phrases du récepteur d'un flux qui mélange du texte (NMEA, réponses aux commandes)
// et du binaire (trames RTCM, journaux Unicore). Le binaire arrive souvent juste avant une phrase,
// sans saut de ligne : il ne faut donc jamais exiger que la phrase commence la ligne.

// Phrase « $....*XX » ou réponse « #....*XXXXXXXX », composée uniquement de caractères imprimables
const SENTENCE = /\$[A-Za-z]{3,10},[\x20-\x23\x25-\x7e]*\*[0-9A-Fa-f]{2}|#[A-Z][A-Z0-9]{2,20},[\x20-\x7e]*\*[0-9A-Fa-f]{8}/g;

function checksumOk(s) {
  const star = s.lastIndexOf('*');
  let x = 0;
  for (let i = 1; i < star; i++) x ^= s.charCodeAt(i);
  return x === parseInt(s.slice(star + 1), 16);
}

class SentenceStream {
  constructor() {
    this.buf = '';
  }

  reset() {
    this.buf = '';
  }

  /** Ajoute des octets et retourne les phrases complètes trouvées. */
  push(chunk) {
    this.buf += chunk.toString('latin1');
    const end = this.buf.lastIndexOf('\n');
    const out = [];
    if (end >= 0) {
      const done = this.buf.slice(0, end + 1);
      this.buf = this.buf.slice(end + 1);
      for (const part of done.split('\n')) {
        for (const s of part.match(SENTENCE) || []) {
          if (s[0] === '#' || s.startsWith('$command') || checksumOk(s)) out.push(s);
        }
      }
    }
    // Long bloc binaire sans fin de ligne : on ne garde que la fin
    if (this.buf.length > 8192) this.buf = this.buf.slice(-2048);
    return out;
  }
}

module.exports = { SentenceStream };
