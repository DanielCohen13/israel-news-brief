// The source list. Every connected source gets exactly the same base weight in ranking:
// no outlet is boosted or penalised for its politics. Adding a source = adding an entry here.
// All access is through public RSS feeds that the outlets publish for readers and aggregators.

export const SOURCES = [
  {
    id: 'ynet', name: 'ynet', lang: 'he', verified: true,
    feeds: [
      'https://www.ynet.co.il/Integration/StoryRss2.xml', // main news
      'https://www.ynet.co.il/Integration/StoryRss1854.xml', // flashes
      'https://www.ynet.co.il/Integration/StoryRss6.xml', // economy
      'https://www.ynet.co.il/Integration/StoryRss1208.xml', // health
    ],
  },
  { id: 'haaretz', name: 'הארץ', lang: 'he', verified: true, feeds: ['https://www.haaretz.co.il/srv/htz---all-articles'] },
  { id: 'israelhayom', name: 'ישראל היום', lang: 'he', verified: true, feeds: ['https://www.israelhayom.co.il/rss.xml'] },
  { id: 'maariv', name: 'מעריב', lang: 'he', verified: true, feeds: ['https://www.maariv.co.il/rss/rsschadashot'] },
  { id: 'globes', name: 'גלובס', lang: 'he', verified: true,
    feeds: ['https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=9917'] },
  { id: 'themarker', name: 'TheMarker', lang: 'he', verified: false, feeds: ['https://www.themarker.com/srv/tm-all-articles'] },
  { id: 'srugim', name: 'סרוגים', lang: 'he', verified: false, feeds: ['https://www.srugim.co.il/feed'] },
  { id: 'davar', name: 'דבר', lang: 'he', verified: false, feeds: ['https://www.davar1.co.il/feed/'] },
  { id: 'moh', name: 'משרד הבריאות', lang: 'he', verified: true, official: true,
    feeds: ['https://www.gov.il/he/api/NewsApi/rss/104cb0f4-d65a-4692-b590-94af928c19c0'] },
];

// Sources that were requested but have no legal machine-readable feed today.
export const NOT_CONNECTED = [
  { id: 'n12', name: 'N12', reason: 'הוסר לבקשתך: הפיד שלו בלי משפט פתיחה, אז השורות יוצאות בסגנון כותרת.' },
  { id: 'walla', name: 'וואלה', reason: 'הוסר לבקשתך: הפיד שלו בלי משפט פתיחה, אז השורות יוצאות בסגנון כותרת.' },
  { id: 'kan', name: 'כאן חדשות', reason: 'אין פיד RSS ציבורי. הדרך היחידה היא גירוד האתר, וזה לא מותר.' },
  { id: 'calcalist', name: 'כלכליסט', reason: 'פידי ה-RSS של כלכליסט הפסיקו להתעדכן בתחילת 2026.' },
  { id: 'reuters', name: 'Reuters', reason: 'אין פיד RSS רשמי ציבורי. גישה דורשת חוזה מסחרי.' },
  { id: 'ap', name: 'AP', reason: 'אין פיד RSS רשמי ציבורי. גישה דורשת חוזה מסחרי.' },
];
