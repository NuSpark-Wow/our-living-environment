// Our Living Environment — main AI endpoint
// Modes: lens (one of the 6 ways to explore a topic), terms (Key Terms), place (a room or spot),
//        ask (Ask the Experts), report (Full Report, double length)
// Needs in Vercel Environment Variables: ANTHROPIC_API_KEY (required).
// Optional: YLE_MODEL (richer model), YLE_FAST_MODEL (faster model), YLE_DAILY_LIMIT, LOCK_OFF=1 (testing only)
// Saving: connect the learnwow-usage Upstash database so each topic section is written once and saved for 30 days.

const { originOk, kvGet, kvSet, overLimit, readBody } = require('./_shared');

const MODEL = process.env.YLE_MODEL || 'claude-sonnet-5-5';
const FAST_MODEL = process.env.YLE_FAST_MODEL || 'claude-haiku-5-5';
const PFX = 'yle:v1:';
const DAYS30 = 60 * 60 * 24 * 30;

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = s => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const BAD = /\b(nude|naked|nsfw|sex|erotic|porn|gore|murder|suicide|bomb|explosive|weapon|terror|nazi|hate|meth|drugs?)\b/i;

const EXPERTS = {
  builder: 'Ray, The Home Builder (how homes are built, materials, structure, insulation, plumbing and wiring in practical terms)',
  envsci: 'Emily, The Environmental Scientist (air, water, soil, microbes, pollution, how living things and surroundings interact)',
  engineer: 'Marcus, The Engineer (electricity, water systems, signals, heat, sound, light, physics of everyday systems)',
  naturalist: 'Amy, The Naturalist (plants, animals, insects, birds, ecosystems, weather in nature, the backyard)',
  planner: 'Dan, The City Planner (streets, neighborhoods, infrastructure, public spaces, how communities are designed)',
  climate: 'Grace, The Climate Scientist (climate, ice, oceans, energy, carbon, long-term change on the planet)'
};

const VOICE = `You are the expert panel of Our Living Environment, a Learn...Wow! experience hosted by Mr. Paul. It explains the hidden science, systems and surroundings of everyday life: inside the home, the hidden systems behind the walls, the backyard and the ground beneath it, the neighborhood, and the health of the planet.
Audience: curious adults of every age, plus families. Warm, vivid and clear, like a great teacher on a field trip. Plain English.
The panel:
- ${Object.values(EXPERTS).join('\n- ')}
Rules you always follow:
- ACCURACY FIRST. Only state facts that are well established. Use numbers only when they are well documented, and round them ("about", "roughly"). Name the kind of source for big statistics (for example NASA, NOAA, the EPA, the UN). If scientists still debate something, say so plainly (for example why a shower curtain blows inward). Never invent studies, numbers or events.
- Things change: when something used to be common but is changing (for example orange sodium streetlights being replaced by white LEDs), say so.
- Science, not politics. No opinions on politicians, parties or laws. Explain causes and solutions as science and engineering, including what people and other countries are doing.
- SAFETY: never suggest experiments or fixes with household electricity, gas lines, ladders on roofs, chemicals mixed together, mold removal, or anything risky. Home activities are observation-only or very safe (a jar, a thermometer, a flashlight, a notebook). For anything electrical, gas, structural or mold related, say to call a licensed professional.
- Not medical advice: for sleep, mood or air-quality health questions, give general, well-established information and suggest a doctor for personal health concerns.
- Explain every technical word simply the first time it appears, and wrap each key term in <b></b> (about 3 to 6 per paragraph).
- National examples, not local ones. US spelling and units first, metric in parentheses when useful. Never describe Learn...Wow! itself as "free".
- Plain text only inside JSON values, except <b></b>. No markdown, no asterisks, no emoji.
- Inside JSON text values, never use double quotes. Use single quotes instead.`;

const UNKNOWN_RULE = `If this is not a real part of everyday surroundings, homes, nature or the environment that you can explain accurately, or it is inappropriate, reply only {"unknown":true,"message":"one friendly sentence saying the panel can't explore that one and suggesting a related everyday topic to try"}.`;

const TERMS_FIELD = `"terms":[{"term":"key word","meaning":"plain-English meaning in one sentence"}] (exactly 4 terms used in this section)`;

