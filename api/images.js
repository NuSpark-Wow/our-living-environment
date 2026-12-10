// Our Living Environment — realistic AI images (Gemini)
// Needs in Vercel Environment Variables: GEMINI_API_KEY (the same paid key your other Learn...Wow! image tools use).
// Optional: YLE_IMAGE_MODEL to switch to a newer Gemini image model (default gemini-2.5-flash-image).
// No words or labels in pictures: the tool's own diagrams carry every label. Each picture is marked "Realistic AI Image" in the tool.

const { originOk, kvGet, kvSet, overLimit, readBody } = require('./_shared');

const MODEL = process.env.YLE_IMAGE_MODEL || 'gemini-2.5-flash-image';
const DAYS30 = 60 * 60 * 24 * 30;
const BAD = /\b(nude|naked|nsfw|sex|erotic|gore|blood|weapon|gun|nazi)\b/i;
const RULES = ' Photorealistic, clear and natural, true to life, soft natural light, 16:9 wide shot, educational documentary style. Absolutely no words, no letters, no numbers, no labels, no arrows, no signs, no logos, no brand names, no famous people. Any people shown are ordinary and from a mix of ages and backgrounds.';

const norm = s => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: 'Missing GEMINI_API_KEY' });

  const body = readBody(req);

  // The page shrinks each new picture to a small JPEG and hands it back here to be saved.
  // Only accepted right after this server drew a picture for that same scene.
  if (body.mode === 'save') {
    const k = 'yle:img:v1:' + norm(body.key);
    const src = String(body.src || '');
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src) || src.length > 950000) return res.status(400).json({ ok: false });
    const pending = await kvGet('yle:imgpend:' + k);
    if (!pending) return res.status(200).json({ ok: false });
    await kvSet(k, { src }, DAYS30);
    await kvSet('yle:imgpend:' + k, 0, 1);
    return res.status(200).json({ ok: true });
  }

  const prompt = String(body.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!prompt || BAD.test(prompt)) return res.status(400).json({ error: 'No scene to draw.' });
  const fresh = !!body.fresh;
  const key = 'yle:img:v1:' + norm(body.key || prompt);

  if (!fresh) {
    const saved = await kvGet(key);
    if (saved && saved.src) return res.status(200).json(saved);
  }
  if (await overLimit(req, 'img')) return res.status(429).json({ error: 'Picture limit reached for today.' });

  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt + RULES }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9' } }
      })
    });
    if (!r.ok) { const t = await r.text(); return res.status(502).json({ error: 'Picture error', detail: t.slice(0, 200) }); }
    const d = await r.json();
    const parts = (((d.candidates || [])[0] || {}).content || {}).parts || [];
    const img = parts.find(p => p.inlineData && p.inlineData.data);
    if (!img) return res.status(502).json({ error: 'No picture came back. Please try again.' });
    const out = { src: 'data:' + (img.inlineData.mimeType || 'image/png') + ';base64,' + img.inlineData.data };
    // Save small enough pictures so repeat visits are instant (Upstash values must stay under about 1 MB)
    if (out.src.length < 950000) await kvSet(key, out, DAYS30);
    else await kvSet('yle:imgpend:' + key, 1, 600);
    return res.status(200).json(out);
  } catch (e) {
    return res.status(500).json({ error: 'Picture error' });
  }
};
