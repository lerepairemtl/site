// Annonce sur Discord les publications ajoutées par le dernier commit.
// Lancé par .github/workflows/annonce-discord.yml. Ne publie jamais un brouillon.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const webhook = process.env.DISCORD_WEBHOOK_URL;
const site = 'https://lerepairemtl.com';
const before = process.env.BEFORE_SHA;
const after = process.env.AFTER_SHA;
// SLUG : relance manuelle d'une annonce (Actions > Annonce Discord > Run workflow).
const slugManuel = process.env.SLUG?.trim();
if (!webhook || (!slugManuel && (!before || !after))) {
  console.log('Webhook ou commits manquants, rien à annoncer.');
  process.exit(0);
}

// core.quotePath=false : sans ça, Git échappe les noms accentués et le filtre .md les rate.
// --no-renames : une publication renommée compte comme un ajout.
const added = slugManuel
  ? [`src/content/nouvelles/fr/${slugManuel}.md`]
  : execSync(
      `git -c core.quotePath=false diff --no-renames --name-only --diff-filter=A ${before} ${after} -- src/content/nouvelles/fr/`,
      { encoding: 'utf8' },
    )
      .split('\n')
      .filter((f) => f.endsWith('.md'));

// Lit l'en-tête d'une publication. Gère les valeurs que l'éditeur replie sur plusieurs lignes.
function entete(fichier) {
  if (!existsSync(fichier)) return null;
  const fm = readFileSync(fichier, 'utf8').match(/^---\n([\s\S]*?)\n---/);
  if (!fm) return null;
  return (k) => {
    const m = fm[1].match(new RegExp(`^${k}:[ \\t]*(.*(?:\\n[ \\t]+.*)*)`, 'm'));
    if (!m) return undefined;
    return m[1]
      .replace(/^[>|][+-]?[ \t]*\n/, '')
      .split('\n')
      .map((l) => l.trim())
      .join(' ')
      .replace(/^["']|["']$/g, '')
      .trim();
  };
}

// Le site est reconstruit par Cloudflare après le commit : on attend que la page (et son image)
// soient en ligne avant d'annoncer, sinon Discord affiche un lien ou une image brisés.
async function enLigne(adresse, essais = Number(process.env.ATTENTE_ESSAIS ?? 24)) {
  for (let i = 0; i < essais; i++) {
    try {
      if ((await fetch(adresse, { method: 'HEAD' })).ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 15000));
  }
  return false;
}

const labels = { sortie: 'Sortie', arrivage: 'Arrivage', evenement: 'Événement', nouvelle: 'Nouvelle' };

for (const file of added) {
  const get = entete(file);
  if (!get) continue;
  if (get('draft') === 'true') continue;

  const slug = file.split('/').pop().replace(/\.md$/, '');
  const url = encodeURI(`${site}/nouvelles/${slug}/`);
  const image = get('image');
  // Version anglaise, si elle existe : même carte, sous le résumé français.
  const en = entete(file.replace('/nouvelles/fr/', '/nouvelles/en/'));
  const anglais =
    en && en('draft') !== 'true' && en('title')
      ? [
          {
            name: en('title'),
            value: [en('resume'), `[Read in English](${encodeURI(`${site}/en/news/${slug}/`)})`].filter(Boolean).join('\n'),
          },
        ]
      : [];
  const embed = {
    title: get('title'),
    description: get('resume') || (get('date_sortie') ? `Sortie le ${get('date_sortie')}` : ''),
    url,
    color: 0xd9b77c,
    fields: anglais,
    footer: { text: [labels[get('categorie')] ?? 'Nouvelle', get('univers')].filter(Boolean).join(' · ') },
    ...(image && { image: { url: encodeURI(image.startsWith('http') ? image : site + image) } }),
  };
  const pret = (await enLigne(url)) && (!embed.image || (await enLigne(embed.image.url)));
  if (!pret) console.log(`Page pas encore en ligne après 6 minutes, annonce envoyée quand même : ${url}`);
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Le Repaire', embeds: [embed] }),
  });
  console.log(res.ok ? `Annoncé : ${url}` : `Échec (${res.status}) : ${url}`);
}
if (added.length === 0) console.log('Aucune nouvelle publication dans ce commit.');
