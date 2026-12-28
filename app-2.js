/* ===== 60-recherche.js ===== */
/* Recherche d'un lieu avec suggestions, et vue en liste de tous les lieux. */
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

function ligneLieu(lieu, d) {
  const b = el('button', 'ligne'); b.type = 'button';
  const i = el('i'); i.style.background = etat.couleur[lieu.categorie] || '#555B66';
  const t = el('div'); t.append(el('b', '', lieu.nom), el('span', '', lieu.categorie));
  b.append(i, t, el('em', '', d != null && d < 30000 ? texteDistance(d) : ''));
  return b;
}

function montrerSuggestions() {
  const saisie = champRecherche.value;
  boutonEffacer.hidden = !saisie;
  suggestions.textContent = '';
  if (!saisie.trim()) { suggestions.hidden = true; return; }
  const trouves = chercherLieux(saisie, 8);
  if (!trouves.length) suggestions.append(el('p', 'vide', 'Aucun lieu ne correspond.'));
  trouves.forEach(({ lieu, d }) => {
    const b = ligneLieu(lieu, d);
    b.onclick = () => allerAuLieu(lieu);
    suggestions.append(b);
  });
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
   quand la position est connue et à Florence, sinon par ordre alphabétique. */
function voirListe(defilement) {
  cacherSuggestions(); champRecherche.blur();
  const ici = typeof moiAFlorence === 'function' && moiAFlorence() ? etat.moi.slice() : null;
  const lignes = visibles().map(l => ({ lieu: l, d: ici ? distance(ici, [l.lat, l.lon]) : null }));
  lignes.sort((a, b) => (ici ? a.d - b.d : a.lieu.nom.localeCompare(b.lieu.nom, 'fr')));
  choisir(null);
  if (etat.zone) { etat.zone.remove(); etat.zone = null; }
  etat.autourActif = false; oublierListe();
  const n = lignes.length;
  const corps = ouvrirPanneau(etat.filtre || 'Tous les lieux', n + (n > 1 ? ' lieux' : ' lieu') + (ici ? ', du plus proche au plus loin' : ', par ordre alphabétique'));
  if (!n) corps.append(el('p', 'vide', 'Aucun lieu dans cette catégorie.'));
  lignes.forEach(({ lieu, d }) => {
    const b = ligneLieu(lieu, d);
    b.onclick = () => {
      const ou = corps.scrollTop;
      ouvrirFiche(lieu);
      const actions = $('corps').querySelector('.actions');
      if (actions) {
        const r = el('button', 'action clair', 'Retour à la liste'); r.type = 'button';
        r.onclick = () => voirListe(ou);
        actions.prepend(r);
      }
    };
    corps.append(b);
  });
  reglerHauteur('grande');
  if (defilement) corps.scrollTop = defilement;
}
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
  poserLogement(data.logement);
  if (ignores) message(ignores > 1 ? ignores + ' lieux mal formés ont été ignorés.' : '1 lieu mal formé a été ignoré.');
}
chargerLieux();

const caler = () => document.documentElement.style.setProperty('--barre', $('barre').offsetHeight + 'px');
caler(); addEventListener('resize', caler);
suivrePosition();


/* Le logement du voyage : un repère à part (une maison), toujours visible, hors des catégories et des filtres.
   Il vient du champ « logement » de lieux.json : { nom, adresse, lat, lon }. */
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

