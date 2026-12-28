/* ===== 00-noyau.js ===== */
/* Guide de Florence. Les lieux sont dans lieux.json, rien d'autre à modifier pour mettre la data à jour. */

const CENTRE = [43.7696, 11.2558];
const COULEURS = ['#B4472E', '#2E5A88', '#5F6F3A', '#C8902B', '#7A3E65', '#2D7F7A', '#8A5A3C', '#555B66'];
const SERVICE_ITINERAIRE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';
const METRES_PAR_MINUTE = 75; // marche, pour l'estimation en ligne droite

const $ = id => document.getElementById(id);
const etat = {
  lieux: [], couleur: {}, filtre: null, rayon: 200,
  moi: null, precision: null, geoRefusee: false,
  choisi: null, zone: null, trace: null, autourActif: false,
};
const marqueurs = new Map();

/* Outils */
function distance(a, b) { // mètres, formule de haversine
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function texteDistance(m) { // « 640 m », « 1 km », « 1,5 km » : dizaines de mètres, puis kilomètres avec une décimale, sans « ,0 »
  const dizaines = Math.round(m / 10) * 10;
  if (dizaines < 1000) return dizaines + ' m';
  return (m / 1000).toFixed(1).replace(/\.0$/, '').replace('.', ',') + ' km';
}
function texteDuree(minutes) {
  const m = Math.max(1, Math.round(minutes));
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
}
function el(balise, classe, texte) {
  const e = document.createElement(balise);
  if (classe) e.className = classe;
  if (texte != null) e.textContent = texte;
  return e;
}
let minuterie;
function message(texte) {
  const m = $('message'), mention = document.querySelector('.leaflet-control-attribution');
  m.textContent = texte; m.style.display = 'block';
  /* Juste au-dessus de la mention du fond de carte, qu'elle tienne sur une ligne ou sur deux. */
  const haut = mention ? mention.getBoundingClientRect() : null;
  m.style.bottom = haut && haut.height ? Math.round(document.documentElement.clientHeight - haut.top + 6) + 'px' : '';
  clearTimeout(minuterie); minuterie = setTimeout(() => (m.style.display = 'none'), 4200);
}
const visibles = () => etat.lieux.filter(l => !etat.filtre || l.categorie === etat.filtre);

/* ===== 05-carte.js ===== */
/* Carte : création, gestes tactiles, fond de carte. */
const carte = L.map('map', {
  zoomControl: false,          // sur téléphone on zoome avec les doigts, pas avec des boutons
  dragging: true,              // un doigt : déplacer
  touchZoom: true,             // deux doigts : pincer pour zoomer
  doubleClickZoom: true,       // double appui : zoomer d'un cran
  bounceAtZoomLimits: false,   // pas d'effet élastique quand on pince au-delà des limites de zoom
  minZoom: 3,                  // évite de se retrouver avec une carte du monde minuscule
  maxZoom: 19,                 // dit ici : le fond vectoriel n'annonce pas de zoom maximal à Leaflet
}).setView(CENTRE, 15);

/* Safari sur iPhone : empêche le zoom de la page entière au pincement (le reste est réglé en CSS). */
document.addEventListener('gesturestart', e => e.preventDefault());

/* Zone d'avis, placée sous le bandeau « lieux d'essai » et le bouton de position.
   Elle reçoit l'avis du fond de carte (ci-dessous) et les avis de position (20-position.js). */
const zoneAvis = el('div'); zoneAvis.id = 'avis'; document.body.append(zoneAvis);
function placerAvis() {
  const bas = Math.max($('essai').getBoundingClientRect().bottom, $('moi').getBoundingClientRect().bottom);
  zoneAvis.style.top = Math.round(bas + 8) + 'px';
}
placerAvis(); addEventListener('resize', placerAvis);
if (window.ResizeObserver) new ResizeObserver(placerAvis).observe($('essai')); // le bandeau apparaît après le chargement des lieux

/* Fond de carte.
   Fond voulu : les tuiles vectorielles OpenFreeMap (style « liberty »), dessinées par MapLibre GL dans la carte Leaflet,
   sans les icônes de lieux du style, qui brouillaient les pastilles. Noms de rues et de quartiers, eau, parcs et
   bâtiments restent.
   Repli silencieux sur les images OpenStreetMap : si l'adresse de la page contient ?fond=osm, si WebGL n'est pas
   disponible, si MapLibre n'est pas chargé, ou si le style n'est pas téléchargé et accepté 6 secondes après le démarrage.
   Les deux scripts de MapLibre sont chargés en différé (defer, voir index.html) : l'appli démarre sans les attendre. */
const FOND_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const FOND_MENTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
  + '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> '
  + 'Données <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
const FOND_OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const FOND_DELAI = 6000;      // ms laissées au fond vectoriel pour être en place
let fondDeCarte = null;       // la couche en place : L.tileLayer (images) ou L.maplibreGL (vectoriel). null tant que rien n'est décidé
let fondStyle = null;         // le style donné à MapLibre, gardé pour tout redemander au retour du réseau

/* Fond de carte qui ne charge pas : un seul avis discret, retiré dès que le fond revient. Même règle pour les deux fonds :
   au moins 3 tuiles ratées, et plus de ratées que de reçues depuis le dernier chargement. */
const avisFond = el('div', '', 'Le fond de carte ne charge pas. Vérifie ta connexion.');
avisFond.id = 'avis-fond'; avisFond.setAttribute('role', 'status'); avisFond.hidden = true; zoneAvis.append(avisFond);
let tuilesRatees = 0, tuilesRecues = 0;
function nouvellesTuiles() { tuilesRatees = tuilesRecues = 0; }
function tuileRatee(poids) { tuilesRatees += poids || 1; if (tuilesRatees >= 3 && tuilesRatees > tuilesRecues) avisFond.hidden = false; }
function tuileRecue() { tuilesRecues++; if (tuilesRecues >= tuilesRatees) avisFond.hidden = true; }
addEventListener('online', () => { // réseau revenu : on recharge le fond
  if (avisFond.hidden || !fondDeCarte) return;
  nouvellesTuiles();
  if (fondDeCarte.getMaplibreMap) fondDeCarte.getMaplibreMap().setStyle(fondStyle, { diff: false }); // tout redemander : description des tuiles, tuiles, polices
  else fondDeCarte.redraw();
});

/* Fond de repli : les images OpenStreetMap (le fond d'origine de l'appli). */
function fondOsm() {
  fondDeCarte = L.tileLayer(FOND_OSM, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
  fondDeCarte.on('loading', nouvellesTuiles).on('tileerror', () => tuileRatee()).on('tileload', tuileRecue).addTo(carte);
}

function webglDisponible() {
  try {
    const essai = document.createElement('canvas'), gl = essai.getContext('webgl2') || essai.getContext('webgl');
    const rendre = gl && gl.getExtension('WEBGL_lose_context');
    if (rendre) rendre.loseContext(); // contexte d'essai : rendu tout de suite
    return !!gl;
  } catch (e) { return false; }
}

/* Le style sans ses couches de lieux (points d'intérêt). On se fie à la couche de données « poi » des tuiles, pas au
   nom des couches du style. Lève une erreur si ce qu'on a reçu n'est pas un style. */
function styleSansLieux(style) {
  if (!style || typeof style !== 'object' || style.version !== 8 || !Array.isArray(style.layers) || !style.sources || typeof style.sources !== 'object') throw new Error('style illisible');
  const couches = style.layers.filter(c => c && typeof c === 'object' && c['source-layer'] !== 'poi');
  if (!couches.length) throw new Error('style sans couche');
  return { ...style, layers: couches };
}

/* Retire une couche vectorielle, même à moitié posée (MapLibre a pu échouer en plein milieu de sa création). */
function retirerFondVectoriel(couche) {
  if (!couche._glMap) couche._glMap = { remove() {} }; // la couche (greffon 0.1.4) retire sa carte MapLibre sans vérifier qu'elle existe
  try { carte.removeLayer(couche); } catch (e) { /* rien de plus à défaire */ }
}

/* Pose le fond vectoriel. accepte(couche) est appelé quand MapLibre a accepté le style, refuse() s'il le rejette.
   Lève une erreur si la carte MapLibre ne se crée pas (WebGL refusé au dernier moment). */
function fondVectoriel(style, accepte, refuse) {
  const couche = L.maplibreGL({
    style,
    attributionControl: { customAttribution: FOND_MENTION }, // lue par la couche Leaflet, qui la met dans la mention de la carte
    interactive: false,                                      // tous les gestes restent à Leaflet : ni rotation ni inclinaison au doigt
    dragRotate: false, pitchWithRotate: false, touchPitch: false, bearing: 0, pitch: 0, maxPitch: 0,
  });
  try { couche.addTo(carte); } catch (e) { retirerFondVectoriel(couche); throw e; }
  const gl = couche.getMaplibreMap();
  ['dragRotate', 'touchPitch', 'keyboard'].forEach(geste => { if (gl[geste]) gl[geste].disable(); });
  if (gl.touchZoomRotate) gl.touchZoomRotate.disableRotation();

  let styleAccepte = false;
  gl.once('style.load', () => { styleAccepte = true; accepte(couche); });
  gl.on('error', e => {
    const source = e && (e.sourceId || e.tile);
    if (!styleAccepte) { if (!source) setTimeout(refuse, 0); return; } // erreur avant l'acceptation du style : MapLibre le juge illisible (on sort d'abord de son traitement)
    if (e.tile) tuileRatee(); else if (source) tuileRatee(3);    // tuile ratée, ou description des tuiles injoignable (rien ne viendra)
  });
  gl.on('sourcedata', e => { if (e.tile && e.tile.state === 'loaded') tuileRecue(); });
  gl.on('idle', () => { if (!tuilesRatees) avisFond.hidden = true; });
  carte.on('movestart', () => { if (fondDeCarte === couche) nouvellesTuiles(); });
  return couche;
}

function choisirFond() {
  // Fond par défaut : le plan OpenStreetMap, où tous les noms de rues sont lisibles. Le fond vectoriel épuré reste accessible par ?fond=net.
  if (new URLSearchParams(location.search).get('fond') !== 'net' || !webglDisponible()) { fondOsm(); return; }
  const arret = new AbortController();
  let tranche = false, enCours = null;
  const repli = () => {
    if (tranche) return;
    tranche = true; clearTimeout(garde); arret.abort();
    if (enCours) retirerFondVectoriel(enCours);
    fondOsm();
  };
  const garde = setTimeout(repli, FOND_DELAI);
  const style = fetch(FOND_STYLE, { signal: arret.signal })
    .then(rep => { if (!rep.ok) throw new Error('réponse ' + rep.status); return rep.text(); })
    .then(texte => styleSansLieux(JSON.parse(texte)));
  /* Les scripts chargés en différé ont fini (chargés ou en échec) quand la page est entièrement lue. */
  const scripts = new Promise(suite => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', suite, { once: true }); else suite();
  });
  Promise.all([style, scripts]).then(([sansLieux]) => {
    if (tranche) return;
    if (!window.maplibregl || !maplibregl.Map || !L.maplibreGL) throw new Error('MapLibre absent');
    enCours = fondVectoriel(sansLieux, couche => {
      if (tranche) return;
      tranche = true; clearTimeout(garde);
      fondDeCarte = couche; fondStyle = sansLieux;
    }, repli);
  }).catch(repli);
}
choisirFond();

/* ===== 10-pastilles.js ===== */
/* Pastilles et filtres de catégories.
   Choix pour 50 à 150 lieux : pas de regroupement. Chaque lieu garde sa pastille de couleur, plus petite quand on
   dézoome (une variable CSS changée en fin de zoom, aucun marqueur reconstruit), et le toucher est résolu par la
   distance au doigt : un seul lieu sous le doigt ouvre sa fiche, plusieurs font zoomer sur eux. On ne peut donc pas
   ouvrir la mauvaise fiche dans une grappe, et choisir() continue de faire setIcon(icone()) sur chaque marqueur. */
const ZONE_PASTILLE = 44; // côté de la zone tactile, en px. À zoom 19, deux lieux distants de 10 m sont à 46 px.

/* Diamètre du rond dessiné. Il reste petit (16 px au plus, 22 px pour la pastille choisie) pour ne pas écraser le fond
   de carte : c'est la zone tactile transparente autour, toujours de 44 px, qui rend la pastille facile à toucher. */
function taillePastille(zoom) { return zoom >= 16 ? 16 : zoom >= 15 ? 14 : 10; }
function calerPastilles() {
  const t = taillePastille(carte.getZoom()), s = carte.getContainer().style;
  s.setProperty('--pastille', t + 'px'); s.setProperty('--lisere', (t >= 14 ? 2 : 1) + 'px');
}
const etatPastilles = { debutZoom: 0, tour: null };
carte.on('zoomstart', () => (etatPastilles.debutZoom = Date.now()));
carte.on('zoomend', calerPastilles);
calerPastilles();

function icone(lieu, choisie) {
  return L.divIcon({
    className: 'zone-pastille', iconSize: [ZONE_PASTILLE, ZONE_PASTILLE], iconAnchor: [ZONE_PASTILLE / 2, ZONE_PASTILLE / 2],
    html: `<div class="pastille${choisie ? ' choisie' : ''}" style="background:${etat.couleur[lieu.categorie] || '#555B66'}"></div>`,
  });
}

/* Appui sur une pastille. Le marqueur qui reçoit l'appui n'est pas forcément le plus proche du doigt quand les
   zones se recouvrent : on recalcule donc qui est sous le doigt. */
function toucherPastille(e, lieu) {
  if (Date.now() - etatPastilles.debutZoom < 400) return; // second appui d'un double appui, pendant le zoom : ignoré
  const o = e && e.originalEvent;
  const doigt = o && (o.clientX || o.clientY) ? carte.mouseEventToContainerPoint(o) : carte.latLngToContainerPoint([lieu.lat, lieu.lon]);
  const proches = visibles().map(l => ({ lieu: l, d: carte.latLngToContainerPoint([l.lat, l.lon]).distanceTo(doigt) }))
    .filter(x => x.d <= ZONE_PASTILLE / 2).sort((a, b) => a.d - b.d);
  if (proches.length < 2) { ouvrirFiche(proches.length ? proches[0].lieu : lieu); return; }

  const z = carte.getZoom(), zmax = carte.getMaxZoom();
  if (z < zmax) { // plusieurs lieux sous le doigt : on zoome sur eux, au milieu de la partie visible de la carte
    const zc = Math.min(zmax, z + 2), milieu = L.latLngBounds(proches.map(x => [x.lieu.lat, x.lieu.lon])).getCenter();
    carte.setView(carte.unproject(carte.project(milieu, zc).add([0, (basOccupe() - 80) / 2]), zc), zc);
    return;
  }
  // Zoom maximal : le plus proche du doigt. Un nouvel appui au même endroit passe au lieu suivant sous le doigt,
  // pour atteindre aussi les lieux empilés ou cachés par leurs voisins.
  const ici = carte.project(carte.containerPointToLatLng(doigt), z);
  let t = etatPastilles.tour;
  if (t && t.lieux[t.rang] === etat.choisi && t.ici.distanceTo(ici) <= 12) t.rang = (t.rang + 1) % t.lieux.length;
  else t = etatPastilles.tour = { ici, rang: 0, lieux: proches.map(x => x.lieu) };
  ouvrirFiche(t.lieux[t.rang]);
}

function dessinerPastilles() {
  marqueurs.forEach(m => m.remove()); marqueurs.clear(); etatPastilles.tour = null;
  visibles().forEach(lieu => {
    const choisie = lieu === etat.choisi;
    const m = L.marker([lieu.lat, lieu.lon], { icon: icone(lieu, choisie), title: lieu.nom, keyboard: false, zIndexOffset: choisie ? 500 : 0 })
      .addTo(carte).on('click', e => toucherPastille(e, lieu));
    marqueurs.set(lieu.id, m);
  });
}

/* Filtres : une puce par catégorie, sur une ligne qui défile. */
function marquerFiltre() {
  const nav = $('filtres');
  nav.querySelectorAll('.puce').forEach(b => {
    const active = b.categorie === etat.filtre;
    b.setAttribute('aria-pressed', String(active));
    // La puce active est ramenée au milieu de la barre : elle reste visible même en bout de liste.
    if (active) nav.scrollLeft = b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2;
  });
}
function dessinerFiltres() {
  const nav = $('filtres'); nav.textContent = '';
  const ajouter = (nom, couleur) => {
    const b = el('button', 'puce'); b.categorie = nom;
    if (couleur) { const i = el('i'); i.style.background = couleur; b.append(i); }
    b.append(el('span', '', nom || 'Tout'));
    b.onclick = () => {
      etat.filtre = nom; marquerFiltre();
      /* Le filtre masque le lieu dont la fiche est ouverte : la fiche se ferme. Un itinéraire en cours, lui, continue. */
      if (etat.choisi && !itineraireEnCours() && !visibles().includes(etat.choisi)) fermerPanneau();
      dessinerPastilles(); if (etat.autourActif) autourDeMoi();
    };
    nav.append(b);
  };
  ajouter(null);
  Object.keys(etat.couleur).forEach(c => ajouter(c, etat.couleur[c]));
  marquerFiltre();
}

/* ===== 15-panneau.js ===== */
/* Panneau du bas : deux hauteurs (moyenne et grande), geste de tirer, fermeture, cadrage de la carte au-dessus du panneau.
   On tire la poignée ou l'en-tête. Le contenu (#corps) défile tout seul : aucun geste de tirer n'y est branché,
   donc faire défiler un texte long ne déplace jamais le panneau. */
const volet = $('panneau');
const poignee = el('button'); poignee.id = 'poignee'; poignee.type = 'button';
poignee.setAttribute('aria-label', 'Agrandir le panneau');
volet.prepend(poignee);

let voletPrise = null;   // geste de tirer en cours
let voletLacheA = -1e9;  // moment du dernier lâcher après un tirage, pour ignorer le clic qui le suit
let voletFin = null;     // minuteur de fin d'animation

const voletOuvert = () => volet.classList.contains('ouvert');
/* Vrai si l'évènement vient de la poignée ou de l'en-tête, hors bouton de fermeture. On ne se fie pas à « pas dans #corps » :
   un bouton du contenu peut avoir été retiré de la page par son propre clic avant que ce clic n'arrive au panneau. */
const voletPoigne = e => e.target === volet || (!!e.target.closest('#poignee, #entete') && !e.target.closest('#fermer'));

/* Remet le panneau au repos : plus d'animation, plus de hauteur forcée. */
function voletNet() {
  clearTimeout(voletFin); voletFin = null;
  volet.classList.remove('libre', 'anime', 'sortie');
  volet.style.height = '';
}

/* Hauteurs en pixels pour le contenu du moment : [moyenne, grande]. */
function hauteursPanneau() {
  if (volet.classList.contains('anime')) voletNet();
  const grand = volet.classList.contains('grand'), libre = volet.classList.contains('libre'), forcee = volet.style.height;
  volet.classList.remove('libre'); volet.style.height = '';
  volet.classList.remove('grand'); const moyenne = volet.offsetHeight;
  volet.classList.add('grand'); const grande = volet.offsetHeight;
  volet.classList.toggle('grand', grand); volet.classList.toggle('libre', libre); volet.style.height = forcee;
  return [moyenne, Math.max(moyenne, grande)];
}

/* nom : 'moyenne' ou 'grande'. depuis : hauteur de départ en pixels, si on veut une animation. */
function reglerHauteur(nom, depuis) {
  voletNet();
  volet.classList.toggle('grand', nom === 'grande');
  poignee.setAttribute('aria-label', nom === 'grande' ? 'Réduire le panneau' : 'Agrandir le panneau');
  if (depuis == null || !voletOuvert()) return;
  const vers = volet.offsetHeight;
  if (Math.abs(vers - depuis) < 2) return;
  volet.classList.add('libre'); volet.style.height = depuis + 'px';
  void volet.offsetHeight; // l'animation part bien de la hauteur de départ
  volet.classList.add('anime'); volet.style.height = vers + 'px';
  voletFin = setTimeout(voletNet, 280);
}
volet.addEventListener('transitionend', e => { if (e.target === volet && e.propertyName === 'height') voletNet(); });

function ouvrirPanneau(titre, sous) {
  const dejaOuvert = voletOuvert();
  if (voletPrise) voletPrise.annule = true;
  voletNet();
  arreterVeilleListe();
  $('titre').textContent = titre; $('sous').textContent = sous || '';
  const corps = $('corps');
  corps.textContent = ''; corps.scrollTop = 0; corps.classList.remove('fiche');
  /* La hauteur choisie est gardée tant que le panneau reste ouvert (liste, fiche, retour à la liste).
     Quand c'est un itinéraire qui prend le panneau : retour à la hauteur moyenne pour laisser voir la carte.
     On ne se fie pas à etat.trace : le tracé n'est dessiné qu'après l'ouverture du panneau, et il n'y en a pas
     quand on est trop loin. */
  if (!dejaOuvert || itineraireEnCours()) reglerHauteur('moyenne');
  volet.classList.add('ouvert');
  return corps;
}

function fermerPanneau() {
  const etaitOuvert = voletOuvert();
  if (voletPrise) voletPrise.annule = true;
  clearTimeout(voletFin); voletFin = null;
  volet.classList.remove('ouvert', 'anime');
  if (etaitOuvert) { volet.classList.add('sortie'); voletFin = setTimeout(voletNet, 240); } // glisse sous la barre, puis disparaît
  choisir(null); effacerTrace();
  if (etat.zone) { etat.zone.remove(); etat.zone = null; }
  etat.autourActif = false;
  arreterVeilleListe(); oublierListe();
}
$('fermer').onclick = fermerPanneau;

/* Tirer la poignée ou l'en-tête : vers le haut pour la grande hauteur, vers le bas pour la moyenne, plus bas pour fermer. */
volet.addEventListener('pointerdown', e => {
  if (!voletOuvert() || voletPrise || !voletPoigne(e) || (e.pointerType === 'mouse' && e.button)) return;
  const [moyenne, grande] = hauteursPanneau();
  voletPrise = {
    id: e.pointerId, y0: e.clientY, h0: volet.offsetHeight, moyenne, grande,
    mini: poignee.offsetHeight + $('entete').offsetHeight, bouge: false, y: e.clientY, t: e.timeStamp, v: 0,
  };
  try { volet.setPointerCapture(e.pointerId); } catch (err) { /* sans capture, le geste marche quand même au doigt */ }
});
volet.addEventListener('pointermove', e => {
  const g = voletPrise; if (!g || g.annule || e.pointerId !== g.id) return;
  const dy = e.clientY - g.y0;
  if (!g.bouge) {
    if (Math.abs(dy) < 10) return;
    g.bouge = true; voletNet(); volet.classList.add('libre');
  }
  const dt = e.timeStamp - g.t;
  if (dt > 0) { g.v = g.v * .5 + ((e.clientY - g.y) / dt) * .5; g.y = e.clientY; g.t = e.timeStamp; } // pixels par milliseconde, positif vers le bas
  let h = g.h0 - dy;
  if (h > g.grande) h = g.grande + (h - g.grande) * .15; // résistance au-delà de la grande hauteur
  volet.style.height = Math.max(g.mini, h) + 'px';
});
function voletLache(e) {
  const g = voletPrise; if (!g || e.pointerId !== g.id) return;
  voletPrise = null;
  if (g.annule) { voletLacheA = e.timeStamp; return; }
  if (!g.bouge) return; // simple toucher : c'est le clic qui change la hauteur
  voletLacheA = e.timeStamp;
  const h = volet.offsetHeight, milieu = (g.moyenne + g.grande) / 2;
  if (e.type === 'pointercancel') { reglerHauteur(g.h0 > milieu ? 'grande' : 'moyenne', h); return; }
  const v = e.timeStamp - g.t > 120 ? 0 : g.v; // doigt arrêté avant de lâcher : pas d'élan
  if (h < g.moyenne - Math.min(90, g.moyenne * .3) || (v > .5 && h < g.moyenne - 10)) { fermerPanneau(); return; }
  reglerHauteur(v < -.5 ? 'grande' : v > .5 ? 'moyenne' : h > milieu ? 'grande' : 'moyenne', h);
}
volet.addEventListener('pointerup', voletLache);
volet.addEventListener('pointercancel', voletLache);
/* Toucher la poignée ou l'en-tête sans tirer : passe d'une hauteur à l'autre. */
volet.addEventListener('click', e => {
  if (!voletOuvert() || !voletPoigne(e) || e.timeStamp - voletLacheA < 400) return;
  reglerHauteur(volet.classList.contains('grand') ? 'moyenne' : 'grande', volet.offsetHeight);
});

function choisir(lieu) {
  const avant = etat.choisi; etat.choisi = lieu;
  [avant, lieu].forEach(l => { if (l && marqueurs.has(l.id)) marqueurs.get(l.id).setIcon(icone(l, l === lieu)).setZIndexOffset(l === lieu ? 500 : 0); });
}

/* Hauteur vraiment occupée en bas de l'écran : la barre, plus le panneau s'il est ouvert. */
function basOccupe() {
  return $('barre').offsetHeight + (voletOuvert() ? volet.offsetHeight : 0);
}
/* Bas à réserver quand on cadre la carte. En grande hauteur le panneau cache presque toute la carte :
   on cadre alors pour la hauteur moyenne, celle où la carte se voit quand on rabaisse le panneau. */
function basCarte() {
  if (!voletOuvert()) return $('barre').offsetHeight;
  return $('barre').offsetHeight + Math.min(volet.offsetHeight, hauteursPanneau()[0]);
}
/* Haut de l'écran pris par ce qui est réellement affiché, en pixels : filtres, bandeau « lieux d'essai », bouton de
   position, et les avis (fond de carte, position) si avecAvis. Un élément masqué ne compte pas. */
function hautCarte(avecAvis) {
  const bas = e => { const r = e.getBoundingClientRect(); return r.height ? r.bottom : 0; };
  return Math.max(bas($('filtres')), bas($('essai')), bas($('moi')), avecAvis ? bas(zoneAvis) : 0);
}
/* Marges haute et basse de la partie de carte qu'on voit. dessus : pixels à garder en plus en haut, pour ce qui se
   dessine au-dessus des limites à cadrer (le marqueur d'arrivée). Toujours au moins 120 px de carte entre les deux
   marges : si la place manque, on cesse d'abord de compter les avis, qui se ferment, puis on rogne le bas. */
function margesCarte(dessus) {
  const libre = carte.getSize().y - 120, plus = 12 + (dessus || 0), bas = basCarte() + 16;
  let haut = hautCarte(true) + plus;
  if (haut + bas > libre) haut = Math.max(hautCarte(false) + plus, libre - bas);
  return { haut, bas: Math.max(0, Math.min(bas, libre - haut)) };
}
function cadrer(limites, dessus) {
  const m = margesCarte(dessus);
  carte.fitBounds(limites, { paddingTopLeft: [24, m.haut], paddingBottomRight: [24, m.bas], maxZoom: 18 });
}

/* ===== 20-position.js ===== */
/* Position GPS : point bleu, bouton « me situer » (position inconnue, connue, suivi actif), avis en clair. */
const LOIN_DE_FLORENCE = 5000; // mètres depuis CENTRE : au-delà, on le dit
const PEU_PRECIS = 100;        // mètres : au-delà, la position est annoncée comme peu précise
const RECHERCHE = 'Recherche de ta position…';
let pointMoi, cercleMoi;
let veilleGps = null, veilleEnErreur = false, gardeGps = null;
let suiviActif = false, recentrageVoulu = false, demandeEnCours = false, carteEnZoom = false;

/* Bouton : trois états visibles, plus une marque quand la localisation est refusée. */
function majBoutonMoi() {
  const b = $('moi'), e = suiviActif ? 'suivi' : etat.moi ? 'connue' : 'inconnue';
  b.dataset.etat = e;
  b.classList.toggle('ok', !!etat.moi);
  b.classList.toggle('refus', !etat.moi && etat.geoRefusee);
  b.setAttribute('aria-pressed', String(suiviActif));
  b.setAttribute('aria-label', e === 'suivi' ? 'La carte suit ma position' : e === 'connue' ? 'Recentrer la carte sur ma position'
    : etat.geoRefusee ? 'Localisation refusée. Appuie pour savoir comment l\'autoriser' : 'Me situer sur la carte');
}
function afficherMoi() {
  if (!etat.moi) return;
  if (!pointMoi) {
    cercleMoi = L.circle(etat.moi, { radius: etat.precision || 0, color: '#2F6FDB', weight: 1.5, opacity: .7, fillOpacity: .12, interactive: false }).addTo(carte);
    pointMoi = L.marker(etat.moi, { icon: L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="point-moi"></div>' }), interactive: false, zIndexOffset: 1000 }).addTo(carte);
  } else {
    pointMoi.setLatLng(etat.moi); cercleMoi.setLatLng(etat.moi).setRadius(etat.precision || 0);
  }
  majBoutonMoi();
}

/* Avis de position : une seule carte à la fois, que l'utilisateur ferme lui-même. */
let avisMoi = null, genreAvis = null;
function fermerAvisMoi() { if (avisMoi) { avisMoi.remove(); avisMoi = null; genreAvis = null; } }
function ouvrirAvisMoi(genre, texte, action, faire) {
  fermerAvisMoi(); genreAvis = genre;
  avisMoi = el('div'); avisMoi.id = 'avis-position'; avisMoi.setAttribute('role', 'status');
  const bloc = el('div', 'bloc'); bloc.append(el('p', '', texte));
  if (action) { const a = el('button', 'aller', action); a.onclick = faire; bloc.append(a); }
  const x = el('button', 'clore', '×'); x.setAttribute('aria-label', 'Fermer ce message'); x.onclick = fermerAvisMoi;
  avisMoi.append(bloc, x);
  placerAvis(); zoneAvis.prepend(avisMoi);
}
function consigneLocalisation(agent) { // où autoriser la localisation, selon le téléphone
  if (/iPhone|iPad|iPod/.test(agent)) return 'ouvre Réglages, Confidentialité et sécurité, Service de localisation, puis choisis ton navigateur.';
  if (/Android/.test(agent)) return 'dans Chrome, touche les trois points, puis Paramètres, Paramètres des sites, Position.';
  return 'ouvre les réglages du navigateur, cherche la position (ou localisation) et autorise ce site.';
}
function expliquerEchec(err) {
  if (err && err.code === 1) ouvrirAvisMoi('refus', 'Localisation refusée. Pour l\'autoriser : ' + consigneLocalisation(navigator.userAgent) + ' Ensuite recharge la page.');
  else if (!err || err.code !== 0) message('Position introuvable pour l\'instant. Vérifie que la localisation du téléphone est activée.');
}

/* Suivi de la position. `apres` est appelé une fois : sans argument si une position est connue, avec l'erreur sinon. */
let attente = [];
function prevenir(err) { clearTimeout(gardeGps); gardeGps = null; const a = attente; attente = []; a.forEach(f => f(err)); }
function arreterVeille() { if (veilleGps !== null) navigator.geolocation.clearWatch(veilleGps); veilleGps = null; veilleEnErreur = false; }
function suivrePosition(apres) {
  if (!navigator.geolocation) { message('Ce navigateur ne donne pas la position.'); if (apres) apres({ code: 0 }); return; }
  if (etat.moi) { if (apres) apres(); return; }
  if (apres) attente.push(apres);
  if (attente.length && !gardeGps) gardeGps = setTimeout(() => { veilleEnErreur = true; prevenir({ code: 3 }); }, 20000); // le téléphone ne répond pas du tout
  if (veilleGps !== null && veilleEnErreur) arreterVeille(); // nouvelle demande après un échec : on repart de zéro
  if (veilleGps !== null) return;
  veilleGps = navigator.geolocation.watchPosition(p => {
    etat.moi = [p.coords.latitude, p.coords.longitude]; etat.precision = p.coords.accuracy; etat.geoRefusee = false; veilleEnErreur = false;
    afficherMoi();
    if (genreAvis === 'refus' || (genreAvis === 'loin' && !loinDeFlorence())) fermerAvisMoi();
    if (suiviActif && !carteEnZoom) carte.panTo(centrePourMoi(carte.getZoom()));
    prevenir();
  }, err => {
    if (err.code === 1) { etat.geoRefusee = true; arreterVeille(); } else veilleEnErreur = true;
    majBoutonMoi(); prevenir(err);
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
}

/* Recentrage : la position tombe au milieu de la partie libre de l'écran, entre le haut (filtres, bandeau, avis) et le bas (barre, panneau). */
function hautOccupe() { return hautCarte(true); } // même mesure que pour cadrer la carte (15-panneau.js)
function centrePourMoi(zoom) {
  return carte.unproject(carte.project(etat.moi, zoom).add([0, (basOccupe() - hautOccupe()) / 2]), zoom);
}
function allerSurMoi() {
  let zoom = Math.max(carte.getZoom(), 17);
  if (etat.precision > PEU_PRECIS) { // position peu précise : on recule pour garder tout le cercle à l'écran
    const cercle = L.latLng(etat.moi).toBounds(2 * etat.precision);
    zoom = Math.min(zoom, carte.getBoundsZoom(cercle, false, [48, hautOccupe() + basOccupe() + 48]));
  }
  carte.setView(centrePourMoi(zoom), zoom);
}
function arreterSuivi() {
  recentrageVoulu = false;
  if (suiviActif) { suiviActif = false; majBoutonMoi(); }
}
function revenirAFlorence() { arreterSuivi(); fermerAvisMoi(); carte.setView(CENTRE, 15); }
/* Distance de la position à Florence, si elle dépasse LOIN_DE_FLORENCE : « 7,3 km », « 1105 km ». Sinon null. */
function loinDeFlorence() {
  const d = etat.moi ? distance(etat.moi, CENTRE) : 0;
  return d > LOIN_DE_FLORENCE ? (d > 10000 ? Math.round(d / 1000) + ' km' : texteDistance(d)) : null;
}
function centrerEtSuivre() {
  suiviActif = true; majBoutonMoi();
  const loin = loinDeFlorence();
  if (loin) {
    ouvrirAvisMoi('loin', 'Tu es à ' + loin + ' de Florence.', 'Revenir à Florence', revenirAFlorence);
  } else {
    if (genreAvis) fermerAvisMoi();
    if (etat.precision > PEU_PRECIS) message('Position peu précise : à ' + texteDistance(etat.precision) + ' près environ.');
  }
  allerSurMoi();
}
$('moi').onclick = () => {
  if (etat.moi) { centrerEtSuivre(); return; }
  recentrageVoulu = true;
  if (navigator.geolocation) message(RECHERCHE);
  if (demandeEnCours) return;
  demandeEnCours = true;
  suivrePosition(err => {
    demandeEnCours = false;
    if ($('message').textContent === RECHERCHE) $('message').style.display = 'none'; // la recherche est finie, on ne laisse pas traîner l'annonce
    if (!etat.moi) expliquerEchec(err);
    else if (recentrageVoulu) centrerEtSuivre();
    recentrageVoulu = false;
  });
};

/* Le suivi s'arrête dès qu'on déplace la carte au doigt, ou qu'une liste, une fiche ou un itinéraire s'affiche (la carte est alors cadrée sur autre chose). */
carte.on('dragstart', arreterSuivi);
const guetPanneau = new MutationObserver(() => { if ($('panneau').classList.contains('ouvert')) arreterSuivi(); });
guetPanneau.observe($('panneau'), { attributes: true, attributeFilter: ['class'] });
guetPanneau.observe($('titre'), { childList: true, characterData: true, subtree: true }); // ouvrirPanneau() réécrit toujours le titre
/* Zoom (pincement, double appui) pendant le suivi : on ne touche à rien pendant le geste, puis on recentre. */
carte.on('zoomstart', () => { carteEnZoom = true; });
carte.on('zoomend', () => { carteEnZoom = false; setTimeout(() => { if (suiviActif && !carteEnZoom) carte.panTo(centrePourMoi(carte.getZoom())); }, 0); });
carte.on('moveend', () => { carteEnZoom = false; });
majBoutonMoi();

/* ===== 30-autour.js ===== */
/* Autour de moi : liste des lieux dans le rayon, tenue à jour quand la position bouge. */
const CLE_RAYON = 'guide-florence-rayon';
const PAS_LISTE = 20;       // mètres : en dessous de ce déplacement, la liste ne bouge pas
let listeCentre = null;     // centre de la liste en cours ([lat, lon]), gardé aussi pendant une fiche ouverte depuis la liste
let listeSurMoi = false;    // vrai si ce centre est la position GPS
let listeVeille = null;     // minuteur, actif seulement quand la liste est à l'écran
let listeDoigt = false;     // un doigt est posé sur la liste
let listeGeste = 0;         // dernier moment où la liste a été touchée ou a défilé

/* Centre de la partie de carte qu'on voit entre les filtres et le panneau. */
function centreVisible() {
  const t = carte.getSize(), m = margesCarte();
  const p = carte.containerPointToLatLng([t.x / 2, (m.haut + t.y - m.bas) / 2]);
  return [p.lat, p.lng];
}
function lieuxAutour(centre) {
  return visibles().map(l => ({ lieu: l, d: distance(centre, [l.lat, l.lon]) }))
    .filter(x => x.d <= etat.rayon).sort((a, b) => a.d - b.d);
}
/* Le rayon écrit comme sur son bouton (« 1 km »). */
function texteRayon() {
  const b = [...document.querySelectorAll('#rayons button')].find(x => Number(x.dataset.r) === etat.rayon);
  return b ? b.textContent.trim() : texteDistance(etat.rayon);
}
/* La position sert de centre si elle est connue et à Florence. Plus loin (loinDeFlorence, 20-position.js), il n'y aurait
   aucun lieu autour d'elle : la recherche se fait autour du centre de la carte, comme sans GPS, et le panneau le dit. */
function moiAFlorence() { return !!etat.moi && !loinDeFlorence(); }
function textesListe(surMoi, nombre) {
  const loin = loinDeFlorence();
  return {
    titre: (surMoi ? 'Autour de moi, ' : 'Autour du centre, ') + texteRayon(),
    sous: (surMoi ? '' : (loin ? 'Tu es à ' + loin + ' de Florence' : 'Position indisponible') + ' : recherche autour du centre de la carte. ') +
      (nombre ? nombre + (nombre > 1 ? ' lieux' : ' lieu') + ', du plus proche au plus loin.' : ''),
  };
}
function ecrire(element, texte) { if (element.textContent !== texte) element.textContent = texte; }

/* Met les lignes de la liste à jour sur place : une ligne déjà affichée est gardée, seuls sa distance et son rang changent. */
function remplirListe(corps, trouves) {
  const gardees = new Map();
  [...corps.children].forEach(e => { if (e.lieu) gardees.set(e.lieu, e); else e.remove(); });
  trouves.forEach(({ lieu, d }, n) => {
    let b = gardees.get(lieu);
    if (b) gardees.delete(lieu);
    else {
      b = el('button', 'ligne'); b.lieu = lieu;
      const i = el('i'); i.style.background = etat.couleur[lieu.categorie];
      const t = el('div'); t.append(el('b', '', lieu.nom), el('span', '', lieu.categorie));
      b.append(i, t, el('em'));
      b.onclick = () => ouvrirFiche(lieu, true);
    }
    ecrire(b.lastChild, texteDistance(d));
    if (corps.children[n] !== b) corps.insertBefore(b, corps.children[n] || null);
  });
  gardees.forEach(b => b.remove());
  if (!trouves.length) {
    const rayons = [...document.querySelectorAll('#rayons button')].map(b => Number(b.dataset.r));
    corps.append(el('p', 'vide', 'Aucun lieu dans un rayon de ' + texteRayon() + '.' +
      (etat.rayon < Math.max(...rayons) ? ' Essaie un rayon plus large avec les boutons du bas.' : '')));
  }
}

function autourDeMoi() {
  /* Sans GPS, ou loin de Florence, le centre est gardé tant que la liste reste en cours : changer de rayon ou de
     catégorie, ou revenir d'une fiche, ne déplace pas la recherche. Il est repris sur la carte quand on touche « Autour de moi ». */
  const surMoi = moiAFlorence();
  const centre = surMoi ? etat.moi.slice() : listeCentre || centreVisible();
  const trouves = lieuxAutour(centre);

  choisir(null); effacerTrace(); etat.autourActif = true;
  if (etat.zone) etat.zone.remove();
  etat.zone = L.circle(centre, { radius: etat.rayon, color: '#B4472E', weight: 2, dashArray: '6 6', fillOpacity: .06, interactive: false }).addTo(carte);

  const t = textesListe(surMoi, trouves.length);
  const corps = ouvrirPanneau(t.titre, t.sous);
  listeCentre = centre; listeSurMoi = surMoi; listeDoigt = false; // lignes neuves : plus aucun doigt posé dessus
  remplirListe(corps, trouves);
  cadrer(etat.zone.getBounds());
  if (!listeVeille) listeVeille = setInterval(surveillerListe, 1000);
}

/* La position a bougé : mêmes lignes, nouvelles distances et nouvel ordre, sans toucher au défilement ni à la carte. */
function actualiserListe() {
  const corps = $('corps'), defile = corps.scrollTop, premiereFois = !listeSurMoi;
  listeCentre = etat.moi.slice(); listeSurMoi = true;
  const trouves = lieuxAutour(listeCentre);
  if (etat.zone) etat.zone.setLatLng(listeCentre);
  const t = textesListe(true, trouves.length);
  ecrire($('titre'), t.titre); ecrire($('sous'), t.sous);
  remplirListe(corps, trouves);
  corps.scrollTop = defile;
  if (premiereFois && etat.zone) cadrer(etat.zone.getBounds()); // la position vient d'arriver : la recherche a changé d'endroit
}
function surveillerListe() {
  if (!etat.autourActif || !$('panneau').classList.contains('ouvert')) { arreterVeilleListe(); return; }
  if (!moiAFlorence() || (listeSurMoi && distance(etat.moi, listeCentre) <= PAS_LISTE)) return;
  if (listeDoigt || Date.now() - listeGeste < 700) return; // un doigt est sur la liste, ou elle défile encore : on attend
  actualiserListe();
}
function arreterVeilleListe() { clearInterval(listeVeille); listeVeille = null; }
function oublierListe() { listeCentre = null; listeSurMoi = false; }

$('corps').addEventListener('touchstart', () => { listeDoigt = true; }, { passive: true });
['touchend', 'touchcancel'].forEach(nom => $('corps').addEventListener(nom, e => {
  listeDoigt = e.targetTouches.length > 0; listeGeste = Date.now();
}, { passive: true }));
$('corps').addEventListener('scroll', () => { listeGeste = Date.now(); }, { passive: true });

$('autour').onclick = () => {
  oublierListe();
  if (etat.moi || etat.geoRefusee) { autourDeMoi(); return; }
  message('Recherche de ta position…');
  suivrePosition(() => autourDeMoi());
};

/* Rayon : gardé d'une visite à l'autre. */
function reglerRayon(rayon) {
  etat.rayon = rayon;
  document.querySelectorAll('#rayons button').forEach(x => x.setAttribute('aria-pressed', String(Number(x.dataset.r) === rayon)));
}
$('rayons').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  reglerRayon(Number(b.dataset.r));
  try { localStorage.setItem(CLE_RAYON, String(etat.rayon)); } catch (err) { /* stockage indisponible : le rayon vaut pour cette visite */ }
  if (etat.autourActif) autourDeMoi();
};
try {
  const garde = Number(localStorage.getItem(CLE_RAYON));
  if ([...document.querySelectorAll('#rayons button')].some(b => Number(b.dataset.r) === garde)) reglerRayon(garde);
} catch (err) { /* stockage indisponible : rayon par défaut */ }

/* ===== 40-fiche.js ===== */
/* Fiche d'un lieu : description en paragraphes, horaires et prix sur plusieurs lignes, lien vers la source. */

/* Lignes non vides d'un champ des données. Tableau vide si le champ est vide. */
function lignesChamp(valeur) {
  if (Array.isArray(valeur)) valeur = valeur.join('\n');
  if (typeof valeur !== 'string' && typeof valeur !== 'number') return [];
  return String(valeur).split(/\r\n?|\n/).map(t => t.trim()).filter(Boolean);
}
/* Adresse du lien « Source » : seulement si elle commence par https:// et qu'elle est bien formée. */
function adresseSource(valeur) {
  const texte = typeof valeur === 'string' ? valeur.trim() : '';
  if (!texte.startsWith('https://') || /\s/.test(texte)) return null;
  try { const u = new URL(texte); return u.protocol === 'https:' && u.hostname ? u.href : null; } catch (err) { return null; }
}

function ouvrirFiche(lieu, depuisListe) {
  const defileListe = depuisListe ? $('corps').scrollTop : 0; // pour retrouver la liste au même endroit
  effacerTrace(); choisir(lieu);
  if (!depuisListe) {
    if (etat.zone) { etat.zone.remove(); etat.zone = null; }
    oublierListe();
  }
  etat.autourActif = false;
  const d = etat.moi ? distance(etat.moi, [lieu.lat, lieu.lon]) : null;
  const corps = ouvrirPanneau(lieu.nom, d != null ? 'À ' + texteDistance(d) + ' de toi, à vol d\'oiseau' : '');
  corps.classList.add('fiche');

  const cat = el('div', 'cat'); const i = el('i'); i.style.background = etat.couleur[lieu.categorie];
  cat.append(i, lieu.categorie); corps.append(cat);

  // Informations pratiques d'abord (adresse, horaires, prix), puis la description. Une rubrique vide n'est pas affichée.
  const dl = el('dl', 'infos');
  [['Adresse', lieu.adresse], ['Horaires', lieu.horaires], ['Prix', lieu.prix]].forEach(([nom, valeur]) => {
    const lignes = lignesChamp(valeur); if (!lignes.length) return;
    const dd = el('dd');
    lignes.forEach(t => dd.append(el('div', '', t)));
    const champ = el('div', 'champ');
    champ.append(el('dt', '', nom), dd); dl.append(champ);
  });
  if (dl.children.length) corps.append(dl);

  const paragraphes = lignesChamp(lieu.description);
  if (paragraphes.length) {
    const desc = el('div', 'desc');
    paragraphes.forEach(t => desc.append(el('p', '', t)));
    corps.append(desc);
  }

  const adresse = adresseSource(lieu.source);
  if (adresse) {
    const a = el('a', 'source', 'Source');
    a.href = adresse; a.target = '_blank'; a.rel = 'noopener noreferrer';
    corps.append(a);
  }

  /* Boutons toujours sous le pouce, même quand le texte est long. */
  const actions = el('div', 'actions');
  if (depuisListe) {
    const r = el('button', 'action clair', 'Retour à la liste');
    r.onclick = () => { autourDeMoi(); $('corps').scrollTop = defileListe; };
    actions.append(r);
  }
  const b = el('button', 'action', 'Itinéraire à pied');
  b.onclick = () => itineraire(lieu, b);
  actions.append(b);
  corps.append(actions);

  const z = carte.getZoom();
  carte.panTo(carte.unproject(carte.project([lieu.lat, lieu.lon], z).add([0, basCarte() / 2 - 30]), z));
}

/* ===== 50-itineraire.js ===== */
/* Itinéraire à pied : tracé, distance et durée restantes, recalcul après écart, repli en ligne droite.
   Les autres fichiers n'appellent que itineraire(lieu, bouton) et effacerTrace(). */
const iti = {
  /* Réglages */
  ARRIVEE: 25, ECART: 40, TROP_LOIN: 30000,                   // mètres
  PAS: 1000, DELAI: 8000,                                     // ms : rythme du suivi, attente maximale du service
  ENTRE_REQUETES: 1200, RECALCUL: 10000, NOUVEL_ESSAI: 30000, // ms entre deux requêtes au service
  /* État */
  jeton: 0,        // change à chaque effacement : ce qui était en attente s'abandonne
  derniere: 0,     // heure de la dernière requête au service (début, puis fin)
  requete: null,   // requête en cours (une seule à la fois)
  minuteur: null,  // suivi de la position, actif seulement pendant un itinéraire
  lieu: null, mode: null, // mode : 'rues', 'droite', 'arrive' ou 'loin'
  route: null, ici: null, metres: 0, secondes: 0, ecarte: false,
  traits: [], fort: null, suite: null, note: null,
};

/* Vrai dès qu'un itinéraire est demandé pour le panneau et jusqu'à son effacement : tracé par les rues, ligne droite,
   arrivée, ou « trop loin » (sans tracé). Sert à 15-panneau.js (hauteur du panneau) et à 10-pastilles.js (filtres). */
function itineraireEnCours() { return !!iti.lieu; }

/* Arrête tout : minuteur, requête en cours, tracé. Appelé aussi par fermerPanneau(), ouvrirFiche() et autourDeMoi(). */
function effacerTrace() {
  iti.jeton++;
  if (iti.minuteur) { clearInterval(iti.minuteur); iti.minuteur = null; }
  if (iti.requete) { iti.requete.abort(); iti.requete = null; }
  iti.lieu = iti.mode = iti.route = null; iti.traits = []; iti.ecarte = false;
  if (etat.trace) { etat.trace.remove(); etat.trace = null; }
}

/* Interroge le service. Rend un tracé prêt à l'emploi, ou null s'il n'y a rien d'utilisable
   (pas de réponse, erreur, réponse illisible, tracé vide, attente trop longue, requête annulée). */
async function itiDemander(depart, arrivee) {
  const arret = new AbortController(); iti.requete = arret;
  const delai = setTimeout(() => arret.abort(), iti.DELAI);
  const c = x => +x.toFixed(6);
  const url = `${SERVICE_ITINERAIRE}${c(depart[1])},${c(depart[0])};${c(arrivee[1])},${c(arrivee[0])}?overview=full&geometries=geojson`;
  iti.derniere = Date.now();
  try {
    const rep = await fetch(url, { signal: arret.signal });
    if (!rep.ok) return null;
    const json = JSON.parse(await rep.text());
    const route = json && json.code === 'Ok' && Array.isArray(json.routes) ? json.routes[0] : null;
    const coords = route && route.geometry && route.geometry.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    if (!coords.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
    if (!Number.isFinite(route.distance) || !Number.isFinite(route.duration) || route.distance < 0 || route.duration < 0) return null;
    const points = coords.map(p => [p[1], p[0]]), cumul = [0];
    for (let i = 1; i < points.length; i++) cumul.push(cumul[i - 1] + distance(points[i - 1], points[i]));
    return { points, cumul, longueur: cumul[cumul.length - 1], metres: route.distance, secondes: route.duration };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(delai); iti.derniere = Date.now();
    if (iti.requete === arret) iti.requete = null;
  }
}

/* Projette une position sur le tracé : écart au tracé et longueur qui reste le long du tracé, en mètres. */
function itiProjeter(route, moi) {
  const ky = 6371000 * Math.PI / 180, kx = ky * Math.cos(moi[0] * Math.PI / 180);
  let ecart = Infinity, reste = 0;
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1], b = route.points[i];
    const ax = (a[1] - moi[1]) * kx, ay = (a[0] - moi[0]) * ky;
    const dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const e = Math.hypot(ax + t * dx, ay + t * dy);
    if (e < ecart) { ecart = e; reste = route.longueur - route.cumul[i - 1] - t * (route.cumul[i] - route.cumul[i - 1]); }
  }
  return { ecart, reste };
}

/* Dessine le tracé (trait plein par les rues, pointillé en ligne droite) et le marqueur d'arrivée. */
function itiDessiner() {
  if (etat.trace) etat.trace.remove();
  const arrivee = [iti.lieu.lat, iti.lieu.lon], rues = iti.mode === 'rues';
  const points = rues ? iti.route.points : [iti.ici, arrivee];
  const style = { className: 'iti-trait', lineCap: 'round', lineJoin: 'round', dashArray: rues ? null : '1 13', interactive: false };
  iti.traits = [
    L.polyline(points, { ...style, color: '#fff', weight: 10, opacity: .9 }),
    L.polyline(points, { ...style, color: '#1D4FBF', weight: 6, opacity: 1 }),
  ];
  const drapeau = L.marker(arrivee, {
    interactive: false, keyboard: false, zIndexOffset: 900,
    icon: L.divIcon({
      className: 'iti-arrivee', iconSize: [34, 44], iconAnchor: [17, 43],
      html: '<svg viewBox="0 0 34 44" width="34" height="44" aria-hidden="true"><path d="M17 42C17 42 31 27 31 16A14 14 0 1 0 3 16C3 27 17 42 17 42Z" fill="#2A2320" stroke="#fff" stroke-width="2.5"/><path d="M12.5 8.5v15M12.5 9l10.5 4-10.5 4z" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    }),
  });
  etat.trace = L.featureGroup([...iti.traits, drapeau]).addTo(carte);
}

/* Contenu du panneau : une ligne distance et durée, une mention si besoin, deux boutons. */
function itiPanneau(lieu, libelleFermer) {
  const corps = ouvrirPanneau('Vers ' + lieu.nom, '');
  const ligne = el('p'); ligne.id = 'trajet';
  iti.fort = el('b'); iti.suite = el('span'); ligne.append(iti.fort, iti.suite);
  iti.note = el('p', 'iti-note');
  const boutons = el('div', 'iti-boutons');
  const fiche = el('button', 'action', 'Voir la fiche'); fiche.onclick = () => ouvrirFiche(lieu);
  const fermer = el('button', 'action clair', libelleFermer); fermer.onclick = fermerPanneau;
  boutons.append(fiche, fermer);
  corps.append(ligne, iti.note, boutons);
}
function itiAfficher() {
  let fort = texteDistance(iti.metres), suite = '', note = '', alerte = false;
  if (iti.mode === 'arrive') fort = 'Tu es arrivé.';
  else if (iti.mode === 'rues') {
    suite = ', environ ' + texteDuree(iti.secondes / 60) + ' à pied';
    if (iti.ecarte) note = 'Tu t\'écartes du tracé : nouveau calcul.';
  } else if (iti.mode === 'droite') {
    suite = ' à vol d\'oiseau, environ ' + texteDuree(iti.secondes / 60);
    note = 'Ligne droite, durée estimée : le service d\'itinéraire ne répond pas.';
    alerte = true;
  } else {
    fort = Math.round(iti.metres / 1000) + ' km'; suite = ' à vol d\'oiseau';
    note = 'Tu es trop loin : l\'itinéraire à pied n\'a de sens que sur place.';
  }
  if (iti.fort.textContent !== fort) iti.fort.textContent = fort;
  if (iti.suite.textContent !== suite) iti.suite.textContent = suite;
  if (iti.note.textContent !== note) iti.note.textContent = note;
  iti.note.classList.toggle('alerte', alerte);
}

/* Suivi, une fois par seconde pendant un itinéraire : reste à parcourir, arrivée, écart, nouvel essai du service. */
function itiSuivre() {
  if (!iti.lieu) return;
  if (!iti.fort.isConnected) { effacerTrace(); return; } // le panneau montre autre chose : on arrête tout
  if (etat.moi) iti.ici = etat.moi.slice();
  const moi = iti.ici, arrivee = [iti.lieu.lat, iti.lieu.lon], direct = distance(moi, arrivee);
  const rues = iti.mode === 'rues';
  const fin = rues ? distance(moi, iti.route.points[iti.route.points.length - 1]) : Infinity;

  if (direct <= iti.ARRIVEE || fin <= iti.ARRIVEE) { // arrivé : au lieu, ou au bout du tracé
    iti.jeton++; iti.mode = 'arrive'; iti.ecarte = false;
    clearInterval(iti.minuteur); iti.minuteur = null;
    if (iti.requete) { iti.requete.abort(); iti.requete = null; }
    itiAfficher(); return;
  }
  let attente;
  if (rues) {
    const p = itiProjeter(iti.route, moi), part = iti.route.longueur > 1 ? p.reste / iti.route.longueur : 0;
    iti.metres = iti.route.metres * part; iti.secondes = iti.route.secondes * part;
    iti.ecarte = p.ecart > Math.max(iti.ECART, etat.precision || 0);
    attente = iti.ecarte ? iti.RECALCUL : Infinity;
  } else {
    iti.metres = direct; iti.secondes = direct / METRES_PAR_MINUTE * 60; iti.ecarte = false;
    iti.traits.forEach(t => t.setLatLngs([moi, arrivee]));
    attente = iti.NOUVEL_ESSAI;
  }
  itiAfficher();
  if (!iti.requete && Date.now() - iti.derniere >= attente) itiRecalculer();
}
async function itiRecalculer() {
  const jeton = iti.jeton, depart = iti.ici.slice();
  const route = await itiDemander(depart, [iti.lieu.lat, iti.lieu.lon]);
  if (jeton !== iti.jeton) return; // effacé ou arrivé entre-temps
  iti.route = route; iti.mode = route ? 'rues' : 'droite';
  itiDessiner(); itiSuivre();
}

async function itineraire(lieu, bouton) {
  effacerTrace();
  const jeton = iti.jeton, libelle = bouton ? bouton.textContent : '';
  const occupe = texte => { if (bouton) { bouton.disabled = !!texte; bouton.textContent = texte || libelle; } };
  if (!etat.moi) {
    occupe('Recherche de ta position…');
    suivrePosition(err => {
      occupe();
      if (jeton !== iti.jeton) return;
      if (etat.moi) itineraire(lieu, bouton);
      else if (err && err.code === 1) message('Position refusée. Autorise la localisation pour ce site dans les réglages du navigateur.');
      else if (err && err.code === 0) message('Ce navigateur ne donne pas la position.');
      else message('Position introuvable pour l\'instant. Réessaie dans un moment.');
    });
    return;
  }
  const depart = etat.moi.slice(), arrivee = [lieu.lat, lieu.lon], direct = distance(depart, arrivee);
  if (direct > iti.TROP_LOIN) { // trop loin : pas de requête, pas de tracé
    iti.lieu = lieu; iti.mode = 'loin'; iti.metres = direct;
    itiPanneau(lieu, 'Fermer'); itiAfficher(); return;
  }
  let route = null;
  if (direct > iti.ARRIVEE) {
    occupe('Calcul de l\'itinéraire…');
    const attendre = iti.ENTRE_REQUETES - (Date.now() - iti.derniere);
    if (attendre > 0) await new Promise(suite => setTimeout(suite, attendre));
    if (jeton === iti.jeton) route = await itiDemander(depart, arrivee);
    occupe();
    if (jeton !== iti.jeton) return; // effacé pendant le calcul
  }
  iti.lieu = lieu; iti.ici = depart; iti.route = route; iti.mode = route ? 'rues' : 'droite';
  itiPanneau(lieu, 'Effacer l\'itinéraire'); itiDessiner();
  iti.minuteur = setInterval(itiSuivre, iti.PAS);
  itiSuivre();
  cadrer(etat.trace.getBounds(), 44); // 44 px de plus en haut : le marqueur d'arrivée se dessine au-dessus du lieu
}

/* ===== 90-demarrage.js ===== */
/* Démarrage : chargement des lieux. Le format de lieux.json est décrit dans FORMAT-LIEUX.md. */

function nombreLieu(v) { // accepte 43.77, "43.77" et "43,77"
  if (typeof v === 'number') return v;
  return typeof v === 'string' && v.trim() ? Number(v.trim().replace(',', '.')) : NaN;
}
function texteLieu(v) {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
}

/* Rend { lieux, ignores } : les lieux remis au propre, et le nombre de lieux mal formés écartés
   (pas de nom, ou coordonnées absentes, non numériques ou impossibles). */
function preparerLieux(liste) {
  const lieux = [], ids = new Set(); let ignores = 0;
  liste.forEach((l, n) => {
    const brut = l && typeof l === 'object' && !Array.isArray(l) ? l : {};
    const nom = texteLieu(brut.nom), lat = nombreLieu(brut.lat), lon = nombreLieu(brut.lon);
    if (!nom || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { ignores++; return; }
    let id = texteLieu(brut.id) || 'lieu-' + (n + 1);
    while (ids.has(id)) id += '-bis'; // un id absent ou en double ne doit pas faire perdre un lieu
    ids.add(id);
    const source = texteLieu(brut.source);
    lieux.push({
      ...brut, id, nom, lat, lon, categorie: texteLieu(brut.categorie) || 'Autre',
      description: texteLieu(brut.description), horaires: texteLieu(brut.horaires), prix: texteLieu(brut.prix), adresse: texteLieu(brut.adresse),
      source: source.startsWith('https://') ? source : '',
    });
  });
  return { lieux, ignores };
}

/* Couleur de la catégorie numéro n : les 8 teintes pleines, puis les mêmes avec un cœur blanc, puis avec un cœur sombre.
   Au-delà de 8, la valeur est un dégradé : elle ne vaut que pour la propriété CSS background. */
function couleurCategorie(n) {
  const teinte = COULEURS[n % COULEURS.length], tour = Math.floor(n / COULEURS.length) % 3;
  return tour === 0 ? teinte : `radial-gradient(circle, ${tour === 1 ? '#fff' : '#2A2320'} 0 30%, ${teinte} 36%)`;
}
/* Les catégories sont triées par ordre alphabétique (sans tenir compte de la casse ni des accents) :
   la couleur d'une catégorie ne dépend pas de l'ordre des lieux dans le fichier. */
function colorerCategories() {
  const cle = c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const categories = [...new Set(etat.lieux.map(l => l.categorie))].sort((a, b) => {
    const x = cle(a), y = cle(b);
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
  Object.keys(etat.couleur).forEach(c => delete etat.couleur[c]);
  categories.forEach((c, n) => (etat.couleur[c] = couleurCategorie(n)));
}

function panneLieux(titre, conseil) {
  let p = $('panne-lieux');
  if (!p) { p = el('div'); p.id = 'panne-lieux'; p.setAttribute('role', 'alert'); document.body.append(p); }
  p.textContent = '';
  const b = el('button', '', 'Réessayer');
  b.onclick = () => { b.disabled = true; b.textContent = 'Chargement…'; chargerLieux(); };
  p.append(el('b', '', titre), el('p', '', conseil), b);
}

async function chargerLieux() {
  let texte;
  const arret = new AbortController(), delai = setTimeout(() => arret.abort(), 12000);
  try {
    const rep = await fetch('lieux.json', { cache: 'no-cache', signal: arret.signal });
    if (!rep.ok) throw new Error('réponse ' + rep.status);
    texte = await rep.text();
  } catch (e) {
    panneLieux('Les lieux ne se sont pas chargés.', 'Vérifie ta connexion, puis réessaie.'); return;
  } finally { clearTimeout(delai); }

  let data = null;
  try { data = JSON.parse(texte); } catch (e) { /* traité juste dessous */ }
  if (!data || !Array.isArray(data.lieux)) {
    panneLieux('Le fichier des lieux est illisible.', 'Il faut corriger lieux.json, puis réessayer.'); return;
  }
  // Fichier de lieux en plusieurs morceaux : lieux.json peut lister d'autres fichiers dans « suite ».
  if (Array.isArray(data.suite) && data.suite.length) {
    try {
      const morceaux = await Promise.all(data.suite.map(async f => {
        const r = await fetch(String(f), { cache: 'no-cache' });
        if (!r.ok) throw new Error(String(f));
        const d = await r.json();
        if (!d || !Array.isArray(d.lieux)) throw new Error(String(f));
        return d.lieux;
      }));
      data.lieux = data.lieux.concat(...morceaux);
    } catch (e) {
      panneLieux('Une partie des lieux ne s\'est pas chargée.', 'Vérifie ta connexion, puis réessaie.'); return;
    }
  }
  const { lieux, ignores } = preparerLieux(data.lieux);
  if (!lieux.length) {
    panneLieux('Le fichier des lieux ne contient aucun lieu utilisable.', 'Il faut corriger lieux.json, puis réessayer.'); return;
  }

  const panne = $('panne-lieux'); if (panne) panne.remove();
  etat.lieux = lieux; colorerCategories();
  if (etat.filtre && !(etat.filtre in etat.couleur)) etat.filtre = null;
  $('essai').style.display = data.essai === true ? 'block' : 'none';
  dessinerFiltres(); dessinerPastilles();
  if (ignores) message(ignores > 1 ? ignores + ' lieux mal formés ont été ignorés.' : '1 lieu mal formé a été ignoré.');
}
chargerLieux();

const caler = () => document.documentElement.style.setProperty('--barre', $('barre').offsetHeight + 'px');
caler(); addEventListener('resize', caler);
suivrePosition();

