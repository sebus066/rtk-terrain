// Client NTRIP (v1/v2) : reçoit les corrections RTCM du caster et les renvoie au récepteur.
// Envoie la position GGA du récepteur toutes les 10 s (exigé par le point de montage NEAR).
const net = require('net');

class NtripClient {
  /**
   * @param {{host:string, port:number, mount:string, user:string, pass:string}} opts
   * @param {{onRtcm:(buf:Buffer)=>void, onStatus:(text:string)=>void}} handlers
   */
  constructor(opts, handlers) {
    this.o = opts;
    this.h = handlers;
    this.sock = null;
    this.gga = null;
    this.stopped = true;
    this.timer = null;
    this.retry = null;
  }

  start() {
    this.stopped = false;
    this._connect();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    if (this.sock) this.sock.destroy();
    this.sock = null;
  }

  setGga(line) {
    this.gga = line;
  }

  _connect() {
    const { host, port, mount, user, pass } = this.o;
    this.h.onStatus(`connexion au caster ${host}:${port}/${mount}…`, 'connecting');
    const sock = net.connect({ host, port });
    this.sock = sock;
    let head = Buffer.alloc(0);
    let streaming = false;

    sock.setKeepAlive(true, 15000);

    sock.on('connect', () => {
      const auth = Buffer.from(`${user}:${pass}`).toString('base64');
      sock.write([
        `GET /${mount} HTTP/1.1`,
        `Host: ${host}`,
        'Ntrip-Version: Ntrip/2.0',
        'User-Agent: NTRIP CentipedeMap/1.0',
        `Authorization: Basic ${auth}`,
        'Connection: close',
        '',
        ''
      ].join('\r\n'));
    });

    sock.on('data', chunk => {
      if (streaming) {
        this.h.onRtcm(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const txt = head.toString('latin1');
      if (!txt.includes('\r\n')) return;
      const first = txt.split('\r\n')[0];
      if (!/^(ICY 200|HTTP\/1\.[01] 200)/.test(first)) {
        // Refus (identifiants, point de montage inconnu…) : pas de nouvelle tentative automatique
        this.stopped = true;
        this.h.onStatus(`caster refusé : ${first}`, 'error');
        sock.destroy();
        return;
      }
      let end;
      if (first.startsWith('ICY')) {
        end = head.indexOf('\r\n') + 2;
      } else {
        const i = head.indexOf('\r\n\r\n');
        if (i < 0) return;
        end = i + 4;
      }
      streaming = true;
      this.h.onStatus(`corrections RTCM reçues de ${host}/${mount}`, 'streaming');
      if (this.gga) sock.write(`${this.gga}\r\n`);
      this.timer = setInterval(() => {
        if (this.gga && sock.writable) sock.write(`${this.gga}\r\n`);
      }, 10000);
      const rest = head.subarray(end);
      if (rest.length) this.h.onRtcm(rest);
    });

    sock.on('error', e => this.h.onStatus(`erreur NTRIP : ${e.message}`, 'error'));

    sock.on('close', () => {
      clearInterval(this.timer);
      if (this.stopped) return;
      this.h.onStatus('coupure du caster, nouvelle tentative dans 5 s', 'retry');
      this.retry = setTimeout(() => this._connect(), 5000);
    });
  }
}

module.exports = { NtripClient };

// Table des sources du caster (liste des stations). Requête « GET / » : le caster répond SOURCETABLE … ENDSOURCETABLE.
function fetchSourceTable({ host, port, user, pass }, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    let data = '';
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('délai dépassé')); }, timeoutMs);
    sock.on('connect', () => {
      const auth = Buffer.from(`${user}:${pass}`).toString('base64');
      sock.write([
        'GET / HTTP/1.1',
        `Host: ${host}`,
        'Ntrip-Version: Ntrip/2.0',
        'User-Agent: NTRIP CentipedeMap/1.0',
        `Authorization: Basic ${auth}`,
        'Connection: close',
        '',
        ''
      ].join('\r\n'));
    });
    sock.on('data', chunk => {
      data += chunk.toString('latin1');
      if (data.includes('ENDSOURCETABLE')) sock.destroy();
    });
    sock.on('error', e => { clearTimeout(timer); reject(e); });
    sock.on('close', () => {
      clearTimeout(timer);
      // NTRIP 1 : « SOURCETABLE 200 OK » ; NTRIP 2 : « HTTP/1.1 200 OK » puis les lignes CAS/NET/STR.
      // La réponse entière est transmise : l'interface ne garde que les lignes STR.
      const first = data.split('\r\n')[0];
      if (!/^(SOURCETABLE 200|HTTP\/1\.[01] 200)/.test(first) || !data.includes('STR;')) {
        return reject(new Error(first || 'réponse vide du caster'));
      }
      resolve(data);
    });
  });
}

module.exports.fetchSourceTable = fetchSourceTable;