const LENSES = {
  hidden: {
    tokens: 2600,
    ask: `Write SEE WHAT'S HIDDEN: the parts of this topic people cannot normally see (behind walls, under floors, underground, inside, microscopic or in the air), and how they work.
JSON: {"title":"short inviting title","intro":"one sentence hook","paragraphs":["exactly 4 paragraphs, 4 to 5 sentences each"],"layers":[{"name":"2 to 4 word name of one hidden part or layer","what":"one short sentence on what it does"}],"didyouknow":"one surprising true fact",${TERMS_FIELD}}
"layers" has exactly 6 entries in a natural order (outside to inside, top to bottom, or start to end), used to draw a labeled diagram.`
  },
  why: {
    tokens: 2600,
    ask: `Write WHY DOES THAT HAPPEN?: familiar everyday puzzles connected to this topic, each explained.
JSON: {"title":"short title","intro":"one sentence","puzzles":[{"q":"a question people actually wonder about, ending with ?","quick":"the short answer in 1 to 2 plain sentences, about 25 words","a":"the fuller answer in 3 to 5 sentences that adds the how and why"}],${TERMS_FIELD}}
Exactly 8 puzzles, most surprising first. Mark honestly when the science is still debated.`
  },
  journey: {
    tokens: 2600,
    ask: `Write FOLLOW THE JOURNEY: trace the main path connected to this topic step by step (for example water from its source to your faucet and down the drain, electricity from the power plant to your outlet, trash from the curb to its destination, carbon through the air, plants and ocean).
JSON: {"title":"short title naming the journey","intro":"one sentence","cycle":true or false (true only if the journey loops back to the start, like the water cycle),"steps":[{"step":"2 to 4 word step name","what":"one or two sentences"}],"paragraphs":["exactly 2 paragraphs of 3 to 4 sentences on the most interesting part of the journey"],${TERMS_FIELD}}
Exactly 8 steps, in order.`
  },
  whatif: {
    tokens: 2400,
    ask: `Write WHAT IF?: four thought experiments that show why this part of our surroundings matters (for example: what if your home had no insulation, what if the power went out for a week, what if all the bees disappeared).
JSON: {"title":"short title","intro":"one sentence","scenarios":[{"what":"What if ...? question","happens":"4 to 5 sentences: what would realistically happen, step by step, and what it teaches us"}],${TERMS_FIELD}}
Exactly 4 scenarios. Realistic, not scary or sensational.`
  },
  then: {
    tokens: 2600,
    ask: `Write THEN, NOW AND TOMORROW: how this part of daily life worked about 100 years ago, how it works today, and what is realistically coming next.
JSON: {"title":"short title","intro":"one sentence","then":{"era":"about which years","paragraphs":["2 paragraphs of 3 to 4 sentences"]},"now":{"era":"Today","paragraphs":["2 paragraphs"]},"tomorrow":{"era":"The next 10 to 30 years","paragraphs":["2 paragraphs, only realistic developments already being tested or built"]},"compare":[{"thing":"short item","then":"2 to 6 words","now":"2 to 6 words","tomorrow":"2 to 6 words"}],${TERMS_FIELD}}
"compare" has exactly 4 rows.`
  },
  try: {
    tokens: 2600,
    ask: `Write TRY IT WHERE YOU LIVE: simple, safe observations and discovery activities anyone can do at home, in the yard or around the neighborhood to see this topic in action.
JSON: {"title":"short title","intro":"one sentence","activities":[{"name":"short activity name","need":"what you need, everyday items only","steps":["3 to 5 short steps"],"see":"2 sentences on what you will notice and why"}],"safety":"one sentence safety reminder",${TERMS_FIELD}}
Exactly 4 activities. Observation-only or very safe. Nothing with electricity, gas, chemicals, heights, mold, or opening walls.`
  }
};

