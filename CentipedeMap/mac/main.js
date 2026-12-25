// RTK Terrain pour Mac : fenêtre Electron + module GNSS (USB ou TCP) + correction NTRIP Centipède.
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const { SerialPort } = require('serialport');
const { NtripClient, fetchSourceTable } = require('./ntrip');
const { RtcmCounter } = require('./rtcm');
const { SentenceStream } = require('./nmea-stream');

// Dossier des données (projets, réglages) : nom historique gardé pour retrouver les levés existants
app.setPath('userData', path.join(app.getPath('appData'), 'centipede-map'));

let win = null;
let link = null;        // { write(buf), close() } : module GNSS ouvert
let ntrip = null;
const stream = new SentenceStream();   // extrait les phrases d'un flux mêlé de binaire
let lastRxAt = 0;
let lastRtcmAt = 0;
let keepAliveTimer = null;
let rtcmBytes = 0;          // octets RTCM transmis au récepteur
const rtcm = new RtcmCounter();   // numéros de message et CRC des trames RTCM
let ntripState = 'off';    // off | connecting | streaming | retry | error
let ntripTimer = null;

function send(type, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('native-event', { __native: true, type, payload });
}
const status = (connected, text) => send('status', { connected, text });

function closeAll() {
  if (ntrip) { ntrip.stop(); ntrip = null; }
  clearInterval(ntripTimer);
  ntripTimer = null;
  rtcmBytes = 0;
  rtcm.reset();
  ntripState = 'off';
  send('ntrip', { state: 'off', rtcmBytes: 0, rtcm: rtcm.snapshot() });
  clearInterval(keepAliveTimer);
  keepAliveTimer = null;
  if (link) { const l = link; link = null; l.close(); }
  stream.reset();
}

function onData(buf) {
  lastRxAt = Date.now();
  for (const line of stream.push(buf)) {
    if (/^\$..GGA,/.test(line) && ntrip) ntrip.setGga(line);
    send('nmea', line);
  }
}

// Certains adaptateurs USB-série ne livrent les données reçues que lorsqu'on leur écrit :
// si le port reste muet et qu'aucune correction n'est envoyée, un retour à la ligne le relance.
function startKeepAlive() {
  lastRxAt = Date.now();
  keepAliveTimer = setInterval(() => {
    const now = Date.now();
    if (link && now - lastRxAt > 700 && now - lastRtcmAt > 1500) {
      link.write(Buffer.from('\r\n'));
      lastRxAt = now;
    }
  }, 250);
}

function startNtrip(n) {
  if (!n || !n.enabled) return;
  ntripState = 'connecting';
  ntrip = new NtripClient(
    { host: n.host, port: n.port, mount: n.mount, user: n.user, pass: n.pass },
    {
      onRtcm: buf => {
        rtcmBytes += buf.length;
        rtcm.push(buf);
        lastRtcmAt = Date.now();
        if (link) link.write(buf);
      },
      onStatus: (text, state) => {
        ntripState = state;
        send('ntrip', { state, rtcmBytes, text, rtcm: rtcm.snapshot() });
      }
    }
  );
  // Compteur d'octets et état envoyés à l'interface chaque seconde (voyants)
  ntripTimer = setInterval(() => send('ntrip', { state: ntripState, rtcmBytes, rtcm: rtcm.snapshot() }), 1000);
  ntrip.start();
}

function connect(cfg) {
  closeAll();
  if (cfg.source === 'usb') {
    if (!cfg.port) return status(false, 'Choisis un port USB.');
    const port = new SerialPort({ path: cfg.port, baudRate: cfg.baud || 115200, autoOpen: false });
    port.on('data', onData);
    port.on('error', e => status(false, `Erreur du port : ${e.message}`));
    port.on('close', () => { if (link && link.port === port) { link = null; status(false, 'Module déconnecté'); } });
    port.open(err => {
      if (err) return status(false, `Ouverture impossible : ${err.message}`);
      link = { port, write: b => port.write(b), close: () => port.isOpen && port.close(() => {}) };
      status(true, `Module connecté sur ${cfg.port} à ${cfg.baud} bauds`);
      startKeepAlive();
      startNtrip(cfg.ntrip);
    });
  } else if (cfg.source === 'tcp') {
    const sock = net.connect(cfg.tcpPort, cfg.tcpHost, () => {
      link = { write: b => sock.write(b), close: () => sock.destroy() };
      status(true, `Récepteur TCP ${cfg.tcpHost}:${cfg.tcpPort}`);
      startNtrip(cfg.ntrip);
    });
    sock.on('data', onData);
    sock.on('error', e => status(false, `Erreur TCP : ${e.message}`));
    sock.on('close', () => { if (link) { link = null; status(false, 'Connexion TCP fermée'); } });
  } else {
    status(false, 'Source inconnue.');
  }
}

// Mises à jour : version installée et page de téléchargement GitHub (seule adresse autorisée)
ipcMain.on('native:appVersion', e => { e.returnValue = app.getVersion(); });
ipcMain.on('native:openExternal', (_e, url) => {
  if (typeof url !== 'string') return;
  // GitHub (mises à jour) ou position à ouvrir dans Google Maps (latitude, longitude uniquement)
  // ou page de réglage de l'antenne Zenith60 (adresse exacte)
  if (url.startsWith('https://github.com/sebus066/rtk-terrain/') || url === 'http://192.168.10.1/' ||
    /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(url)) shell.openExternal(url);
});
ipcMain.on('native:connect', (_e, json) => connect(JSON.parse(json)));

