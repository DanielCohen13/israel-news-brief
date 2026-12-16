// Neutrality guard: the word lists that drive classification and ranking may not contain
// names of parties, politicians or political camps. Add any new name to BANNED if needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SOURCES } from '../collector/sources.js';

const BANNED = [
  // parties and blocs
  'ליכוד', 'יש עתיד', 'המחנה הממלכתי', 'ש"ס', 'יהדות התורה', 'הציונות הדתית', 'עוצמה יהודית', 'ישראל ביתנו',
  'העבודה', 'מרצ', 'הדמוקרטים', 'רע"ם', 'חד"ש', 'תע"ל', 'בל"ד', 'הימין', 'השמאל', 'ימין', 'שמאל', 'קואליציית',
  'likud', 'yesh atid', 'shas', 'labor party', 'meretz', 'right-wing', 'left-wing',
  // politicians who appear in the news at the time of writing
  'נתניהו', 'לפיד', 'גנץ', 'בנט', 'ליברמן', 'איזנקוט', 'סמוטריץ', 'בן גביר', 'דרעי', 'גולדקנופף', 'גולן', 'עודה',
  'טיבי', 'עבאס', 'כ"ץ', 'לוין', 'טראמפ', 'ביידן', 'netanyahu', 'lapid', 'gantz', 'bennett', 'eisenkot', 'trump',
  'biden', 'smotrich', 'ben gvir', 'ביביסטים', 'ביבי',
];

// Words that contain a banned name but are not political ("שוק העבודה" = the labour market).
const ALLOWED = ['שוק העבודה', 'ועד העובדים', 'ועדי העובדים'];

test('lexicon contains no party or politician names', async () => {
  const lex = await import('../collector/lexicon.js');
  const terms = [];
  const walk = (v) => {
    if (typeof v === 'string') terms.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object' && !(v instanceof RegExp)) Object.values(v).forEach(walk);
  };
  walk({ ...lex });
  assert.ok(terms.length > 400, 'lexicon was read');
  for (const t of terms) {
    if (ALLOWED.includes(t)) continue;
    const lt = t.toLowerCase();
    for (const name of BANNED) {
      const n = name.toLowerCase();
      const hit = lt === n || (n.length > 3 && lt.includes(n));
      assert.ok(!hit, `lexicon term "${t}" contains the political name "${name}"`);
    }
  }
});

test('every source has the same standing: no per-source weight or bias field', () => {
  for (const s of SOURCES) {
    for (const k of Object.keys(s)) {
      assert.ok(['id', 'name', 'lang', 'verified', 'feeds', 'international', 'official'].includes(k), `unexpected field ${k} on ${s.id}`);
    }
  }
});

test('ranking code does not branch on outlet ids', async () => {
  const rank = await readFile(new URL('../collector/rank.js', import.meta.url), 'utf8');
  for (const s of SOURCES) assert.ok(!new RegExp(`['"]${s.id}['"]`).test(rank), `rank.js mentions source ${s.id}`);
});