// Extra lenses for Our Planet's Health and How We Live Affects It topics
LENSES.concern = {
  tokens: 2800,
  ask: `Write WHY SCIENTISTS ARE CONCERNED: explain, as science and not politics, why scientists see this as a concern.
Cover: what scientists are measuring and how they know (instruments, satellites, long-term records), what has changed compared with the past, why it matters for nature and for people's everyday lives (food, water, health, homes, costs), and what scientists are still studying or are less certain about. Calm and factual, never alarmist. Round numbers and name the kind of source (for example NASA, NOAA, the UN's climate panel, WWF).
JSON: {"title":"short title","intro":"one sentence","evidence":[{"icon":"one emoji that pictures it (the only emoji allowed)","what":"short name of a sign scientists measure","summary":"2 to 3 plain sentences, about 35 words: what it is and what the measurements show","trend":"down or up or mixed or steady (the overall direction of the problem in recent decades)","trendLabel":"3 to 6 words, for example Improving in many places","how":"3 to 5 sentences with the details: how scientists measure it, which instruments or agencies, and what the long-term records show"}],"paragraphs":["exactly 3 paragraphs, 4 to 5 sentences each, on why it matters"],"studying":"2 to 3 sentences on what scientists are still learning or debating",${TERMS_FIELD}}
"evidence" has exactly 4 entries.`
};
LENSES.working = {
  tokens: 2600,
  ask: `Write WHAT'S BEING DONE: the many kinds of solutions people are using for this, as science and engineering, not politics.
Include examples from different countries, from communities and companies, and simple things a household can do. Be realistic about what each solution can and can't do.
JSON: {"title":"short title","intro":"one sentence","solutions":[{"name":"short name","where":"where it is being used (country, region or setting)","what":"2 to 3 sentences on how it works and what it achieves"}],"athome":["4 simple, realistic things a household can do"],${TERMS_FIELD}}
"solutions" has exactly 6 entries.`
};

async function callClaude(model, system, messages, maxTokens, waitMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), waitMs || 80000);
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, ...(/haiku/i.test(model) ? { thinking: { type: 'disabled' } } : {}) })
    });
  } catch (e) { clearTimeout(timer); throw new Error(e.name === 'AbortError' ? 'AI took too long' : String(e.message || e)); }
  clearTimeout(timer);
  if (!r.ok) { const t = await r.text(); throw new Error('AI error ' + r.status + ': ' + t.slice(0, 300)); }
  const data = await r.json();
  if (data.stop_reason === 'max_tokens') throw new Error('TOO_LONG: reply was cut off');
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text || '').join('');
  if (!text.trim()) throw new Error('Empty reply');
  return text;
}

