// Our Living Environment — read-aloud voices (ElevenLabs)
// Needs in Vercel Environment Variables: ELEVENLABS_API_KEY.
// Mr. Paul hosts (Bill). Six experts, each with their own voice.

const { originOk, overLimit, readBody } = require('./_shared');

const VOICES = {
  bill: 'pqHfZKP75CvOlQylNhV4',   // Mr. Paul (host)
  roger: 'CwhRBWXzGAHq8TQ4Fs17',  // The Home Builder
  emily: 'VUGQSU6BSEjkbudnJbOj',  // The Environmental Scientist
  brian: 'nPczCjzI2devNBz1zQrb',  // The Engineer
  amy: 'yVdudGMGLMywTF0cxVIw',    // The Naturalist
  brady: 'eVbXsk380msCd98VvvmQ',  // The City Planner
  bella: 'hpp4J3VqNfWAUOO0d1Us'   // The Climate Scientist
};
const TTS_MODEL = process.env.YLE_TTS_MODEL || 'eleven_turbo_v2_5';

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, key: !!process.env.ELEVENLABS_API_KEY, voices: Object.keys(VOICES) });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  if (!process.env.ELEVENLABS_API_KEY) return res.status(500).json({ error: 'Missing ELEVENLABS_API_KEY' });
  if (await overLimit(req, 'voice')) return res.status(429).json({ error: 'Voice limit reached for today.' });

  const body = readBody(req);
  const text = String(body.text || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 2400);
  if (!text) return res.status(400).json({ error: 'No text' });
  const voiceId = VOICES[String(body.voice || '').toLowerCase()] || VOICES.bill;

  try {
    const r = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + voiceId + '?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: TTS_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75 } })
    });
    if (!r.ok) { const t = await r.text(); return res.status(502).json({ error: 'Voice error', detail: t.slice(0, 200) }); }
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(500).json({ error: 'Voice error' });
  }
};
