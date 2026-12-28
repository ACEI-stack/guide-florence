/* ===== 00-noyau.js ===== */
/* Guide de Florence. Les lieux sont dans lieux.json, rien d'autre à modifier pour mettre la data à jour. */

const CENTRE = [43.7696, 11.2558];
/* Couleurs des pastilles : bordeaux, prune, orange brûlé, encre, sarcelle, vert, magenta, olive.
   Réglées par le calcul (écart CIEDE2000) : au moins 24 entre deux d'entre elles, et entre chacune et les deux bleus
   de l'appli (point de position #2F6FDB, tracé de l'itinéraire #1D4FBF) ; contraste d'au moins 4,5 avec le liseré
   blanc. tests/lot-recette.js refait ce calcul : il échoue si une retouche rapproche deux couleurs.
   Les catégories du guide ont leur couleur par leur nom (écrit sans accent ni majuscule) : une couleur fixe, quelles
   que soient les catégories présentes. Aujourd'hui : Églises bordeaux, Musées prune, Plein air vert, Restaurants
   orange brûlé, Bars sarcelle. Les noms des catégories d'avant (Palais, Monuments, Tours et ponts, Environs) gardent
   leur teinte, pour le jour où elles reviendraient. Deux noms présents ensemble pour une même teinte : le premier
   dans l'ordre alphabétique la garde. Une catégorie d'un autre nom, ou la seconde, prend une teinte restée libre. */
const COULEURS = ['#951B2F', '#55005C', '#C84E00', '#2A2320', '#118283', '#18531E', '#DA0CA7', '#8A741F'];
const COULEUR_DE = { eglises: 0, musees: 1, restaurants: 2, palais: 2, monuments: 3, bars: 4, 'tours et ponts': 4, 'plein air': 5, environs: 6, 'restaurants et bars': 7 };
const SERVICE_ITINERAIRE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';
const METRES_PAR_MINUTE = 75; // marche, pour l'estimation en ligne droite

