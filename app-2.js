/* ===== 40-fiche.js ===== */
/* Fiche d'un lieu : d'abord les informations pratiques (adresse, horaires, prix), lisibles sans faire défiler, puis la
   description en paragraphes et le lien vers la source.
   Une rubrique vide n'est pas affichée : ni son nom, ni mention à sa place. */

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

/* depuisListe : true si la fiche est ouverte depuis la liste « Autour de moi », ou une fonction qui rouvre la liste
   d'où l'on vient (« Plusieurs lieux ici »). La fiche a alors un bouton « Retour à la liste ».
   Un itinéraire en cours n'est pas effacé : la fiche offre « Retour à l'itinéraire ». */
function ouvrirFiche(lieu, depuisListe) {
  const defileListe = depuisListe ? $('corps').scrollTop : 0; // pour retrouver la liste au même endroit
  itiLacher(); choisir(lieu);
  if (depuisListe !== true) {
    if (etat.zone) { etat.zone.remove(); etat.zone = null; }
    oublierListe();
  }
  etat.autourActif = false;
  const d = etat.moi ? distance(etat.moi, [lieu.lat, lieu.lon]) : null;
  /* Au-delà de 10 km, des kilomètres ronds : le même chiffre que l'avis « Tu es à 886 km de Florence ». */
  const corps = ouvrirPanneau(lieu.nom, d != null ? 'À ' + (d > 10000 ? Math.round(d / 1000) + ' km' : texteDistance(d)) + ' de toi, à vol d\'oiseau' : '');
  corps.classList.add('fiche');

  const cat = el('div', 'cat'); const i = el('i'); i.style.background = etat.couleur[lieu.categorie] || '#2A2320'; // hors catégories (logement) : teinte sombre
  cat.append(i, lieu.categorie); corps.append(cat);

  const dl = el('dl', 'infos');
  [['Adresse', lieu.adresse], ['Horaires', lieu.horaires], ['Prix', lieu.prix]].forEach(([nom, valeur]) => {
    const lignes = lignesChamp(valeur);
    if (!lignes.length) return; // rubrique vide : pas affichée
    const dd = el('dd'), champ = el('div', 'champ');
    lignes.forEach(t => dd.append(el('div', '', t)));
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
    const a = el('a', 'source', /^(restaurants?|bars?|restaurants et bars)$/i.test(lieu.categorie) ? 'Site' : 'Source'); // un restaurant ou un bar : le lien mène au site de la maison
    a.href = adresse; a.target = '_blank'; a.rel = 'noopener noreferrer';
    corps.append(a);
  }

  /* Boutons toujours sous le pouce, même quand le texte est long. */
  const actions = el('div', 'actions'), arrivee = itineraireArrivee() === lieu;
  if (depuisListe) {
    const r = el('button', 'action clair', 'Retour à la liste');
    r.onclick = typeof depuisListe === 'function' ? depuisListe : () => { autourDeMoi(); $('corps').scrollTop = defileListe; };
    actions.append(r);
  }
  if (itineraireTrace()) { // itinéraire en cours : on y revient d'un geste, le tracé n'a pas bougé
    const r = el('button', arrivee ? 'action' : 'action clair', 'Retour à l\'itinéraire');
    r.onclick = itiRevenir;
    actions.append(r);
  }
  if (!arrivee) { // vers un autre lieu : un nouvel itinéraire remplace celui en cours
    const b = el('button', 'action', 'Itinéraire à pied');
    b.onclick = () => itineraire(lieu, b);
    actions.append(b);
  }
  corps.append(actions);

  /* Les informations pratiques se lisent sans faire défiler : si la hauteur moyenne (la moitié de l'écran) ne suffit
     pas, parce que le titre est long ou les horaires nombreux, elle monte juste assez, jusqu'aux deux tiers de l'écran
     (voir --infos dans 30-panneau-fiche.css). dl.offsetTop se mesure depuis le haut du panneau. */
  if (dl.isConnected) $('panneau').style.setProperty('--infos', Math.ceil(dl.offsetTop + dl.offsetHeight + 10 + actions.offsetHeight) + 'px');

  const z = carte.getZoom();
  carte.panTo(carte.unproject(carte.project([lieu.lat, lieu.lon], z).add([0, basCarte() / 2 - 30]), z));
}

/* ===== 50-itineraire.js ===== */
/* Itinéraire à pied : tracé, distance et durée restantes, recalcul après écart, repli en ligne droite.
   L'itinéraire ne s'efface que par « Effacer l'itinéraire », par la croix de son propre panneau, ou par le lancement
   d'un autre itinéraire. Une fiche ou une liste ouverte entre-temps prend le panneau sans toucher au tracé : le suivi
   continue, et on revient au panneau de l'itinéraire par itiRevenir() (bouton de la fiche, croix).
   Ce qui n'a pas de tracé n'est pas gardé : un calcul pas encore abouti, ou le panneau « trop loin ». Ouvrir une
   fiche ou une liste l'abandonne, comme avant (itiLacher).
   Les autres fichiers appellent itineraire(lieu, bouton), effacerTrace(), itineraireEnCours(), itineraireTrace(),
   itineraireAffiche(), itineraireArrivee(), itiLacher() et itiRevenir(). */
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
  traits: [], fort: null, suite: null, note: null, fermer: '',
};

