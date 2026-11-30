const NS_SVG = 'http://www.w3.org/2000/svg';

const ZOOM_MIN = 1;
const ZOOM_MAX = 40;

const RAYON_PASTILLE = 11;
const RAYON_CAPITALE = 9;
const SEUIL_VISIBLE = 30;

const TOLERANCE_TOUCHER = 22;
const DEPLACEMENT_CLIC = 8;
const DUREE_CLIC = 500;

const DUREE_ANIMATION = 400;
const MARGE_CADRAGE = 1.4;
const ETENDUE_MINI = 60;

const MARGE_QUESTION = 2.6;
const ZOOM_QUESTION_MAX = 6;

const CLASSES_ETAT = { interroge: 'est-interroge', juste: 'est-juste', faux: 'est-faux' };
const TOUTES_CLASSES_ETAT = ['est-interroge', 'est-juste', 'est-faux'];

function limiter(valeur, mini, maxi) {
  return valeur < mini ? mini : valeur > maxi ? maxi : valeur;
}

function adoucir(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function creerCarte(elementSvg, donnees, jouables = null) {
  const largeurPlan = donnees.largeur;
  const hauteurPlan = donnees.hauteur;
  const entites = donnees.entites || [];
  const estJouable = (id) => !jouables || jouables.has(id);

  const fiches = new Map();
  const pastilles = [];
  const etatsPoses = new Map();

  let groupeContours = null;
  let groupePastilles = null;
  let marqueur = null;

  const cadre = { gauche: 0, haut: 0, largeur: 1, hauteur: 1 };
  const base = { x: 0, y: 0, l: largeurPlan, h: hauteurPlan };
  const vue = { x: 0, y: 0, l: largeurPlan, h: hauteurPlan };

  let zoomApplique = -1;
  let bandeDebut = 0;
  let bandeFin = 0;

  let imageMaj = 0;
  let imageAnim = 0;
  let mesureAJour = false;
  let rappelClic = null;
  let detruit = false;

  const pointeurs = new Map();
  let pincement = null;
  let gesteMultiple = false;
  let candidatClic = null;
  let observateur = null;


  function recalculerBase(largeurPrecedente) {
    const centreX = vue.x + vue.l / 2;
    const centreY = vue.y + vue.h / 2;
    const zoomCourant = vue.l > 0 ? base.l / vue.l : 1;
    const enVueComplete = zoomCourant <= 1.001;
    const memeEchelle = largeurPrecedente > 1 && vue.l > 0
      ? vue.l * (cadre.largeur / largeurPrecedente)
      : 0;

    const ratioVue = cadre.largeur / cadre.hauteur;
    let l = largeurPlan;
    let h = hauteurPlan;
    if (ratioVue > largeurPlan / hauteurPlan) l = hauteurPlan * ratioVue;
    else h = largeurPlan / ratioVue;

    base.l = l;
    base.h = h;
    base.x = (largeurPlan - l) / 2;
    base.y = (hauteurPlan - h) / 2;

    const voulue = enVueComplete ? base.l
      : (memeEchelle > 0 ? memeEchelle : base.l / zoomCourant);
    vue.l = limiter(voulue, base.l / ZOOM_MAX, base.l);
    vue.h = vue.l * base.h / base.l;
    vue.x = centreX - vue.l / 2;
    vue.y = centreY - vue.h / 2;
    borner(vue);

    zoomApplique = -1;
    planifierMaj();
  }

  function mesurer() {
    mesureAJour = true;
    const r = elementSvg.getBoundingClientRect();
    cadre.gauche = r.left;
    cadre.haut = r.top;
    const l = r.width || 1;
    const h = r.height || 1;
    if (l !== cadre.largeur || h !== cadre.hauteur) {
      const largeurPrecedente = cadre.largeur;
      cadre.largeur = l;
      cadre.hauteur = h;
      recalculerBase(largeurPrecedente);
    }
  }

  function borner(v) {
    if (v.l >= largeurPlan) v.x = (largeurPlan - v.l) / 2;
    else v.x = limiter(v.x, 0, largeurPlan - v.l);
    if (v.h >= hauteurPlan) v.y = (hauteurPlan - v.h) / 2;
    else v.y = limiter(v.y, 0, hauteurPlan - v.h);
  }

  function versPlan(clientX, clientY) {
    return {
      x: vue.x + (clientX - cadre.gauche) / cadre.largeur * vue.l,
      y: vue.y + (clientY - cadre.haut) / cadre.hauteur * vue.h
    };
  }


  function planifierMaj() {
    if (imageMaj || detruit) return;
    imageMaj = requestAnimationFrame(() => {
      imageMaj = 0;
      appliquerVue();
    });
  }

  function appliquerVue() {
    mesureAJour = false;
    elementSvg.setAttribute('viewBox', vue.x + ' ' + vue.y + ' ' + vue.l + ' ' + vue.h);
    const zoom = base.l / vue.l;
    if (zoom !== zoomApplique) {
      zoomApplique = zoom;
      majPastilles(zoom);
      if (marqueur) marqueur.setAttribute('r', RAYON_CAPITALE / zoom);
    }
  }

  function indiceParZoom(seuil, strict) {
    let bas = 0;
    let haut = pastilles.length;
    while (bas < haut) {
      const milieu = (bas + haut) >> 1;
      const z = pastilles[milieu].zoomDisparition;
      if (strict ? z > seuil : z >= seuil) haut = milieu;
      else bas = milieu + 1;
    }
    return bas;
  }

  function poserOpacite(fiche, opacite) {
    const o = limiter(opacite, 0, 1);
    if (o !== fiche.opacite) {
      fiche.opacite = o;
      fiche.pastille.style.opacity = o === 1 ? '' : String(o);
    }
    const visible = fiche.actif && o > 0;
    if (visible !== fiche.visible) {
      fiche.visible = visible;
      fiche.pastille.style.display = visible ? '' : 'none';
    }
  }

  function majPastilles(zoom) {
    const rayon = RAYON_PASTILLE / zoom;
    const debut = indiceParZoom(zoom / 2, false);
    const fin = indiceParZoom(zoom, true);

    for (let i = Math.min(debut, bandeDebut); i < debut; i++) poserOpacite(pastilles[i], 0);
    for (let i = fin; i < Math.max(fin, bandeFin); i++) poserOpacite(pastilles[i], 1);
    for (let i = debut; i < fin; i++) {
      const f = pastilles[i];
      poserOpacite(f, (2 * f.zoomDisparition - zoom) / f.zoomDisparition);
    }
    bandeDebut = debut;
    bandeFin = fin;

    for (let i = debut; i < pastilles.length; i++) {
      pastilles[i].pastille.setAttribute('r', rayon);
    }
  }

  function arreterAnimation() {
    if (imageAnim) {
      cancelAnimationFrame(imageAnim);
      imageAnim = 0;
    }
  }

  function animerVers(cible) {
    arreterAnimation();
    const depart = { x: vue.x, y: vue.y, l: vue.l, h: vue.h };
    const cxDepart = depart.x + depart.l / 2;
    const cyDepart = depart.y + depart.h / 2;
    const cxCible = cible.x + cible.l / 2;
    const cyCible = cible.y + cible.h / 2;
    const rapport = cible.l / depart.l;
    const debut = performance.now();

    const pas = (maintenant) => {
      const p = limiter((maintenant - debut) / DUREE_ANIMATION, 0, 1);
      const e = adoucir(p);
      vue.l = depart.l * Math.pow(rapport, e);
      vue.h = vue.l * base.h / base.l;
      vue.x = cxDepart + (cxCible - cxDepart) * e - vue.l / 2;
      vue.y = cyDepart + (cyCible - cyDepart) * e - vue.h / 2;
      borner(vue);
      appliquerVue();
      imageAnim = p < 1 ? requestAnimationFrame(pas) : 0;
    };
    imageAnim = requestAnimationFrame(pas);
  }

  function cadrerSur(x0, y0, x1, y1, anime, marge = MARGE_CADRAGE, zoomMax = ZOOM_MAX) {
    const ratio = base.l / base.h;
    let l = Math.max((x1 - x0) * marge, ETENDUE_MINI);
    let h = Math.max((y1 - y0) * marge, ETENDUE_MINI / ratio);
    if (l / h < ratio) l = h * ratio;
    else h = l / ratio;
    l = limiter(l, base.l / zoomMax, base.l);
    h = l / ratio;

    const cible = { x: (x0 + x1) / 2 - l / 2, y: (y0 + y1) / 2 - h / 2, l: l, h: h };
    borner(cible);
    if (anime) {
      animerVers(cible);
    } else {
      arreterAnimation();
      vue.x = cible.x; vue.y = cible.y; vue.l = cible.l; vue.h = cible.h;
      planifierMaj();
    }
  }


  function dessiner() {
    if (groupeContours) groupeContours.remove();
    if (groupePastilles) groupePastilles.remove();
    if (marqueur) marqueur.remove();
    fiches.clear();
    pastilles.length = 0;
    etatsPoses.clear();
    bandeDebut = 0;
    bandeFin = 0;
    vueMemorisee = null;

    elementSvg.setAttribute('viewBox', '0 0 ' + largeurPlan + ' ' + hauteurPlan);
    elementSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    elementSvg.style.touchAction = 'none';
    elementSvg.style.userSelect = 'none';
    elementSvg.style.webkitUserSelect = 'none';

    groupeContours = document.createElementNS(NS_SVG, 'g');
    groupeContours.setAttribute('class', 'carte-contours');
    groupePastilles = document.createElementNS(NS_SVG, 'g');
    groupePastilles.setAttribute('class', 'carte-pastilles');
    groupePastilles.style.pointerEvents = 'none';

    for (const entite of entites) {
      const zone = entite.zone || [0, 0, 0, 0];
      const jouable = estJouable(entite.id);
      const fiche = {
        entite: entite,
        chemin: null,
        pastille: null,
        jouable: jouable,
        actif: true,
        visible: true,
        opacite: 1,
        cx: (zone[0] + zone[2]) / 2,
        cy: (zone[1] + zone[3]) / 2,
        zoomDisparition: Infinity
      };

      if (entite.d) {
        const chemin = document.createElementNS(NS_SVG, 'path');
        chemin.setAttribute('class', jouable ? 'pays' : 'pays est-masque');
        chemin.setAttribute('d', entite.d);
        chemin.setAttribute('data-id', entite.id);
        fiche.chemin = chemin;
        groupeContours.appendChild(chemin);
      }

      if (entite.pastille) {
        const cercle = document.createElementNS(NS_SVG, 'circle');
        cercle.setAttribute('class', jouable ? 'pastille' : 'pastille est-masque');
        cercle.setAttribute('cx', fiche.cx);
        cercle.setAttribute('cy', fiche.cy);
        cercle.setAttribute('r', RAYON_PASTILLE);
        cercle.setAttribute('data-id', entite.id);
        fiche.pastille = cercle;
        groupePastilles.appendChild(cercle);

        const etendue = Math.max(zone[2] - zone[0], zone[3] - zone[1]);
        if (entite.d && etendue > 0) fiche.zoomDisparition = SEUIL_VISIBLE / etendue;
        pastilles.push(fiche);
      }

      fiches.set(entite.id, fiche);
    }

    pastilles.sort((a, b) => {
      if (a.zoomDisparition === b.zoomDisparition) return 0;
      return a.zoomDisparition < b.zoomDisparition ? -1 : 1;
    });

    marqueur = document.createElementNS(NS_SVG, 'circle');
    marqueur.setAttribute('class', 'capitale');
    marqueur.setAttribute('r', RAYON_CAPITALE);
    marqueur.style.display = 'none';
    marqueur.style.pointerEvents = 'none';

    const fragment = document.createDocumentFragment();
    fragment.appendChild(groupeContours);
    fragment.appendChild(groupePastilles);
    fragment.appendChild(marqueur);
    elementSvg.appendChild(fragment);

    mesurer();
    arreterAnimation();
    vue.x = base.x;
    vue.y = base.y;
    vue.l = base.l;
    vue.h = base.h;
    zoomApplique = -1;
    appliquerVue();
  }


  function appliquerClasse(fiche, classe) {
    for (const el of [fiche.chemin, fiche.pastille]) {
      if (!el) continue;
      el.classList.remove(...TOUTES_CLASSES_ETAT);
      if (classe) el.classList.add(classe);
    }
  }

  function definirEtat(id, etat) {
    const fiche = fiches.get(id);
    if (!fiche) return;
    const classe = CLASSES_ETAT[etat] || null;
    appliquerClasse(fiche, classe);
    if (classe) etatsPoses.set(id, classe);
    else etatsPoses.delete(id);
  }

  function reinitialiserEtats() {
    for (const id of etatsPoses.keys()) {
      const fiche = fiches.get(id);
      if (fiche) appliquerClasse(fiche, null);
    }
    etatsPoses.clear();
  }


  function poserActivite(fiche, actif) {
    fiche.actif = actif;
    if (fiche.chemin) fiche.chemin.style.display = actif ? '' : 'none';
    if (fiche.pastille) {
      const visible = actif && fiche.opacite > 0;
      if (visible !== fiche.visible) {
        fiche.visible = visible;
        fiche.pastille.style.display = visible ? '' : 'none';
      }
    }
  }

  let cadreZone = null;

  function recadrerSurZone() {
    if (cadreZone === null) reinitialiserVue();
    else cadrerSur(cadreZone[0], cadreZone[1], cadreZone[2], cadreZone[3], true);
  }

  function filtrerContinents(noms) {
    const tout = !noms || noms.length === 0;
    const retenus = new Set(noms || []);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const fiche of fiches.values()) {
      const actif = tout || retenus.has(fiche.entite.continent);
      poserActivite(fiche, actif);
      if (!actif) continue;
      const z = fiche.entite.zone;
      if (!z) continue;
      if (z[0] < x0) x0 = z[0];
      if (z[1] < y0) y0 = z[1];
      if (z[2] > x1) x1 = z[2];
      if (z[3] > y1) y1 = z[3];
    }
    cadreZone = tout || x0 > x1 ? null : [x0, y0, x1, y1];
    recadrerSurZone();
  }


  function zoomerSur(id) {
    const fiche = fiches.get(id);
    if (!fiche) return;
    const z = fiche.entite.zone || [fiche.cx, fiche.cy, fiche.cx, fiche.cy];
    cadrerSur(z[0], z[1], z[2], z[3], true, MARGE_QUESTION, ZOOM_QUESTION_MAX);
  }

  function reinitialiserVue() {
    animerVers({ x: base.x, y: base.y, l: base.l, h: base.h });
  }

  let vueMemorisee = null;

  function memoriserVue() {
    vueMemorisee = { cx: vue.x + vue.l / 2, cy: vue.y + vue.h / 2, l: vue.l };
  }

  function restaurerVue() {
    if (!vueMemorisee) return;
    const l = limiter(vueMemorisee.l, base.l / ZOOM_MAX, base.l);
    const h = l * base.h / base.l;
    const cible = { x: vueMemorisee.cx - l / 2, y: vueMemorisee.cy - h / 2, l: l, h: h };
    vueMemorisee = null;
    borner(cible);
    animerVers(cible);
  }


  function zoomerAutourDe(clientX, clientY, facteur) {
    const point = versPlan(clientX, clientY);
    const l = limiter(vue.l / facteur, base.l / ZOOM_MAX, base.l);
    vue.l = l;
    vue.h = l * base.h / base.l;
    vue.x = point.x - (clientX - cadre.gauche) / cadre.largeur * vue.l;
    vue.y = point.y - (clientY - cadre.haut) / cadre.hauteur * vue.h;
    borner(vue);
    planifierMaj();
  }

  function surMolette(ev) {
    ev.preventDefault();
    arreterAnimation();
    if (!mesureAJour) mesurer();
    let delta = ev.deltaY;
    if (ev.deltaMode === 1) delta *= 16;
    else if (ev.deltaMode === 2) delta *= cadre.hauteur;
    zoomerAutourDe(ev.clientX, ev.clientY, Math.exp(-limiter(delta, -400, 400) * 0.002));
  }

  function demarrerPincement() {
    const deux = [...pointeurs.values()].slice(0, 2);
    const milieuX = (deux[0].x + deux[1].x) / 2;
    const milieuY = (deux[0].y + deux[1].y) / 2;
    const ecart = Math.max(Math.hypot(deux[0].x - deux[1].x, deux[0].y - deux[1].y), 1);
    pincement = {
      ids: [deux[0].id, deux[1].id],
      ancre: versPlan(milieuX, milieuY),
      ecartPlan: ecart / (cadre.largeur / vue.l)
    };
  }

  function suivrePincement() {
    const a = pointeurs.get(pincement.ids[0]);
    const b = pointeurs.get(pincement.ids[1]);
    if (!a || !b) return;
    const ecart = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
    const echelle = ecart / pincement.ecartPlan;
    const l = limiter(cadre.largeur / echelle, base.l / ZOOM_MAX, base.l);
    vue.l = l;
    vue.h = l * base.h / base.l;
    const milieuX = (a.x + b.x) / 2;
    const milieuY = (a.y + b.y) / 2;
    vue.x = pincement.ancre.x - (milieuX - cadre.gauche) / cadre.largeur * vue.l;
    vue.y = pincement.ancre.y - (milieuY - cadre.haut) / cadre.hauteur * vue.h;
    borner(vue);
    planifierMaj();
  }

  function surPointeurBas(ev) {
    arreterAnimation();
    if (pointeurs.size === 0) {
      mesurer();
      gesteMultiple = false;
    }
    try {
      elementSvg.setPointerCapture(ev.pointerId);
    } catch (e) {
    }
    pointeurs.set(ev.pointerId, { id: ev.pointerId, x: ev.clientX, y: ev.clientY });

    if (pointeurs.size === 1) {
      candidatClic = ev.button !== 0 ? null : {
        id: ev.pointerId,
        x: ev.clientX,
        y: ev.clientY,
        temps: performance.now(),
        cible: ev.target
      };
    } else {
      candidatClic = null;
      gesteMultiple = true;
      demarrerPincement();
    }
  }

  function surPointeurBouge(ev) {
    const p = pointeurs.get(ev.pointerId);
    if (!p) return;
    const precedentX = p.x;
    const precedentY = p.y;
    p.x = ev.clientX;
    p.y = ev.clientY;

    if (candidatClic && candidatClic.id === ev.pointerId) {
      if (Math.hypot(ev.clientX - candidatClic.x, ev.clientY - candidatClic.y) > DEPLACEMENT_CLIC) {
        candidatClic = null;
      }
    }

    if (pincement) {
      suivrePincement();
    } else if (pointeurs.size === 1) {
      vue.x -= (ev.clientX - precedentX) / cadre.largeur * vue.l;
      vue.y -= (ev.clientY - precedentY) / cadre.hauteur * vue.h;
      borner(vue);
      planifierMaj();
    }
  }

  function trouverPastille(clientX, clientY) {
    const point = versPlan(clientX, clientY);
    const tolerance = TOLERANCE_TOUCHER / (cadre.largeur / vue.l);
    const seuil = tolerance * tolerance;
    let meilleure = null;
    let meilleureDistance = Infinity;
    for (const fiche of pastilles) {
      if (!fiche.visible || !fiche.jouable) continue;
      const dx = fiche.cx - point.x;
      const dy = fiche.cy - point.y;
      const d = dx * dx + dy * dy;
      if (d <= seuil && d < meilleureDistance) {
        meilleureDistance = d;
        meilleure = fiche;
      }
    }
    return meilleure;
  }

  function resoudreClic(clientX, clientY, cible) {
    const pastille = trouverPastille(clientX, clientY);
    if (pastille) return pastille.entite.id;
    const el = cible && cible.closest ? cible.closest('[data-id]') : null;
    if (!el) return null;
    const fiche = fiches.get(el.getAttribute('data-id'));
    return fiche && fiche.actif && fiche.jouable ? fiche.entite.id : null;
  }

  function surPointeurHaut(ev) {
    if (!pointeurs.has(ev.pointerId)) return;
    pointeurs.delete(ev.pointerId);
    try {
      elementSvg.releasePointerCapture(ev.pointerId);
    } catch (e) {
    }

    if (pincement && (!pointeurs.has(pincement.ids[0]) || !pointeurs.has(pincement.ids[1]))) {
      pincement = null;
    }
    if (!pincement && pointeurs.size >= 2) demarrerPincement();

    const candidat = candidatClic;
    if (candidat && candidat.id === ev.pointerId) {
      candidatClic = null;
      const bref = performance.now() - candidat.temps < DUREE_CLIC;
      if (bref && !gesteMultiple && ev.type === 'pointerup' && rappelClic) {
        const id = resoudreClic(ev.clientX, ev.clientY, candidat.cible);
        if (id) rappelClic(id);
      }
    }

    if (pointeurs.size === 0) {
      pincement = null;
      gesteMultiple = false;
    }
  }

  function surRedimensionnement() {
    mesurer();
  }

  elementSvg.addEventListener('pointerdown', surPointeurBas);
  elementSvg.addEventListener('pointermove', surPointeurBouge);
  elementSvg.addEventListener('pointerup', surPointeurHaut);
  elementSvg.addEventListener('pointercancel', surPointeurHaut);
  elementSvg.addEventListener('wheel', surMolette, { passive: false });

  if (typeof ResizeObserver === 'function') {
    observateur = new ResizeObserver(surRedimensionnement);
    observateur.observe(elementSvg);
  }
  window.addEventListener('resize', surRedimensionnement);

  function detruire() {
    detruit = true;
    elementSvg.removeEventListener('pointerdown', surPointeurBas);
    elementSvg.removeEventListener('pointermove', surPointeurBouge);
    elementSvg.removeEventListener('pointerup', surPointeurHaut);
    elementSvg.removeEventListener('pointercancel', surPointeurHaut);
    elementSvg.removeEventListener('wheel', surMolette);
    window.removeEventListener('resize', surRedimensionnement);
    if (observateur) {
      observateur.disconnect();
      observateur = null;
    }
    arreterAnimation();
    if (imageMaj) {
      cancelAnimationFrame(imageMaj);
      imageMaj = 0;
    }
    if (groupeContours) groupeContours.remove();
    if (groupePastilles) groupePastilles.remove();
    if (marqueur) marqueur.remove();
    groupeContours = null;
    groupePastilles = null;
    marqueur = null;
    fiches.clear();
    pastilles.length = 0;
    etatsPoses.clear();
    pointeurs.clear();
    pincement = null;
    candidatClic = null;
    vueMemorisee = null;
    rappelClic = null;
  }

  function marquerCapitale(point) {
    if (!marqueur) return;
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      marqueur.style.display = 'none';
      return;
    }
    marqueur.setAttribute('cx', point[0]);
    marqueur.setAttribute('cy', point[1]);
    marqueur.setAttribute('r', RAYON_CAPITALE / (zoomApplique > 0 ? zoomApplique : 1));
    marqueur.style.display = '';
  }

  function effacerCapitale() {
    if (marqueur) marqueur.style.display = 'none';
  }

  return {
    dessiner: dessiner,
    marquerCapitale: marquerCapitale,
    effacerCapitale: effacerCapitale,
    definirEtat: definirEtat,
    reinitialiserEtats: reinitialiserEtats,
    zoomerSur: zoomerSur,
    reinitialiserVue: reinitialiserVue,
    memoriserVue: memoriserVue,
    restaurerVue: restaurerVue,
    filtrerContinents: filtrerContinents,
    recadrerSurZone: recadrerSurZone,
    surClicEntite: function (rappel) { rappelClic = rappel; },
    detruire: detruire
  };
}
