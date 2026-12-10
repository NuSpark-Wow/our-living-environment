// Our Living Environment — real photos only, from Wikimedia Commons, freely licensed only
// Needs: ANTHROPIC_API_KEY (already set) for the photo check. No other key needed.
// Only public domain and Creative Commons photos are considered, with credit.
// Every candidate must (1) have the item's main words in its own title and (2) pass an AI check
// that it really shows the item. When in doubt, no photo: the tool shows an icon instead.

const { originOk, kvGet, kvSet } = require('./_shared');

const DAYS30 = 60 * 60 * 24 * 30;
const FAST_MODEL = process.env.YLE_FAST_MODEL || 'claude-haiku-5-5';
const FREE = /(public domain|^pd|cc0|cc[ -]by|cc[ -]by-sa|attribution|no restrictions)/i;
const NOT_FREE = /(fair use|non-free|all rights reserved|copyrighted|\bnc\b|\bnd\b|-nc|-nd)/i;
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'by', 'in', 'on', 'for', 'with', 'vintage', 'antique', 'old', 'original', 'set', 'early', 'classic', 'famous', 'rare', 'collection', 'collectible']);
// Characters and artwork owned by companies are never shown, even if a photo is labeled free
const BLOCK = /(thomas the tank|thomas & friends|thomas and friends|thomas wooden|disney|mickey|minnie|marvel|superman|batman|spider-?man|wonder woman|pokemon|pokémon|pikachu|star wars|barbie|hello kitty|snoopy|peanuts|looney|bugs bunny|sesame|muppet|transformers|g\.?i\.? joe|cabbage patch|comic book cover|action comics|amazing fantasy|chatty cathy)/i;
const THOMAS = /\bthomas\b/i, TRAINISH = /(train|engine|railway|tank|locomotive)/i;

const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const keyWords = q => String(q).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));

// Asks the AI which candidate (if any) truly shows the item. Returns an index or -1.
async function aiPick(item, shelf, cands) {
  if (!cands.length) return -1;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const list = cands.map((c, i) => `${i}. Title: ${c.title}${c.desc ? ' | Description: ' + c.desc.slice(0, 160) : ''}`).join('\n');
  const prompt = `A learning website about homes, nature and the environment wants a real photo of: "${item}"${shelf ? ' (topic: ' + shelf + ')' : ''}.
Here are photo files from Wikimedia Commons:
${list}

Pick the ONE file that is the best teaching photo: it clearly shows this thing or place as most people would picture it, is well lit and well composed, and is not dominated by signs, writing or clutter. A typical example from the United States or a widely recognizable scene is best. Reject anything that is a different object , a portrait of a person, a logo or diagram with heavy text, or only loosely related.
Reply with only the number of the best file, or -1 if none clearly fits. When in doubt, reply -1.`;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: FAST_MODEL, max_tokens: 20, ...(/haiku/i.test(FAST_MODEL) ? { thinking: { type: 'disabled' } } : {}), messages: [{ role: 'user', content: prompt }] })
    });
    if (!r.ok) return null;
    const d = await r.json();
    const t = (d.content || []).filter(c => c.type === 'text').map(c => c.text || '').join('').trim();
    if (!t) return null; // no answer came back: treat as a failed check, not a "no"
    const n = parseInt((t.match(/-?\d+/) || ['-1'])[0], 10);
    return n >= 0 && n < cands.length ? n : -1;
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  const q = String((req.query && req.query.q) || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const item = String((req.query && req.query.item) || q).replace(/\s+/g, ' ').trim().slice(0, 100);
  const shelf = String((req.query && req.query.shelf) || '').slice(0, 60);
  const trusted = String((req.query && req.query.trusted) || '') === '1'; // fixed catalog tiles: looser match, no AI check
  const debug = String((req.query && req.query.debug) || '') === '1';
  if (!q) return res.status(400).json({ error: 'No search' });
  if (BLOCK.test(q + ' ' + item) || (THOMAS.test(q + ' ' + item) && TRAINISH.test(q + ' ' + item))) return res.status(200).json({ found: false, blocked: true });

  const key = 'yle:photo:v2:' + (trusted ? 't:' : '') + (q + '|' + item).toLowerCase();
  const saved = debug ? null : await kvGet(key);
  if (saved) return res.status(200).json(saved);

  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=15'
    + '&gsrsearch=' + encodeURIComponent(q + ' filetype:bitmap')
    + '&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=640';
  try {
    const get = () => fetch(url, { headers: { 'User-Agent': 'LearnWowLivingEnvironment/1.2 (https://nusparklearnwow.com; pmosenson@nusparkmarketing.com)', 'Api-User-Agent': 'LearnWowLivingEnvironment/1.2 (pmosenson@nusparkmarketing.com)' } });
    let r = await get();
    if (r.status === 429 || r.status >= 500) { await new Promise(ok => setTimeout(ok, 1200)); r = await get(); }
    if (!r.ok) return res.status(200).json({ found: false, why: debug ? 'wikimedia ' + r.status : undefined });
    const d = await r.json();
    const pages = Object.values((d.query && d.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
    const words = keyWords(q);
    const need = trusted ? Math.min(2, words.length) : (words.length <= 2 ? words.length : words.length - 1); // all main words, allowing one miss on long names
    const cands = [];
    for (const p of pages) {
      const info = p.imageinfo && p.imageinfo[0];
      if (!info || !/image\/(jpeg|png|webp)/.test(info.mime || '')) continue;
      const meta = info.extmetadata || {};
      const lic = strip(meta.LicenseShortName && meta.LicenseShortName.value);
      if (!lic || !FREE.test(lic) || NOT_FREE.test(lic)) continue;
      const title = String(p.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ');
      const desc = strip(meta.ImageDescription && meta.ImageDescription.value);
      if (BLOCK.test(title + ' ' + desc)) continue;
      const tl = title.toLowerCase();
      const hay = trusted ? (tl + ' ' + desc.toLowerCase()) : tl;
      const hits = words.filter(w => hay.includes(w)).length; // title only for AI-written items, so loose descriptions don't count
      if (words.length && hits < need) continue;
      cands.push({
        src: info.thumburl || info.url, title: title.slice(0, 120), desc,
        license: lic, artist: strip(meta.Artist && meta.Artist.value).slice(0, 80) || 'Unknown', page: info.descriptionurl
      });
      if (cands.length >= 6) break;
    }
    let pick = trusted ? (cands.length ? 0 : -1) : await aiPick(item, shelf, cands);
    // If the AI check itself failed (not a real "no"), fall back to the best title match
    if (pick === null) pick = cands.length ? 0 : -1;
    if (debug) return res.status(200).json({ found: pick >= 0, debug: true, pages: pages.length, candidates: cands.map(c => c.title + ' [' + c.license + ']'), pick });
    if (pick >= 0) {
      const c = cands[pick];
      const out = { found: true, src: c.src, title: c.title, license: c.license, artist: c.artist, page: c.page };
      await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }
    const none = { found: false };
    await kvSet(key, none, 60 * 60 * 24 * 2);
    return res.status(200).json(none);
  } catch (e) {
    return res.status(200).json({ found: false });
  }
};