// Commande texte envoyée au récepteur (ex. « gngga 1 », « saveconfig »)
ipcMain.on('native:sendRaw', (_e, text) => {
  if (link) link.write(Buffer.from(`${text}\r\n`, 'latin1'));
});

ipcMain.on('native:sourceTable', async (_e, json) => {
  try {
    const text = await fetchSourceTable(JSON.parse(json));
    send('sourcetable', { ok: true, text });
  } catch (e) {
    send('sourcetable', { ok: false, text: e.message });
  }
});

ipcMain.on('native:disconnect', () => {
  closeAll();
  status(false, 'Déconnecté.');
});

ipcMain.on('native:listPorts', async () => {
  try {
    const list = await SerialPort.list();
    send('ports', list.map(p => ({
      id: p.path,
      name: p.manufacturer ? `${p.path} (${p.manufacturer})` : p.path
    })));
  } catch (e) {
    send('ports', []);
  }
});

ipcMain.on('native:saveFile', async (_e, json) => {
  const { name, content, base64 } = JSON.parse(json);
  const res = await dialog.showSaveDialog(win, { defaultPath: name });
  if (res.canceled || !res.filePath) return;
  fs.writeFileSync(res.filePath, base64 ? Buffer.from(content, 'base64') : content, base64 ? undefined : 'utf8');
  send('toast', `Fichier enregistré : ${path.basename(res.filePath)}`);
});

// Version App Store : l'application est enfermée dans son propre dossier. Le dossier des sauvegardes est donc
// choisi une fois par l'utilisateur ; macOS fournit un jeton (« bookmark ») qui rouvre l'accès aux lancements suivants.
const backupAccess = () => path.join(app.getPath('userData'), 'dossier-sauvegardes.json');
let backupDir = null;        // dossier choisi, accès ouvert
let backupAsked = false;     // une seule demande par lancement

function openBackupDir() {
  if (backupDir) return backupDir;
  try {
    const saved = JSON.parse(fs.readFileSync(backupAccess(), 'utf8'));
    app.startAccessingSecurityScopedResource(saved.bookmark);
    fs.accessSync(saved.dir, fs.constants.W_OK);
    backupDir = saved.dir;
  } catch (e) { backupDir = null; }
  return backupDir;
}

async function chooseBackupDir() {
  if (openBackupDir() || backupAsked || !win) return backupDir;
  backupAsked = true;
  const res = await dialog.showOpenDialog(win, {
    message: 'Choisis le dossier où RTK Terrain enregistrera ses sauvegardes automatiques (par exemple Documents).',
    buttonLabel: 'Utiliser ce dossier',
    properties: ['openDirectory', 'createDirectory'],
    securityScopedBookmarks: true
  });
  if (res.canceled || !res.filePaths.length) return null;
  backupDir = res.filePaths[0];
  const bookmark = res.bookmarks && res.bookmarks[0];
  if (bookmark) fs.writeFileSync(backupAccess(), JSON.stringify({ dir: backupDir, bookmark }), 'utf8');
  return backupDir;
}

// Sauvegarde automatique dans Documents/RTK Terrain (hors de l'application)
ipcMain.on('native:autoBackup', async (_e, json) => {
  try {
    const { name, content } = JSON.parse(json);
    const root = process.mas ? await chooseBackupDir() : app.getPath('documents');
    if (!root) return send('backup', { ok: false, text: 'aucun dossier de sauvegarde choisi' });
    const dir = path.basename(root) === 'RTK Terrain' ? root : path.join(root, 'RTK Terrain');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, path.basename(name));
    fs.writeFileSync(`${file}.tmp`, content, 'utf8');
    fs.renameSync(`${file}.tmp`, file);
    send('backup', { ok: true, text: `${path.basename(path.dirname(dir))}/RTK Terrain/${path.basename(name)}, ${Math.round(Buffer.byteLength(content) / 1024)} ko` });
  } catch (e) {
    send('backup', { ok: false, text: e.message });
  }
});

// Rapport de levé : page HTML convertie en PDF (A4), puis enregistrée où l'utilisateur le souhaite
ipcMain.on('native:printPdf', async (_e, json) => {
  const { name, html } = JSON.parse(json);
  const tmp = path.join(app.getPath('temp'), `rtkterrain-rapport-${Date.now()}.html`);
  const view = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    fs.writeFileSync(tmp, html, 'utf8');
    await view.loadFile(tmp);
    const pdf = await view.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
    const res = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!res.canceled && res.filePath) {
      fs.writeFileSync(res.filePath, pdf);
      send('toast', `Rapport enregistré : ${path.basename(res.filePath)}`);
    }
  } catch (e) {
    send('toast', `Rapport impossible : ${e.message}`);
  } finally {
    view.destroy();
    fs.rm(tmp, () => {});
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'RTK Terrain',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required'   // sons d'alerte
    }
  });
  // Version packagée : interface copiée dans ./www. En développement : ../shared/www.
  const wwwDir = fs.existsSync(path.join(__dirname, 'www'))
    ? path.join(__dirname, 'www')
    : path.join(__dirname, '..', 'shared', 'www');
  win.loadFile(path.join(wwwDir, 'index.html'));
  // Politique de confidentialité : ouverte dans le navigateur de l'utilisateur
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith('https://sebus066.github.io/rtk-terrain/')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => { win = null; closeAll(); });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { closeAll(); app.quit(); });