/* Vrai dès qu'un itinéraire est demandé pour le panneau et jusqu'à son effacement : tracé par les rues, ligne droite,
   arrivée, ou « trop loin » (sans tracé). Sert à 15-panneau.js (fermeture du panneau) et à 10-pastilles.js (filtres). */
function itineraireEnCours() { return !!iti.lieu; }
/* Vrai quand il y a un tracé à garder : par les rues, en ligne droite, ou arrivé. Pas « trop loin », qui n'en a pas. */
function itineraireTrace() { return !!iti.lieu && iti.mode !== 'loin'; }
/* Le lieu d'arrivée du tracé à garder, ou null. */
function itineraireArrivee() { return itineraireTrace() ? iti.lieu : null; }
/* Une fiche ou une liste prend le panneau : un calcul en attente ou un « trop loin » est abandonné, un tracé reste. */
function itiLacher() { if (!itineraireTrace()) effacerTrace(); }
/* Vrai quand c'est l'itinéraire que le panneau montre, et pas une fiche ou une liste ouverte pendant l'itinéraire. */
function itineraireAffiche() { return !!iti.lieu && !!iti.fort && iti.fort.isConnected && voletOuvert(); }

/* Arrête tout : minuteur, requête en cours, tracé. Appelé par « Effacer l'itinéraire », par fermerPanneau() quand le
   panneau montre l'itinéraire, et au lancement d'un autre itinéraire. */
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
  iti.fermer = libelleFermer;
  const corps = ouvrirPanneau('Vers ' + lieu.nom, '');
  reglerHauteur('moyenne'); // hauteur moyenne, pour laisser voir la carte et le tracé
  const ligne = el('p'); ligne.id = 'trajet';
  iti.fort = el('b'); iti.suite = el('span'); ligne.append(iti.fort, iti.suite);
  iti.note = el('p', 'iti-note');
  const boutons = el('div', 'iti-boutons');
  const fiche = el('button', 'action', 'Voir la fiche'); fiche.onclick = () => ouvrirFiche(lieu);
  const fermer = el('button', 'action clair', libelleFermer); fermer.onclick = () => { effacerTrace(); fermerPanneau(); };
  boutons.append(fiche, fermer);
  corps.append(ligne, iti.note, boutons);
}
/* Remet l'itinéraire en cours dans le panneau, après une fiche ou une liste. Le tracé n'a pas bougé. */
function itiRevenir() {
  if (!iti.lieu) return;
  choisir(iti.lieu);
  itiPanneau(iti.lieu, iti.fermer); itiAfficher();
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
  /* Panneau réduit : la ligne du trajet est cachée, l'en-tête la reprend sous le titre. */
  if (itineraireAffiche()) { const sous = $('panneau').classList.contains('reduit') ? fort + suite : ''; if ($('sous').textContent !== sous) $('sous').textContent = sous; }
}