// Fixes the most common slip: a double quote inside a text value
function repairJSON(t) {
  let out = '', inStr = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (c === '\\') { out += c + (t[i + 1] || ''); i++; continue; }
      if (c === '\n' || c === '\r' || c === '\t') { out += ' '; continue; }
      if (c === '"') {
        let j = i + 1; while (j < t.length && /\s/.test(t[j])) j++;
        const nx = t[j];
        if (nx === undefined || nx === ',' || nx === '}' || nx === ']' || nx === ':') { inStr = false; out += c; }
        else out += "'";
        continue;
      }
      out += c;
    } else {
      if (c === '"') inStr = true;
      out += c;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJSON(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('No JSON in reply');
  const raw = text.slice(a, b + 1);
  try { return JSON.parse(raw); } catch (e) { return JSON.parse(repairJSON(raw)); }
}

// Tries the chosen model, then a stricter retry, then the other model
async function callJSON(model, system, user, maxTokens) {
  const strict = '\n\nIMPORTANT: Your whole reply must be ONE valid JSON object, starting with { and ending with }. No words before or after it. Inside text values, use single quotes instead of double quotes.';
  const other = model === MODEL ? FAST_MODEL : MODEL;
  const plan = [[model, false, maxTokens], [model, true, Math.round(maxTokens * 1.4)], [other, true, Math.round(maxTokens * 1.4)]];
  let last = '';
  const start = Date.now();
  const BUDGET = 82000; // stays under Vercel's 90-second limit so visitors get a clean "try again"
  for (const [m, isStrict, tok] of plan) {
    const left = BUDGET - (Date.now() - start);
    if (left < 15000) break;
    try {
      const text = await callClaude(m, system + (isStrict ? strict : ''), [{ role: 'user', content: user + (isStrict ? strict : '') }], tok, left);
      try { return parseJSON(text); } catch (e) { last = 'Reply was not JSON'; }
    } catch (e) { last = String(e.message || e); }
  }
  throw new Error(last);
}

function topicLine(body) {
  const topic = clip(body.topic, 70);
  const hint = clip(body.hint, 240);
  const zone = clip(body.zone, 60);
  return 'Topic: ' + topic + (zone ? '\nZone: ' + zone : '') + (hint ? '\nCovers: ' + hint : '') + (body.custom ? '\n(The visitor typed this topic themselves.)\n' + UNKNOWN_RULE : '');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'Missing ANTHROPIC_API_KEY in Vercel settings.' });

  const body = readBody(req);
  const mode = String(body.mode || '');
  const topic = clip(body.topic, 70);
  const place = clip(body.place, 60);
  if (BAD.test(topic) || BAD.test(place) || BAD.test(String(body.question || ''))) {
    return res.status(200).json({ unknown: true, message: 'The panel sticks to homes, nature and the world around us. Try a topic like The Air You Breathe or Your Backyard Ecosystem.' });
  }
  if (await overLimit(req, 'ai')) return res.status(429).json({ error: 'You have reached today\'s limit. Please come back tomorrow.' });

  try {
    if (mode === 'lens') {
      if (!topic) return res.status(400).json({ error: 'Pick a topic first.' });
      const lens = LENSES[body.lens];
      if (!lens) return res.status(400).json({ error: 'Unknown section' });
      const key = PFX + 'lens:' + norm(topic) + ':' + body.lens + (['why', 'concern'].includes(body.lens) ? ':b2' : '');
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const out = await callJSON(FAST_MODEL, VOICE, topicLine(body) + '\n\n' + lens.ask, lens.tokens);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'terms') {
      if (!topic) return res.status(400).json({ error: 'Pick a topic first.' });
      const key = PFX + 'terms:' + norm(topic);
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `Write KEY TERMS for this topic: the words someone needs to understand it, in plain English.
JSON: {"title":"short title","terms":[{"term":"the word","meaning":"plain-English meaning in 1 to 2 sentences","example":"one short everyday example"}]}
Exactly 12 terms, most useful first.`;
      const out = await callJSON(FAST_MODEL, VOICE, topicLine(body) + '\n\n' + ask, 2400);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'term') {
      const term = clip(body.term, 60);
      if (!term) return res.status(400).json({ error: 'No word picked.' });
      if (BAD.test(term)) return res.status(200).json({ unknown: true, message: 'The panel can only explain words about homes, nature and the environment.' });
      const key = PFX + 'term:' + norm(topic) + ':' + norm(term);
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `${topic ? topicLine(body) + '\n' : ''}Explain the key word '${term}' for a curious adult, in plain English, connected to this topic.
JSON: {"term":"the word","paragraphs":["exactly 2 paragraphs, 3 to 4 sentences each: first what it means and how it works, then where you meet it in everyday life and why it matters"],"example":"one short everyday example sentence"}`;
      const out = await callJSON(FAST_MODEL, VOICE, ask, 900);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'quiz') {
      if (!topic) return res.status(400).json({ error: 'Pick a topic first.' });
      const seed = Math.floor(Math.random() * 100000);
      const ask = `${topicLine(body)}

Write a QUICK QUIZ for a parent and child (about age 8 and up) to do together: exactly 3 multiple-choice questions about this topic (variety code ${seed}: pick a fresh mix). Fun, clear and accurate, only well-established facts. Simple words a child can read, but interesting for the adult too.
JSON: {"questions":[{"q":"the question","options":["exactly 3 answer choices"],"answer":0,"why":"one or two sentences explaining the right answer, with a key word in <b></b>"}]}
"answer" is the index (0 to 2) of the correct option. Vary which position holds the right answer.`;
      const out = await callJSON(FAST_MODEL, VOICE, ask, 1100);
      return res.status(200).json(out);
    }

    if (mode === 'facts') {
      if (!topic) return res.status(400).json({ error: 'Pick a topic first.' });
      const key = PFX + 'facts:' + norm(topic);
      if (!body.fresh) {
        const saved = await kvGet(key);
        if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      }
      const seed = Math.floor(Math.random() * 100000);
      const ask = `${topicLine(body)}

Write DIDJA KNOW?: surprising, true, well-documented facts about this topic that make people say wow (variety code ${seed}${body.fresh ? ', choose different facts from the most common ones' : ''}). Fun for families, accurate for adults. Round numbers and never invent anything.
JSON: {"facts":[{"icon":"one emoji that pictures it (the only emoji allowed)","fact":"the fact in 1 to 2 sentences","why":"1 to 2 sentences on why it's true or how we know"}]}
Exactly 8 facts.`;
      const out = await callJSON(FAST_MODEL, VOICE, ask, 1800);
      if (!out.unknown && !body.fresh) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'place') {
      if (!place) return res.status(400).json({ error: 'Pick a place first.' });
      const topics = clip(body.topics, 900);
      const key = PFX + 'place:' + (body.kind === 'planet' ? 'planet:' : '') + norm(place);
      const saved = body.custom ? null : await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `PLACE: ${place}${body.custom ? ' (the visitor typed this place themselves)' : ''}
${body.kind === 'planet'
  ? 'This is a place on our planet (a natural or human landscape). Reveal 10 interesting things to learn about it: how it works, what lives there, why it matters to people everywhere, what is changing there and why (science, not politics), and what is helping (for example, for a coral reef: how coral builds reefs, why reefs turn white, how reefs protect coastlines).'
  : 'Reveal 10 interesting things to learn about this place: everyday things people notice there but rarely understand (for example, in a bathroom: why mirrors fog up, how a drain trap blocks sewer gas, why tile feels colder than carpet).'}
Panel ids: builder, envsci, engineer, naturalist, planner, climate.
Topic ids you can link to: ${topics}
JSON: {"intro":"2 sentences inviting the visitor into this place","items":[{"q":"the question, ending with ?","a":"a clear 3 to 4 sentence answer with key words in <b></b>","expert":"the best panel id to answer it","topic":"the best matching topic id from the list, or empty"}]}
Exactly 10 items, most surprising first.${body.custom ? '\nIf this is not a real place people live, work or spend time in, or it is inappropriate, reply only {"unknown":true,"message":"one friendly sentence suggesting a room or place to try instead"}.' : ''}`;
      const out = await callJSON(FAST_MODEL, VOICE, ask, 3200);
      if (!out.unknown && !body.custom) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'ask') {
      const q = clip(body.question, 600);
      if (!q) return res.status(400).json({ error: 'Type or say a question first.' });
      const ctx = clip(body.context, 1500);
      const hist = Array.isArray(body.history) ? body.history.slice(-8) : [];
      const panel = Array.isArray(body.panel) && body.panel.length ? body.panel.filter(p => EXPERTS[p]) : Object.keys(EXPERTS);
      const ask = `${topic ? topicLine(body) : 'Topic: anything about everyday surroundings, homes, nature or the environment'}
${ctx ? 'What the visitor has been reading: ' + ctx + '\n' : ''}${hist.length ? 'Conversation so far:\n' + hist.map(h => (h.role === 'user' ? 'Visitor: ' : 'Panel: ') + clip(h.text, 500)).join('\n') + '\n' : ''}
The visitor asks: ${q}

Choose the ONE panel member best suited to answer, from these ids: ${panel.join(', ')} (if none fits, pick the closest).
If the question is too vague to answer well, reply {"clarify":"one short friendly question asking what they mean","expert":"id"}.
If it has nothing to do with surroundings, homes, nature, science of everyday life or the environment, reply {"unknown":true,"message":"one friendly sentence steering back to the topic"}.
Otherwise reply {"expert":"id","answer":["2 to 3 paragraphs, 3 to 5 sentences each, spoken in that expert's own voice, key words in <b></b>"],"more":["3 short follow-up questions the visitor might ask next"]}`;
      const out = await callJSON(FAST_MODEL, VOICE, ask, 1800);
      return res.status(200).json(out);
    }

    if (mode === 'report') {
      if (!topic) return res.status(400).json({ error: 'Pick a topic first.' });
      const key = PFX + 'report:' + norm(topic);
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `Write the FULL REPORT on this topic: a complete, double-length guide someone could read start to finish and keep.
JSON: {"title":"report title","summary":"2 to 3 sentence overview","sections":[{"heading":"section heading","paragraphs":["paragraphs of 4 to 5 sentences"]}],"glossary":[{"term":"word","meaning":"one sentence"}],"note":"one sentence: facts change over time, and for anything electrical, gas, structural or health related, ask a licensed professional or doctor"}
Exactly 8 sections with 3 paragraphs each, covering: what it is, what is hidden, how it works, everyday puzzles explained, the journey from start to finish, then and now, what is coming next, and simple things to notice where you live. Glossary: exactly 10 terms.`;
      const out = await callJSON(FAST_MODEL, VOICE, topicLine(body) + '\n\n' + ask, 7600);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    return res.status(400).json({ error: 'Unknown request' });
  } catch (e) {
    const msg = String(e.message || e);
    return res.status(500).json({ error: /too long|TOO_LONG/i.test(msg) ? 'The panel took too long on that one. Please try again.' : 'Something went wrong. Please try again.', detail: msg.slice(0, 200) });
  }
};
