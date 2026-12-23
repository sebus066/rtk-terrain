// Pont entre l'interface web et l'application iPhone : même contrat que « native » sur Android et ordinateur.
(() => {
  const post = (name, arg) => window.webkit.messageHandlers.rtk.postMessage({ name, arg: arg === undefined ? null : arg });
  // Appels avec réponse immédiate : WebKit bloque la page pendant prompt(), l'application répond sans rien afficher
  const ask = (name, arg) => window.prompt('rtk:' + name, arg || '');
  window.native = Object.freeze({
    platform: 'ios',
    appVersion: () => '%VERSION%',
    connect: json => post('connect', json),
    disconnect: () => post('disconnect'),
    listPorts: () => {},   // pas de récepteur USB sur iPhone
    listBluetooth: scan => post('listBluetooth', !!scan),
    sendRaw: text => post('sendRaw', String(text)),
    sourceTable: json => post('sourceTable', json),
    phoneGps: on => post('phoneGps', !!on),
    vibrate: json => post('vibrate', json),
    saveFile: json => post('saveFile', json),
    autoBackup: json => post('autoBackup', json),
    fileBegin: () => ask('fileBegin') || '',
    fileAppend: (id, text) => ask('fileAppend', id + '\n' + text) === 'ok',
    fileEnd: json => post('fileEnd', json),
    fileAbort: id => post('fileAbort', id),
    printPdf: json => post('printPdf', json),
    openMap: (lat, lon) => post('openMap', [lat, lon]),
    openAntennaPage: () => post('openAntennaPage')
  });
  // Alertes audibles même avec le bouton silencieux de l'iPhone
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ancien iOS */ }
  // Sans cela, iOS agrandit la page dès qu'on touche un champ de saisie
  document.addEventListener('DOMContentLoaded', () => {
    const v = document.querySelector('meta[name=viewport]');
    if (v) v.content += ',maximum-scale=1';
  });
})();