const $ = id => document.getElementById(id);
const etat = {
  lieux: [], lieuxPrets: false, couleur: {}, filtre: null, rayon: 200, // lieuxPrets : tous les fichiers de lieux ont répondu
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
  const m = $('message');
  m.textContent = texte; m.style.display = 'block';
  /* En haut, sous la barre des filtres, le bandeau et les avis : jamais sur les boutons d'une fiche ni sur la barre du bas. */
  const bas = id => { const r = $(id) ? $(id).getBoundingClientRect() : null; return r && r.height ? r.bottom : 0; };
  m.style.top = Math.round(Math.max(bas('filtres'), bas('essai'), bas('avis')) + 8) + 'px';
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

/* Zone d'avis, placée sous la barre des filtres et le bandeau « lieux d'essai ».
   Elle reçoit l'avis du fond de carte (ci-dessous), les avis de position (20-position.js) et l'avis de lieux manquants. */
const zoneAvis = el('div'); zoneAvis.id = 'avis'; document.body.append(zoneAvis);
function placerAvis() {
  const bas = Math.max($('filtres').getBoundingClientRect().bottom, $('essai').getBoundingClientRect().bottom);
  zoneAvis.style.top = Math.round(bas + 8) + 'px';
}
placerAvis(); addEventListener('resize', placerAvis);
if (window.ResizeObserver) new ResizeObserver(placerAvis).observe($('essai')); // le bandeau apparaît après le chargement des lieux

/* Fond de carte.
   Deux fonds au choix (bouton #fond, plus bas) : « osm », le plan OpenStreetMap complet en images, où tous les noms de
   rues sont écrits, et « net », le fond épuré : les tuiles vectorielles OpenFreeMap (style « liberty »), dessinées par
   MapLibre GL dans la carte Leaflet, sans les icônes de lieux du style et avec des noms de rues grossis.
   Le fond normal est le plan complet : l'appli sert de carte, dans la rue. MapLibre n'est téléchargé que pour le fond épuré.
   Avec le fond épuré, repli silencieux sur le plan OpenStreetMap si WebGL n'est pas disponible, si MapLibre ne se
   charge pas, ou si le style n'est pas téléchargé et accepté 6 secondes après le démarrage. */
const FOND_BIBLIOTHEQUES = { // versions fixées ici : MapLibre GL 5 est la dernière à fournir un script classique
  css: 'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.css',
  scripts: ['https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.js', 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js'],
};
const FOND_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const FOND_MENTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
  + '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> '
  + 'Données <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
const FOND_GROS = 1.4;        // noms de places et de quartiers du fond épuré : taille multipliée, pour les lire en marchant
const FOND_OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const FOND_DELAI = 6000;      // ms laissées au fond vectoriel pour être en place
let fondDeCarte = null;       // la couche en place : L.tileLayer (images) ou L.maplibreGL (épuré). null tant que rien n'est décidé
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

/* Mention du fond de carte : aucun de ses liens ne doit remplacer l'appli. Ils s'ouvrent tous dans un nouvel onglet,
   y compris ceux qu'une bibliothèque ajouterait d'elle-même (réglé au moment de l'appui). */
const LIEN_DEHORS = ' target="_blank" rel="noopener"';
carte.attributionControl.setPosition('bottomleft'); // en bas à gauche : le coin droit est aux boutons ronds (position, fond)
carte.attributionControl.setPrefix('<a href="https://leafletjs.com"' + LIEN_DEHORS + '>Leaflet</a>');
carte.attributionControl.getContainer().addEventListener('click', e => {
  const lien = e.target.closest && e.target.closest('a');
  if (lien) { lien.target = '_blank'; lien.rel = 'noopener'; }
}, true);

/* Fond normal : le plan OpenStreetMap en images. */
function fondOsm() {
  fondDeCarte = L.tileLayer(FOND_OSM, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright"' + LIEN_DEHORS + '>OpenStreetMap</a>' });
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

/* Taille de texte d'un style, multipliée par FOND_GROS. La taille peut être un nombre, une fonction à paliers
   ({ stops }) ou une expression. Une expression selon le zoom (interpolate, step) doit rester en tête : on grossit
   ses valeurs de sortie. Une forme qu'on ne sait pas grossir sans risque est rendue telle quelle. */
function grossirTexte(v) {
  if (v == null) return +(16 * FOND_GROS).toFixed(2); // taille par défaut de MapLibre : 16
  if (typeof v === 'number') return +(v * FOND_GROS).toFixed(2);
  if (Array.isArray(v)) {
    const premiere = v[0] === 'step' ? 2 : /^interpolate/.test(v[0]) ? 4 : 0;
    if (premiere) return v.map((x, i) => (i >= premiere && (i - premiere) % 2 === 0 ? grossirTexte(x) : x));
    return JSON.stringify(v).includes('"zoom"') ? v : ['*', FOND_GROS, v];
  }
  if (typeof v === 'object' && Array.isArray(v.stops)) {
    return { ...v, stops: v.stops.map(palier => (Array.isArray(palier) && typeof palier[1] === 'number' ? [palier[0], grossirTexte(palier[1])] : palier)) };
  }
  return v;
}
/* Le style prêt à dessiner : sans ses couches de lieux (points d'intérêt), qui brouillaient les pastilles, et avec des
   noms plus lisibles. On se fie aux couches de données des tuiles (« poi », « transportation_name », « place »), pas
   aux seuls noms des couches du style. Lève une erreur si ce qu'on a reçu n'est pas un style. */
function styleSansLieux(style) {
  if (!style || typeof style !== 'object' || style.version !== 8 || !Array.isArray(style.layers) || !style.sources || typeof style.sources !== 'object') throw new Error('style illisible');
  const couches = style.layers.filter(c => c && typeof c === 'object' && c['source-layer'] !== 'poi').map(c => {
    if (c.type !== 'symbol') return c;
    if (c['source-layer'] === 'place') { // noms de places et de quartiers : taille multipliée, affichés un cran de zoom plus tôt
      const grossie = { ...c, layout: { ...c.layout, 'text-size': grossirTexte(c.layout && c.layout['text-size']) } };
      if (typeof c.minzoom === 'number') grossie.minzoom = Math.max(0, c.minzoom - 1);
      return grossie;
    }
    // Noms de rues : plus gros, plus tôt, plus souvent répétés. La carte se lit en marchant.
    // Le zoom de MapLibre vaut celui de Leaflet moins un : sans cela les petites rues n'ont leur nom qu'au zoom 16 de l'appli.
    if (c['source-layer'] !== 'transportation_name' || !/name/.test(String(c.id))) return c;
    return { ...c, minzoom: Math.max(13, (Number(c.minzoom) || 0) - 1.5),
      layout: { ...c.layout, 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11, 15, 14, 18, 18], 'symbol-spacing': 200 },
      paint: { ...c.paint, 'text-color': '#2A2320', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 } };
  });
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

/* Télécharge MapLibre et son greffon Leaflet, l'un après l'autre (le greffon a besoin de MapLibre). */
function chargerBibliothequesFond() {
  const feuille = document.createElement('link'); feuille.rel = 'stylesheet'; feuille.href = FOND_BIBLIOTHEQUES.css; document.head.append(feuille);
  return FOND_BIBLIOTHEQUES.scripts.reduce((avant, adresse) => avant.then(() => new Promise((suite, echec) => {
    const s = document.createElement('script'); s.src = adresse;
    s.onload = suite; s.onerror = () => echec(new Error('script injoignable'));
    document.head.append(s);
  })), Promise.resolve());
}

/* Deux fonds au choix : « osm », le plan OpenStreetMap complet (noms de rues, numéros, mais aussi les icônes des commerces),
   et « net », le fond épuré sans icônes. Le choix vient de l'adresse (?fond=net ou ?fond=osm), sinon du dernier choix
   fait avec le bouton, sinon c'est le plan complet. */
const CLE_FOND = 'guide-florence-fond';
function fondVoulu() {
  const adresse = new URLSearchParams(location.search).get('fond');
  if (adresse === 'net' || adresse === 'osm') return adresse;
  try { const garde = localStorage.getItem(CLE_FOND); if (garde === 'net' || garde === 'osm') return garde; } catch (e) { /* stockage indisponible */ }
  return 'osm';
}
const boutonFond = el('button'); boutonFond.id = 'fond';
boutonFond.setAttribute('aria-label', fondVoulu() === 'net' ? 'Afficher le plan complet, avec les commerces' : 'Afficher le fond épuré, sans icônes');
boutonFond.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/></svg>';
boutonFond.onclick = () => {
  const suivant = fondVoulu() === 'net' ? 'osm' : 'net';
  try { localStorage.setItem(CLE_FOND, suivant); } catch (e) { /* le choix passera par l'adresse seule */ }
  location.assign(location.pathname + '?fond=' + suivant);
};
document.body.append(boutonFond);

function choisirFond() {
  // Fond par défaut : le plan OpenStreetMap, où tous les noms de rues sont lisibles. Le fond vectoriel épuré reste accessible par ?fond=net.
  if (fondVoulu() !== 'net' || !webglDisponible()) { fondOsm(); return; }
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
  Promise.all([style, chargerBibliothequesFond()]).then(([sansLieux]) => {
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
   Pas de regroupement : chaque lieu garde sa pastille de couleur, plus petite quand on dézoome (une variable CSS changée
   en fin de zoom, aucun marqueur reconstruit), et le toucher est résolu par la distance au doigt. Un seul lieu sous le
   doigt : sa fiche s'ouvre. Plusieurs : un zoom s'il les sépare vraiment d'un seul geste, sinon une courte liste
   « Plusieurs lieux ici ». On ne peut donc pas ouvrir la mauvaise fiche dans une grappe, et choisir() continue de
   faire setIcon(icone()) sur chaque marqueur. */
const ZONE_PASTILLE = 44; // côté de la zone tactile, en px. À zoom 19, deux lieux distants de 10 m sont à 46 px.
const SEPARES = 32;       // px entre deux pastilles pour les toucher une par une sans hésiter (deux fois leur diamètre)
const LISTE_COURTE = 8;   // au-delà, la liste « Plusieurs lieux ici » ne serait plus courte : on zoome
const ZOOM_NOMS = 18;     // à partir de ce zoom, le nom de chaque lieu s'écrit sous sa pastille

/* Diamètre du rond dessiné. Il reste petit (16 px au plus, 22 px pour la pastille choisie) pour ne pas écraser le fond
   de carte : c'est la zone tactile transparente autour, toujours de 44 px, qui rend la pastille facile à toucher. */
function taillePastille(zoom) { return zoom >= 16 ? 16 : zoom >= 15 ? 14 : 10; }
function calerPastilles() {
  const t = taillePastille(carte.getZoom()), s = carte.getContainer().style;
  s.setProperty('--pastille', t + 'px'); s.setProperty('--lisere', (t >= 14 ? 2 : 1) + 'px');
}
const etatPastilles = { debutZoom: 0, sansNom: new Set() }; // sansNom : id des lieux trop serrés pour qu'on écrive leur nom
carte.on('zoomstart', () => (etatPastilles.debutZoom = Date.now()));
carte.on('zoomend', () => { calerPastilles(); calerNoms(); });
calerPastilles();

/* Noms des lieux sur la carte, à fort zoom : en petit sous chaque pastille, avec un liseré clair. Le nom est dans
   l'icône depuis le début, caché par le CSS : l'afficher revient à poser une classe sur la carte en fin de zoom.
   Rien n'est calculé ni touché pendant qu'on déplace la carte.
   Pas de nom quand les pastilles sont trop serrées pour que ce soit lisible : deux pastilles qui se touchent, un nom
   qui passerait sur la pastille voisine ou sur un nom déjà écrit. Calculé une fois par zoom, sur des boîtes estimées
   (largeur d'après le nombre de lettres, deux lignes au plus). */
function calerNoms() {
  const z = carte.getZoom(), montre = z >= ZOOM_NOMS;
  carte.getContainer().classList.toggle('noms', montre);
  if (!montre) return;
  const lieux = visibles().map(l => {
    const p = carte.project([l.lat, l.lon], z), large = Math.min(104, l.nom.length * 6.2 + 8), haut = l.nom.length * 6.2 + 8 > 104 ? 28 : 15;
    return { l, x: p.x, y: p.y, nom: [p.x - large / 2, p.y + 9, p.x + large / 2, p.y + 9 + haut] };
  });
  const croise = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3], ecrits = [];
  etatPastilles.sansNom.clear();
  lieux.forEach(a => {
    const serre = lieux.some(b => b !== a && (Math.hypot(a.x - b.x, a.y - b.y) < 18 || croise(a.nom, [b.x - 10, b.y - 10, b.x + 10, b.y + 10]))) || ecrits.some(n => croise(a.nom, n));
    if (serre) etatPastilles.sansNom.add(a.l.id); else ecrits.push(a.nom);
    const m = marqueurs.get(a.l.id); if (m && m._icon) m._icon.classList.toggle('sans-nom', serre);
  });
}

/* L'icône d'un lieu : la pastille, et son nom (affiché seulement à fort zoom). Le nom vient des données : il est posé
   en texte, jamais lu comme du HTML. */
function icone(lieu, choisie) {
  const jeton = el('div', 'jeton'), pastille = el('div', 'pastille' + (choisie ? ' choisie' : ''));
  pastille.style.background = etat.couleur[lieu.categorie] || COULEURS[3];
  jeton.append(pastille, el('span', 'nom', lieu.nom));
  return L.divIcon({
    className: 'zone-pastille' + (etatPastilles.sansNom.has(lieu.id) ? ' sans-nom' : ''), iconSize: [ZONE_PASTILLE, ZONE_PASTILLE], iconAnchor: [ZONE_PASTILLE / 2, ZONE_PASTILLE / 2],
    html: jeton,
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

  /* Plusieurs lieux sous le doigt. Un zoom de deux crans les sépare-t-il tous ? Alors on zoome sur eux, au milieu de
     la partie visible de la carte : l'appui suivant tombera sur un seul lieu. Sinon (même point ou presque, ou zoom
     déjà au maximum), on ne fait pas sauter la carte : une courte liste, où un appui ouvre la fiche. Seule exception,
     une grappe trop nombreuse pour une liste courte : le zoom la dégrossit. */
  const z = carte.getZoom(), zc = Math.min(carte.getMaxZoom(), z + 2);
  const points = proches.map(x => carte.project([x.lieu.lat, x.lieu.lon], zc));
  let ecart = Infinity;
  points.forEach((a, i) => points.forEach((b, j) => { if (j > i) ecart = Math.min(ecart, a.distanceTo(b)); }));
  if (zc > z && (ecart >= SEPARES || proches.length > LISTE_COURTE)) {
    const milieu = L.latLngBounds(proches.map(x => [x.lieu.lat, x.lieu.lon])).getCenter();
    carte.setView(carte.unproject(carte.project(milieu, zc).add([0, (basOccupe() - 80) / 2]), zc), zc);
    return;
  }
  plusieursLieux(proches.map(x => x.lieu));
}

/* Liste « Plusieurs lieux ici » : les lieux qu'on ne peut pas départager au doigt, du plus proche du doigt au plus
   loin, présentés comme la liste « Autour de moi ». Un appui ouvre la fiche, qui sait revenir à cette liste. */
function plusieursLieux(lieux) {
  itiLacher(); choisir(null);
  if (etat.zone) { etat.zone.remove(); etat.zone = null; }
  etat.autourActif = false; oublierListe();
  const corps = ouvrirPanneau('Plusieurs lieux ici', lieux.length + ' lieux au même endroit. Touche un nom pour ouvrir sa fiche.');
  corps.classList.add('plusieurs');
  lieux.forEach(lieu => {
    const ligne = ligneLieu(lieu, () => ouvrirFiche(lieu, () => plusieursLieux(lieux)));
    if (etat.moi) ligne.lastChild.textContent = texteDistance(distance(etat.moi, [lieu.lat, lieu.lon]));
    corps.append(ligne);
  });
  const z = carte.getZoom(), milieu = L.latLngBounds(lieux.map(l => [l.lat, l.lon])).getCenter();
  carte.panTo(carte.unproject(carte.project(milieu, z).add([0, basCarte() / 2 - 30]), z));
}

function dessinerPastilles() {
  marqueurs.forEach(m => m.remove()); marqueurs.clear();
  visibles().forEach(lieu => {
    const choisie = lieu === etat.choisi;
    const m = L.marker([lieu.lat, lieu.lon], { icon: icone(lieu, choisie), title: lieu.nom, keyboard: false, zIndexOffset: choisie ? 500 : 0 })
      .addTo(carte).on('click', e => toucherPastille(e, lieu));
    marqueurs.set(lieu.id, m);
  });
  calerNoms();
}

/* Filtres : « Tout », figée à gauche et toujours visible, puis une puce par catégorie sur une ligne qui défile.
   Toucher une puce filtre sa catégorie. Retoucher la puce active enlève le filtre, comme « Tout ». */
function marquerFiltre() {
  const liste = $('filtres').querySelector('.defile');
  $('filtres').querySelectorAll('.puce').forEach(b => {
    const active = b.categorie === etat.filtre;
    b.setAttribute('aria-pressed', String(active));
    // La puce active est ramenée au milieu de la ligne qui défile : elle reste visible même en bout de liste.
    if (active && liste && b.parentNode === liste) liste.scrollLeft = b.offsetLeft - (liste.clientWidth - b.offsetWidth) / 2;
  });
}
function dessinerFiltres() {
  const nav = $('filtres'), liste = el('div', 'defile'); nav.textContent = '';
  const ajouter = (nom, couleur) => {
    const b = el('button', nom ? 'puce' : 'puce tout'); b.categorie = nom;
    if (couleur) { const i = el('i'); i.style.background = couleur; b.append(i); }
    b.append(el('span', '', nom || 'Tout'));
    b.onclick = () => {
      etat.filtre = nom === etat.filtre ? null : nom; marquerFiltre();
      /* Le filtre masque le lieu dont la fiche est ouverte : la fiche se ferme (pas celle du logement, qui est hors
         filtres). Pareil pour la liste « Plusieurs lieux ici », dont des lieux peuvent être masqués. Un itinéraire en
         cours, lui, continue. */
      if (!itineraireEnCours() && ((etat.choisi && etat.choisi.id !== 'logement' && !visibles().includes(etat.choisi)) || $('corps').classList.contains('plusieurs'))) fermerPanneau();
      dessinerPastilles(); if (etat.autourActif) autourDeMoi(); else if (listeAffichee()) voirListe(); // la liste ouverte suit le filtre
    };
    (nom ? liste : nav).append(b);
  };
  ajouter(null);
  Object.keys(etat.couleur).forEach(c => ajouter(c, etat.couleur[c]));
  nav.append(liste);
  marquerFiltre();
}

/* ===== 15-panneau.js ===== */
/* Panneau du bas : deux hauteurs (moyenne et grande), geste de tirer, fermeture, cadrage de la carte au-dessus du panneau.
   On tire la poignée ou l'en-tête. Le contenu (#corps) défile tout seul : aucun geste de tirer n'y est branché,
   donc faire défiler un texte long ne déplace jamais le panneau.
   Pendant un itinéraire, il existe une troisième hauteur, réduite (l'en-tête seul) : tirer le panneau vers le bas le
   réduit au lieu de le fermer, pour dégager la carte sans rien effacer. */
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
  const grand = volet.classList.contains('grand'), reduit = volet.classList.contains('reduit'), libre = volet.classList.contains('libre'), forcee = volet.style.height;
  volet.classList.remove('libre', 'reduit'); volet.style.height = '';
  volet.classList.remove('grand'); const moyenne = volet.offsetHeight;
  volet.classList.add('grand'); const grande = volet.offsetHeight;
  volet.classList.toggle('grand', grand); volet.classList.toggle('reduit', reduit); volet.classList.toggle('libre', libre); volet.style.height = forcee;
  return [moyenne, Math.max(moyenne, grande)];
}

/* Donne au CSS la hauteur du panneau (--volet) : les boutons ronds (position, fond de carte) se tiennent juste
   au-dessus de lui, et montent avec lui. Quand il ne reste pas la place de les empiler sous les filtres (panneau en
   grande hauteur), ils se mettent côte à côte. */
function calerVolet() {
  const racine = document.documentElement, h = voletOuvert() ? volet.offsetHeight : 0;
  racine.style.setProperty('--volet', h + 'px');
  const libre = racine.clientHeight - $('barre').offsetHeight - h - $('filtres').getBoundingClientRect().bottom;
  racine.classList.toggle('boutons-en-ligne', libre < 2 * 46 + 10 + 12 + 8);
}
if (window.ResizeObserver) new ResizeObserver(calerVolet).observe(volet); // suit aussi le panneau pendant qu'on le tire

/* nom : 'moyenne', 'grande' ou 'reduite' (l'en-tête seul, pendant un itinéraire). depuis : hauteur de départ en
   pixels, si on veut une animation. */
function reglerHauteur(nom, depuis) {
  voletNet();
  volet.classList.toggle('grand', nom === 'grande');
  volet.classList.toggle('reduit', nom === 'reduite');
  poignee.setAttribute('aria-label', nom === 'grande' ? 'Réduire le panneau' : 'Agrandir le panneau');
  if (itineraireAffiche()) itiAfficher(); // réduit, l'en-tête porte la distance qui reste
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
  corps.textContent = ''; corps.scrollTop = 0; corps.className = '';
  volet.style.removeProperty('--infos'); // hauteur demandée par une fiche pour ses informations pratiques (40-fiche.js)
  /* La hauteur choisie est gardée tant que le panneau reste ouvert (liste, fiche, retour à la liste). Un panneau
     réduit reprend la hauteur moyenne : on vient de lui demander de montrer quelque chose.
     Quand c'est un itinéraire qui prend le panneau, c'est lui qui revient à la hauteur moyenne (itiPanneau). */
  if (!dejaOuvert || volet.classList.contains('reduit')) reglerHauteur('moyenne');
  volet.classList.add('ouvert'); calerVolet();
  return corps;
}

/* Ferme ce que le panneau montre. Pendant un itinéraire, fermer une fiche ou une liste ramène au panneau de
   l'itinéraire : le tracé ne s'efface que par « Effacer l'itinéraire », par la croix de son propre panneau, ou par
   le lancement d'un autre itinéraire. */
function fermerPanneau() {
  if (itineraireTrace() && !itineraireAffiche()) {
    if (etat.zone) { etat.zone.remove(); etat.zone = null; }
    etat.autourActif = false; arreterVeilleListe(); oublierListe();
    itiRevenir(); return;
  }
  const etaitOuvert = voletOuvert();
  if (voletPrise) voletPrise.annule = true;
  clearTimeout(voletFin); voletFin = null;
  volet.classList.remove('ouvert', 'anime');
  if (etaitOuvert) { volet.classList.add('sortie'); voletFin = setTimeout(voletNet, 240); } // glisse sous la barre, puis disparaît
  calerVolet();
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
    id: e.pointerId, y0: e.clientY, h0: volet.offsetHeight, moyenne, grande, reduit: volet.classList.contains('reduit'),
    mini: poignee.offsetHeight + $('entete').offsetHeight, bouge: false, y: e.clientY, t: e.timeStamp, v: 0,
  };
  try { volet.setPointerCapture(e.pointerId); } catch (err) { /* sans capture, le geste marche quand même au doigt */ }
});
volet.addEventListener('pointermove', e => {
  const g = voletPrise; if (!g || g.annule || e.pointerId !== g.id) return;
  const dy = e.clientY - g.y0;
  if (!g.bouge) {
    if (Math.abs(dy) < 10) return;
    g.bouge = true; voletNet(); volet.classList.remove('reduit'); volet.classList.add('libre'); // tiré depuis la hauteur réduite : le contenu revient sous le doigt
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
  if (e.type === 'pointercancel') { reglerHauteur(g.reduit ? 'reduite' : g.h0 > milieu ? 'grande' : 'moyenne', h); return; }
  const v = e.timeStamp - g.t > 120 ? 0 : g.v; // doigt arrêté avant de lâcher : pas d'élan
  if (v < -.5) { reglerHauteur(g.reduit ? 'moyenne' : 'grande', h); return; } // geste vif vers le haut : un cran de plus
  if (h < g.moyenne - Math.min(90, g.moyenne * .3) || (v > .5 && h < g.moyenne - 10)) {
    /* Tiré vers le bas. Pendant un itinéraire le panneau se réduit, sans rien effacer. Sinon il se ferme. */
    if (itineraireTrace()) reglerHauteur('reduite', h); else fermerPanneau();
    return;
  }
  reglerHauteur(v > .5 ? 'moyenne' : h > milieu ? 'grande' : 'moyenne', h);
}
volet.addEventListener('pointerup', voletLache);
volet.addEventListener('pointercancel', voletLache);
/* Toucher la poignée ou l'en-tête sans tirer : passe d'une hauteur à l'autre. */
volet.addEventListener('click', e => {
  if (!voletOuvert() || !voletPoigne(e) || e.timeStamp - voletLacheA < 400) return;
  reglerHauteur(volet.classList.contains('grand') || volet.classList.contains('reduit') ? 'moyenne' : 'grande', volet.offsetHeight);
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
/* Haut de l'écran pris par ce qui est réellement affiché, en pixels : filtres, bandeau « lieux d'essai », et les
   avis (fond de carte, position) si avecAvis. Un élément masqué ne compte pas. */
function hautCarte(avecAvis) {
  const bas = e => { const r = e.getBoundingClientRect(); return r.height ? r.bottom : 0; };
  return Math.max(bas($('filtres')), bas($('essai')), avecAvis ? bas(zoneAvis) : 0);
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
/* À droite, 70 px de marge : les boutons ronds (position, fond) tiennent le coin en bas à droite de la carte visible. */
function cadrer(limites, dessus) {
  const m = margesCarte(dessus);
  carte.fitBounds(limites, { paddingTopLeft: [24, m.haut], paddingBottomRight: [70, m.bas], maxZoom: 18 });
}

/* ===== 20-position.js ===== */
/* Position GPS : point bleu, bouton « me situer » (position inconnue, recherche en cours, connue, suivi actif), avis en clair. */
const LOIN_DE_FLORENCE = 5000; // mètres depuis CENTRE : au-delà, on le dit
const PEU_PRECIS = 100;        // mètres : au-delà, la position est annoncée comme peu précise
const RECHERCHE = 'Recherche de ta position…';
let pointMoi, cercleMoi;
let veilleGps = null, veilleEnErreur = false, gardeGps = null;
let suiviActif = false, recentrageVoulu = false, demandeEnCours = false, carteEnZoom = false;

/* Bouton : trois états visibles, plus une marque quand la localisation est refusée, et un anneau qui tourne tant
   qu'une recherche de position est attendue (bouton lui-même, « Autour de moi » ou un itinéraire) : jusqu'à la
   réponse du téléphone ou l'échec. */
function majBoutonMoi() {
  const b = $('moi'), e = suiviActif ? 'suivi' : etat.moi ? 'connue' : 'inconnue', cherche = !etat.moi && attente.length > 0;
  b.dataset.etat = e;
  b.classList.toggle('ok', !!etat.moi);
  b.classList.toggle('cherche', cherche);
  b.classList.toggle('refus', !etat.moi && etat.geoRefusee && !cherche);
  b.setAttribute('aria-pressed', String(suiviActif));
  b.setAttribute('aria-busy', String(cherche));
  b.setAttribute('aria-label', e === 'suivi' ? 'La carte suit ma position' : e === 'connue' ? 'Recentrer la carte sur ma position'
    : cherche ? 'Recherche de ta position en cours'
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
function prevenir(err) { clearTimeout(gardeGps); gardeGps = null; const a = attente; attente = []; majBoutonMoi(); a.forEach(f => f(err)); }
function arreterVeille() { if (veilleGps !== null) navigator.geolocation.clearWatch(veilleGps); veilleGps = null; veilleEnErreur = false; }
function suivrePosition(apres) {
  if (!navigator.geolocation) { message('Ce navigateur ne donne pas la position.'); if (apres) apres({ code: 0 }); return; }
  if (etat.moi) { if (apres) apres(); return; }
  if (apres) { attente.push(apres); majBoutonMoi(); } // quelqu'un attend la position : le bouton le montre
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
    sous: (surMoi ? '' : (loin ? 'Tu es à ' + loin + ' de Florence' : etat.geoRefusee ? 'Localisation refusée' : 'Position indisponible') + ' : recherche autour du centre de la carte. ') +
      (surMoi && etat.precision > etat.rayon ? 'Position peu précise, à ' + texteDistance(etat.precision) + ' près. ' : '') + // le cercle bleu dépasse le rayon cherché : la liste le dit aussi
      (nombre ? nombre + (nombre > 1 ? ' lieux' : ' lieu') + ', du plus proche au plus loin.' : ''),
  };
}
function ecrire(element, texte) { if (element.textContent !== texte) element.textContent = texte; }

/* Une ligne de liste : pastille de couleur, nom, catégorie, et la distance à droite (écrite par l'appelant). */
function ligneLieu(lieu, ouvrir) {
  const b = el('button', 'ligne'); b.lieu = lieu;
  const i = el('i'); i.style.background = etat.couleur[lieu.categorie];
  const t = el('div'); t.append(el('b', '', lieu.nom), el('span', '', lieu.categorie));
  b.append(i, t, el('em'));
  b.onclick = ouvrir;
  return b;
}

/* Met les lignes de la liste à jour sur place : une ligne déjà affichée est gardée, seuls sa distance et son rang changent. */
function remplirListe(corps, trouves) {
  const gardees = new Map();
  [...corps.children].forEach(e => { if (e.lieu) gardees.set(e.lieu, e); else e.remove(); });
  trouves.forEach(({ lieu, d }, n) => {
    let b = gardees.get(lieu);
    if (b) gardees.delete(lieu);
    else b = ligneLieu(lieu, () => ouvrirFiche(lieu, true));
    ecrire(b.lastChild, texteDistance(d));
    if (corps.children[n] !== b) corps.insertBefore(b, corps.children[n] || null);
  });
  gardees.forEach(b => b.remove());
  if (!trouves.length) {
    /* Tant que tous les lieux ne sont pas là, la liste ne dit pas « Aucun lieu » : elle attend, et se remplit à leur arrivée (rafraichirListe). */
    const rayons = [...document.querySelectorAll('#rayons button')].map(b => Number(b.dataset.r));
    corps.append(el('p', 'vide', !etat.lieuxPrets ? ($('panne-lieux') ? 'Les lieux ne se sont pas chargés.' : 'Chargement des lieux…')
      : 'Aucun lieu' + (etat.filtre ? ' de la catégorie « ' + etat.filtre + ' »' : '') + ' dans un rayon de ' + texteRayon() + '.' +
        (etat.rayon < Math.max(...rayons) ? ' Essaie un rayon plus large avec les boutons du bas.' : '')));
  }
}
/* Les lieux viennent d'arriver, ou de changer : la liste ouverte se remet à jour sur place, sans toucher à la carte. */
function rafraichirListe() {
  if (!etat.autourActif || !listeCentre || !$('panneau').classList.contains('ouvert')) return;
  const corps = $('corps'), defile = corps.scrollTop, trouves = lieuxAutour(listeCentre), t = textesListe(listeSurMoi, trouves.length);
  ecrire($('titre'), t.titre); ecrire($('sous'), t.sous);
  remplirListe(corps, trouves);
  corps.scrollTop = defile;
}

function autourDeMoi() {
  /* Sans GPS, ou loin de Florence, le centre est gardé tant que la liste reste en cours : changer de rayon ou de
     catégorie, ou revenir d'une fiche, ne déplace pas la recherche. Il est repris sur la carte quand on touche « Autour de moi ». */
  const surMoi = moiAFlorence();
  const centre = surMoi ? etat.moi.slice() : listeCentre || centreVisible();
  const trouves = lieuxAutour(centre);

  itiLacher(); choisir(null); etat.autourActif = true; // un itinéraire en cours reste tracé : la croix de la liste y ramène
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
  message(RECHERCHE);
  suivrePosition(() => {
    if ($('message').textContent === RECHERCHE) $('message').style.display = 'none'; // la réponse est là : l'annonce ne reste pas posée sur la liste
    autourDeMoi();
  });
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

