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

