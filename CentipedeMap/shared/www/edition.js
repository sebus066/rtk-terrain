/* Répartition du travail :
 *   'terrain' : téléphone (Android, iPhone, iPad), relevé sur le terrain (tombes, croix, carrés, topo, réseaux) et envoi à l'ordinateur ;
 *   'bureau'  : Mac, Windows, Linux, gestion complète (places disponibles, numérotation, rapport, tableau).
 * Forçable pour les essais : localStorage « rtkterrain.edition » = 'terrain' ou 'bureau'. */
window.RTK_EDITION = localStorage.getItem('rtkterrain.edition') || (/Android/i.test(navigator.userAgent) || (window.native && window.native.platform === 'ios') ? 'terrain' : 'bureau');