/* Suivi, une fois par seconde pendant un itinéraire : reste à parcourir, arrivée, écart, nouvel essai du service. */
function itiSuivre() {
  if (!iti.lieu) return; // le suivi continue quand le panneau montre une fiche ou une liste : le tracé reste à jour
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
      else if (err && err.code === 1) message('Localisation refusée. Autorise-la pour ce site dans les réglages du navigateur.');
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

/* ===== 60-recherche.js ===== */
/* Recherche d'un lieu avec suggestions, et vue en liste de tous les lieux.
   Une barre fixe en haut de l'écran : le champ « Chercher un lieu » et le bouton « Liste ». Tout ce qui est calé sur
   --haut (filtres, bandeau, avis, message) est placé sous elle (60-recherche.css). */
const sansAccent = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const barreRecherche = el('div'); barreRecherche.id = 'recherche';
const champRecherche = el('input'); champRecherche.id = 'champ-recherche'; champRecherche.type = 'search';
champRecherche.placeholder = 'Chercher un lieu'; champRecherche.setAttribute('aria-label', 'Chercher un lieu');
champRecherche.autocomplete = 'off'; champRecherche.spellcheck = false;
champRecherche.setAttribute('autocapitalize', 'off'); champRecherche.setAttribute('autocorrect', 'off'); champRecherche.setAttribute('enterkeyhint', 'search');
const boutonEffacer = el('button', '', '×'); boutonEffacer.id = 'effacer-recherche'; boutonEffacer.type = 'button';
boutonEffacer.setAttribute('aria-label', 'Effacer la recherche'); boutonEffacer.hidden = true;
const boutonListe = el('button', '', 'Liste'); boutonListe.id = 'bouton-liste'; boutonListe.type = 'button';
boutonListe.setAttribute('aria-label', 'Voir les lieux en liste');
const boiteChamp = el('div'); boiteChamp.id = 'boite-recherche'; boiteChamp.append(champRecherche, boutonEffacer);
barreRecherche.append(boiteChamp, boutonListe);
const suggestions = el('div'); suggestions.id = 'suggestions'; suggestions.hidden = true;
document.body.append(barreRecherche, suggestions);
/* La barre vient d'arriver en haut de l'écran : ce qui se cale sous les filtres en JavaScript se replace. */
placerAvis(); calerVolet();

/* Les lieux qui répondent à la saisie, les meilleurs d'abord : nom qui commence par la saisie, puis mot du nom qui
   commence par elle, puis nom qui la contient, puis adresse ou catégorie, puis description (les noms sont en italien, les descriptions en français : « baptistère » trouve le Battistero). À égalité : le plus proche, sinon l'alphabet. */
function chercherLieux(saisie, combien) {
  const q = sansAccent(saisie).trim(); if (!q) return [];
  const mots = q.split(/\s+/);
  const trouves = [];
  etat.lieux.forEach(l => {
    if (l.cleNom === undefined) { l.cleNom = sansAccent(l.nom); l.cleReste = sansAccent(l.adresse + ' ' + l.categorie); l.cleTexte = sansAccent(l.description); }
    if (!mots.every(m => l.cleNom.includes(m) || l.cleReste.includes(m) || l.cleTexte.includes(m))) return;
    const rang = l.cleNom.startsWith(q) ? 0 : l.cleNom.split(/[^a-z0-9]+/).some(m => m.startsWith(mots[0])) && mots.every(m => l.cleNom.includes(m)) ? 1 : mots.every(m => l.cleNom.includes(m)) ? 2 : mots.every(m => l.cleNom.includes(m) || l.cleReste.includes(m)) ? 3 : 4;
    trouves.push({ lieu: l, rang, d: etat.moi ? distance(etat.moi, [l.lat, l.lon]) : null });
  });
  trouves.sort((a, b) => a.rang - b.rang || (a.d != null ? a.d - b.d : a.lieu.nom.localeCompare(b.lieu.nom, 'fr')));
  return trouves.slice(0, combien);
}

/* Une ligne (la même que dans « Autour de moi », 30-autour.js), avec la distance si elle est connue et raisonnable. */
function ligneTrouvee(lieu, d, ouvrir) {
  const b = ligneLieu(lieu, ouvrir); b.type = 'button';
  b.lastChild.textContent = d != null && d < 30000 ? texteDistance(d) : '';
  return b;
}

function montrerSuggestions() {
  const saisie = champRecherche.value;
  boutonEffacer.hidden = !saisie;
  suggestions.textContent = '';
  if (!saisie.trim()) { suggestions.hidden = true; return; }
  const trouves = chercherLieux(saisie, 8);
  if (!trouves.length) suggestions.append(el('p', 'vide', etat.lieuxPrets || etat.lieux.length ? 'Aucun lieu ne correspond.' : 'Chargement des lieux…'));
  trouves.forEach(({ lieu, d }) => suggestions.append(ligneTrouvee(lieu, d, () => allerAuLieu(lieu))));
  suggestions.hidden = false;
}
function cacherSuggestions() { suggestions.hidden = true; }

/* Montre un lieu trouvé : la carte s'y rend, sa fiche s'ouvre. Un filtre qui le masquerait est levé. */
function allerAuLieu(lieu) {
  cacherSuggestions(); champRecherche.value = lieu.nom; boutonEffacer.hidden = false; champRecherche.blur();
  if (etat.filtre && lieu.categorie !== etat.filtre) { etat.filtre = null; marquerFiltre(); dessinerPastilles(); }
  carte.setView([lieu.lat, lieu.lon], Math.max(carte.getZoom(), 17), { animate: false });
  ouvrirFiche(lieu);
}

champRecherche.addEventListener('input', montrerSuggestions);
champRecherche.addEventListener('focus', montrerSuggestions);
champRecherche.addEventListener('keydown', e => {
  if (e.key === 'Enter') { const t = chercherLieux(champRecherche.value, 1); if (t.length) allerAuLieu(t[0].lieu); e.preventDefault(); }
  if (e.key === 'Escape') { cacherSuggestions(); champRecherche.blur(); }
});
champRecherche.addEventListener('blur', () => setTimeout(cacherSuggestions, 250)); // laisse au toucher d'une suggestion le temps d'arriver
suggestions.addEventListener('pointerdown', e => e.preventDefault());                 // garde le clavier ouvert pendant qu'on choisit
boutonEffacer.onclick = () => { champRecherche.value = ''; montrerSuggestions(); champRecherche.focus(); };
carte.on('click movestart', () => { if (document.activeElement === champRecherche) champRecherche.blur(); });

/* Vue en liste : tous les lieux affichés sur la carte (la catégorie choisie, ou tout), du plus proche au plus loin
   quand la position est connue et à Florence, sinon par ordre alphabétique. Une ligne ouvre la fiche, qui sait
   revenir à la liste, au même défilement. Un itinéraire en cours reste tracé : la croix de la liste y ramène. */
function voirListe(defilement) {
  cacherSuggestions(); champRecherche.blur();
  const ici = moiAFlorence() ? etat.moi.slice() : null;
  const lignes = visibles().map(l => ({ lieu: l, d: ici ? distance(ici, [l.lat, l.lon]) : null }));
  lignes.sort((a, b) => (ici ? a.d - b.d : a.lieu.nom.localeCompare(b.lieu.nom, 'fr')));
  itiLacher(); choisir(null);
  if (etat.zone) { etat.zone.remove(); etat.zone = null; }
  etat.autourActif = false; oublierListe();
  const n = lignes.length;
  const corps = ouvrirPanneau(etat.filtre || 'Tous les lieux', n + (n > 1 ? ' lieux' : ' lieu') + (ici ? ', du plus proche au plus loin' : ', par ordre alphabétique'));
  corps.classList.add('tous');
  if (!n) corps.append(el('p', 'vide', etat.lieuxPrets ? 'Aucun lieu dans cette catégorie.' : 'Chargement des lieux…'));
  const morceau = document.createDocumentFragment(); // une seule mise en page pour des centaines de lignes
  lignes.forEach(({ lieu, d }) => morceau.append(ligneTrouvee(lieu, d, () => { const ou = corps.scrollTop; ouvrirFiche(lieu, () => voirListe(ou)); })));
  corps.append(morceau);
  reglerHauteur('grande');
  if (defilement) corps.scrollTop = defilement;
}
/* La vue en liste est-elle à l'écran ? Sert quand le filtre change ou que des lieux arrivent : elle se refait. */
function listeAffichee() { return $('panneau').classList.contains('ouvert') && $('corps').classList.contains('tous'); }
boutonListe.onclick = () => voirListe();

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
   (pas de nom, ou coordonnées absentes, non numériques ou impossibles).
   ids et rang servent quand les lieux arrivent en plusieurs fichiers : les id déjà pris, et le nombre de lieux déjà lus. */
function preparerLieux(liste, ids = new Set(), rang = 0) {
  const lieux = []; let ignores = 0;
  liste.forEach((l, n) => {
    const brut = l && typeof l === 'object' && !Array.isArray(l) ? l : {};
    const nom = texteLieu(brut.nom), lat = nombreLieu(brut.lat), lon = nombreLieu(brut.lon);
    if (!nom || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { ignores++; return; }
    let id = texteLieu(brut.id) || 'lieu-' + (rang + n + 1);
    while (ids.has(id)) id += '-bis'; // un id absent ou en double ne doit pas faire perdre un lieu
    ids.add(id);
    const source = texteLieu(brut.source);
    lieux.push({
      ...brut, id, nom, lat, lon, categorie: texteLieu(brut.categorie) || 'Autre',
      description: texteLieu(brut.description), adresse: texteLieu(brut.adresse), horaires: texteLieu(brut.horaires), prix: texteLieu(brut.prix),
      source: source.startsWith('https://') ? source : '',
    });
  });
  return { lieux, ignores };
}

/* Couleurs des catégories. Une catégorie du guide reçoit sa couleur par son nom (COULEUR_DE, 00-noyau.js).
   Les autres noms se partagent, dans l'ordre alphabétique, les teintes pleines restées libres, puis les 8 teintes avec
   un cœur blanc, puis avec un cœur sombre. Avec un cœur, la valeur est un dégradé : elle ne vaut que pour la propriété
   CSS background.
   Les catégories sont triées par ordre alphabétique (sans tenir compte de la casse ni des accents) : la couleur d'une
   catégorie ne dépend pas de l'ordre des lieux dans le fichier. */
function colorerCategories() {
  const cle = c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const categories = [...new Set(etat.lieux.map(l => l.categorie))].sort((a, b) => {
    const x = cle(a), y = cle(b);
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
  const parNom = new Map(); // catégorie -> rang de sa couleur, la première du nom seulement (« Églises » avant « églises »)
  categories.forEach(c => { const n = COULEUR_DE[cle(c)]; if (n !== undefined && ![...parNom.values()].includes(n)) parNom.set(c, n); });
  const prises = new Set(parNom.values());
  const coeur = (teinte, ton) => `radial-gradient(circle, ${ton} 0 30%, ${teinte} 36%)`;
  const reste = [...COULEURS.filter((t, n) => !prises.has(n)), ...COULEURS.map(t => coeur(t, '#fff')), ...COULEURS.map(t => coeur(t, '#2A2320'))];
  Object.keys(etat.couleur).forEach(c => delete etat.couleur[c]);
  let autres = 0;
  categories.forEach(c => (etat.couleur[c] = parNom.has(c) ? COULEURS[parNom.get(c)] : reste[autres++ % reste.length]));
}

/* Panne de chargement. Rien de chargé : un carton au milieu de l'écran. Une partie seulement (partielle) : un avis
   en haut, sous les filtres, qui laisse voir la carte et les lieux déjà là. Dans les deux cas, un bouton « Réessayer ». */
function panneLieux(titre, conseil, partielle) {
  let p = $('panne-lieux');
  if (!p) { p = el('div'); p.id = 'panne-lieux'; p.setAttribute('role', 'alert'); }
  p.classList.toggle('partielle', !!partielle);
  if (partielle) zoneAvis.append(p); else document.body.append(p);
  p.textContent = '';
  const b = el('button', '', 'Réessayer');
  b.onclick = () => { b.disabled = true; b.textContent = 'Chargement…'; chargerLieux(); };
  p.append(el('b', '', titre), conseil ? el('p', '', conseil) : '', b);
}

/* Chargement des lieux : lieux.json, puis les fichiers nommés dans son champ « suite » (les morceaux), demandés
   tous ensemble. Les lieux de lieux.json sont affichés dès qu'ils sont là, ceux des morceaux quand tous ont répondu.
   Un morceau qui ne charge pas : les lieux déjà chargés restent affichés, et « Réessayer » ne redemande que lui. */
const NOM_MORCEAU = /^[A-Za-z0-9][A-Za-z0-9_.-]*\.json(\?[A-Za-z0-9_.=&-]*)?$/; // un fichier voisin : ni dossier, ni autre site
const lecture = { tete: null, suite: [], recus: new Set(), ids: new Set(['logement']), rang: 0, enCours: false }; // « logement » : l'id du repère du logement

/* Lit un fichier de lieux. Rend son contenu, ou lève l'erreur 'injoignable' ou 'illisible'. */
async function lireFichierLieux(nom) {
  if (!NOM_MORCEAU.test(nom)) throw new Error('illisible');
  let texte;
  const arret = new AbortController(), delai = setTimeout(() => arret.abort(), 12000);
  try {
    const rep = await fetch(nom, { cache: 'no-cache', signal: arret.signal });
    if (!rep.ok) throw new Error('réponse ' + rep.status);
    texte = await rep.text();
  } catch (e) { throw new Error('injoignable'); } finally { clearTimeout(delai); }
  let data = null;
  try { data = JSON.parse(texte); } catch (e) { /* traité juste dessous */ }
  if (!data || !Array.isArray(data.lieux)) throw new Error('illisible');
  return data;
}
/* Ajoute des lieux lus à ceux de l'appli (les lieux déjà là gardent leur objet : une fiche ouverte reste valable)
   et redessine filtres et pastilles. Rend le nombre de lieux mal formés écartés. */
function ajouterLieux(listes) {
  let ignores = 0;
  listes.forEach(liste => {
    const r = preparerLieux(liste, lecture.ids, lecture.rang);
    lecture.rang += liste.length; ignores += r.ignores; etat.lieux.push(...r.lieux);
  });
  colorerCategories();
  if (etat.filtre && !(etat.filtre in etat.couleur)) etat.filtre = null;
  dessinerFiltres(); dessinerPastilles();
  return ignores;
}
/* Signe de chargement : discret, en haut, tant que tous les fichiers de lieux n'ont pas répondu. La liste « Autour de
   moi », si elle est ouverte, suit l'état du chargement. */
const avisLieux = el('div', '', 'Chargement des lieux…');
avisLieux.id = 'avis-lieux'; avisLieux.setAttribute('role', 'status'); zoneAvis.append(avisLieux);
function chargementEnCours(oui) { avisLieux.hidden = !oui; rafraichirListe(); if (listeAffichee()) voirListe($('corps').scrollTop); }

async function chargerLieux() {
  if (lecture.enCours) return;
  lecture.enCours = true; chargementEnCours(true);
  try { await lireLieux(); } finally { lecture.enCours = false; chargementEnCours(false); }
}
async function lireLieux() {
  let ignores = 0;
  if (!lecture.tete) {
    let tete;
    try { tete = await lireFichierLieux('lieux.json'); } catch (e) {
      if (e.message === 'illisible') panneLieux('Le fichier des lieux est illisible.', 'Il faut corriger lieux.json, puis réessayer.');
      else panneLieux('Les lieux ne se sont pas chargés.', 'Vérifie ta connexion, puis réessaie.');
      return;
    }
    const suite = Array.isArray(tete.suite) ? [...new Set(tete.suite.filter(n => typeof n === 'string').map(n => n.trim()).filter(Boolean))] : [];
    const propres = preparerLieux(tete.lieux);
    if (!propres.lieux.length && !suite.length) {
      panneLieux('Le fichier des lieux ne contient aucun lieu utilisable.', 'Il faut corriger lieux.json, puis réessayer.'); return;
    }
    lecture.tete = tete; lecture.suite = suite;
    const panne = $('panne-lieux'); if (panne) panne.remove();
    $('essai').style.display = tete.essai === true ? 'block' : 'none';
    poserLogement(tete.logement);
    ignores += ajouterLieux([tete.lieux]); rafraichirListe(); if (listeAffichee()) voirListe($('corps').scrollTop);
  }

  const manquants = lecture.suite.filter(nom => !lecture.recus.has(nom));
  const reponses = await Promise.allSettled(manquants.map(lireFichierLieux));
  const arrives = [];
  reponses.forEach((r, n) => { if (r.status === 'fulfilled') { lecture.recus.add(manquants[n]); arrives.push(r.value.lieux); } });
  if (arrives.length) ignores += ajouterLieux(arrives);
  etat.lieuxPrets = true;

  const rates = lecture.suite.length - lecture.recus.size;
  if (rates) panneLieux('Une partie des lieux ne s\'est pas chargée.', '', true);
  else if ($('panne-lieux')) $('panne-lieux').remove();
  if (!rates && !etat.lieux.length) panneLieux('Le fichier des lieux ne contient aucun lieu utilisable.', 'Il faut corriger lieux.json, puis réessayer.');
  if (ignores) message(ignores > 1 ? ignores + ' lieux mal formés ont été ignorés.' : '1 lieu mal formé a été ignoré.');
}
chargerLieux();

/* Le logement du voyage : un repère à part (une maison), toujours visible, hors des catégories et des filtres.
   Il vient du champ « logement » de lieux.json : { nom, adresse, lat, lon }. Avec des morceaux, seul lieux.json le porte. */
let marqueurLogement = null;
function poserLogement(l) {
  if (marqueurLogement) { marqueurLogement.remove(); marqueurLogement = null; }
  const lat = l && Number(l.lat), lon = l && Number(l.lon);
  if (!l || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const lieu = { id: 'logement', nom: String(l.nom || 'Notre logement'), categorie: 'Logement', lat, lon,
    adresse: String(l.adresse || ''), description: '', horaires: '', prix: '', source: '' };
  marqueurLogement = L.marker([lat, lon], {
    zIndexOffset: 900, title: lieu.nom, keyboard: false,
    icon: L.divIcon({ className: '', iconSize: [44, 44], iconAnchor: [22, 22],
      html: '<div class="logement"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg></div>' }),
  }).addTo(carte).on('click', () => ouvrirFiche(lieu));
}

const caler = () => document.documentElement.style.setProperty('--barre', $('barre').offsetHeight + 'px');
caler(); addEventListener('resize', caler);
suivrePosition();

