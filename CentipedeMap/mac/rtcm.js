// Compteur de trames RTCM 3 : numéro de message et contrôle CRC-24Q.
// Trame = 0xD3 | 6 bits réservés + 10 bits de longueur | charge utile (longueur L) | CRC-24Q (3 octets).

function crc24q(buf) {
  let crc = 0;
  for (const b of buf) {
    crc ^= b << 16;
    for (let i = 0; i < 8; i++) {
      crc <<= 1;
      if (crc & 0x1000000) crc ^= 0x1864cfb;
    }
  }
  return crc & 0xffffff;
}

class RtcmCounter {
  constructor() {
    this.reset();
  }

  reset() {
    this.buf = Buffer.alloc(0);
    this.msgs = {};     // numéro de message -> nombre de trames valides
    this.valid = 0;     // trames avec CRC correct
    this.bad = 0;       // trames avec CRC incorrect
  }

  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const i = this.buf.indexOf(0xd3);
      if (i < 0) { this.buf = Buffer.alloc(0); return; }
      if (i > 0) this.buf = this.buf.subarray(i);
      if (this.buf.length < 3) return;
      const len = ((this.buf[1] & 0x03) << 8) | this.buf[2];
      const total = 3 + len + 3;
      if (this.buf.length < total) return;
      const frame = this.buf.subarray(0, total);
      const crcGiven = (frame[total - 3] << 16) | (frame[total - 2] << 8) | frame[total - 1];
      if (crc24q(frame.subarray(0, total - 3)) === crcGiven) {
        this.valid++;
        if (len >= 2) {
          const msg = (frame[3] << 4) | (frame[4] >> 4);   // 12 premiers bits de la charge utile
          this.msgs[msg] = (this.msgs[msg] || 0) + 1;
        }
      } else {
        this.bad++;
      }
      this.buf = this.buf.subarray(total);
    }
  }

  snapshot() {
    return { valid: this.valid, bad: this.bad, msgs: { ...this.msgs } };
  }
}

module.exports = { RtcmCounter, crc24q };
