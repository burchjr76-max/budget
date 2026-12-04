/**
 * My Budget: the part that runs inside your Google account.
 *
 * Your data is saved in the tabs of the Google Sheet this script is attached to.
 * TD purchase alert emails are read (read-only) from this account's Gmail.
 * The screens are hosted on GitHub Pages and talk to this script over HTTPS.
 * Nothing is shown or changed without your app password.
 */

// ---------------------------------------------------------------------------
// Opening the app
// ---------------------------------------------------------------------------
function doGet() {
  return ContentService.createTextOutput('My Budget data server is running. Open your app from its GitHub Pages address.');
}

/** Every request from the app arrives here as {path, body, token}. */
function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handle_(String(req.path || ''), req.body || {}, String(req.token || ''));
  } catch (err) {
    out = { error: friendly(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------
// App password. The hash, the setup code and login sessions are kept in Script
// Properties (not in the Sheet).
// ---------------------------------------------------------------------------
const SESSION_DAYS = 60, MAX_FAILS = 5, LOCK_MINUTES = 15, HASH_ROUNDS = 3000;
const props_ = () => PropertiesService.getScriptProperties();
function hex_(bytes) { return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function hashPassword_(pw, salt) {
  let h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw, Utilities.Charset.UTF_8);
  for (let i = 0; i < HASH_ROUNDS; i++)
    h = Utilities.computeHmacSha256Signature(h, Utilities.newBlob(salt + pw).getBytes());
  return hex_(h);
}
function randomToken_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }
function sameText_(a, b) { // compare without leaking timing
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function sessionKey_(token) { return 'sess_' + sha1(token); }
function checkLockout_(p) {
  const until = Number(p.getProperty('fail_until') || 0);
  if (until > Date.now()) throw UserError('Too many wrong tries. Wait ' + Math.ceil((until - Date.now()) / 60000) + ' minute(s) and try again.');
}
function failed_(p, msg) {
  const n = Number(p.getProperty('fail_count') || 0) + 1;
  if (n >= MAX_FAILS) { p.setProperty('fail_until', String(Date.now() + LOCK_MINUTES * 60000)); p.setProperty('fail_count', '0'); }
  else p.setProperty('fail_count', String(n));
  Utilities.sleep(1000);
  throw UserError(msg);
}
function newSession_(p) {
  const now = Date.now(), all = p.getProperties();
  for (const k in all) if (k.indexOf('sess_') === 0 && Number(all[k]) < now) p.deleteProperty(k);
  const token = randomToken_();
  p.setProperty(sessionKey_(token), String(now + SESSION_DAYS * 864e5));
  p.deleteProperty('fail_count');
  return token;
}
function clearSessions_(p) {
  const all = p.getProperties();
  for (const k in all) if (k.indexOf('sess_') === 0) p.deleteProperty(k);
}
function validPassword_(pw) {
  if (String(pw || '').length < 10) throw UserError('Use at least 10 characters for your password.');
  return String(pw);
}

function handle_(path, body, token) {
  const p = props_();
  const hasPassword = !!p.getProperty('pw_hash');
  if (path === '/api/status') return { result: { password_set: hasPassword } };
  if (path === '/api/first_password') {
    if (hasPassword) throw UserError('A password is already set. Log in instead.');
    checkLockout_(p);
    const code = p.getProperty('setup_code');
    if (!code) throw UserError('Run the "setup" function in the Apps Script editor first. It shows your setup code.');
    if (!sameText_(String(body.code || '').trim().toUpperCase(), code)) failed_(p, "That setup code isn't right. It's shown in the Apps Script editor when you run setup.");
    const salt = randomToken_();
    p.setProperty('pw_salt', salt);
    p.setProperty('pw_hash', hashPassword_(validPassword_(body.password), salt));
    p.deleteProperty('setup_code');
    return { result: { token: newSession_(p) } };
  }
  if (path === '/api/login') {
    if (!hasPassword) throw UserError('No password yet. Reload the page to set one.');
    checkLockout_(p);
    if (!sameText_(hashPassword_(String(body.password || ''), p.getProperty('pw_salt')), p.getProperty('pw_hash'))) failed_(p, 'Wrong password.');
    return { result: { token: newSession_(p) } };
  }
  // Everything else needs a valid login.
  const exp = token ? Number(p.getProperty(sessionKey_(token)) || 0) : 0;
  if (!hasPassword || exp < Date.now()) return { error: 'LOGIN' };
  if (path === '/api/logout') {
    if (body.everywhere) clearSessions_(p); else p.deleteProperty(sessionKey_(token));
    return { result: { ok: true } };
  }
  if (path === '/api/password') {
    if (!sameText_(hashPassword_(String(body.current || ''), p.getProperty('pw_salt')), p.getProperty('pw_hash'))) failed_(p, 'Your current password is wrong.');
    const salt = randomToken_();
    p.setProperty('pw_salt', salt);
    p.setProperty('pw_hash', hashPassword_(validPassword_(body.new), salt));
    clearSessions_(p);
    return { result: { token: newSession_(p) } };
  }
  try { return runAction_(path, body); }
  catch (e) { return { error: e.message }; }
}

// ---------------------------------------------------------------------------
// Storage: one sheet tab per table. Every cell is plain text so Sheets never
// changes dates or numbers on its own.
// ---------------------------------------------------------------------------
const TABLES = {
  Transactions: ['id', 'date', 'description', 'amount', 'is_credit', 'category', 'category_locked', 'source', 'account',
    'import_key', 'email_id', 'matched', 'note', 'created_at'],
  Categories: ['name', 'kind', 'goal', 'goal_period', 'keywords', 'sort'],
  Rules: ['merchant_key', 'category'],
  Income: ['id', 'effective_date', 'amount', 'frequency'],
  Settings: ['key', 'value'],
  Emails: ['msg_id', 'received', 'subject', 'status', 'snippet', 'txn_id'],
};
const NUMERIC = { id: 1, amount: 1, is_credit: 1, category_locked: 1, matched: 1, sort: 1, txn_id: 1 };

const DEFAULT_CATEGORIES = [
  ['Groceries', 'expense', 'SOBEYS, LOBLAWS, SUPERSTORE, NO FRILLS, FOODLAND, COSTCO, SAVE ON FOODS, METRO, FOOD BASICS, ' +
    'FRESHCO, ZEHRS, IGA, WHOLE FOODS, SAFEWAY, BULK BARN'],
  ['Eating Out', 'expense', 'TIM HORTONS, MCDONALD, STARBUCKS, SUBWAY, PIZZA, PIZZERIA, A&W, WENDY, BURGER KING, KFC, DOORDASH, ' +
    'SKIPTHEDISHES, SKIP THE DISHES, UBER EATS, RESTAURANT, PUB, CAFE, DAIRY QUEEN, HARVEY, MARY BROWN, BOSTON PIZZA, SWISS CHALET'],
  ['Gas', 'expense', 'SHELL, ESSO, PETRO, IRVING, ULTRAMAR, HUSKY, PIONEER, CIRCLE K, MOBIL, CHEVRON, SUNOCO, FAS GAS, ON THE RUN'],
  ['Subscriptions', 'expense', 'NETFLIX, SPOTIFY, DISNEY, APPLE.COM, PRIME VIDEO, AMAZON PRIME, CRAVE, YOUTUBE, GOOGLE, ' +
    'PATREON, XBOX, PLAYSTATION, PARAMOUNT, AUDIBLE, OPENAI, ADOBE'],
  ['Boat/Motor Parts', 'expense', 'MARINE, BOAT, OUTBOARD, YAMAHA, MERCURY, EVINRUDE, BRP, MARINA, WEST MARINE'],
  ['Bills & Utilities', 'expense', 'BELL, ROGERS, TELUS, FIDO, KOODO, VIRGIN, FREEDOM MOBILE, HYDRO, NS POWER, ENBRIDGE, ' +
    'INSURANCE, EASTLINK, SHAW, COGECO'],
  ['Shopping', 'expense', 'AMAZON, AMZN, WALMART, WAL-MART, CANADIAN TIRE, DOLLARAMA, HOME DEPOT, RONA, KENT, PRINCESS AUTO, ' +
    'BEST BUY, WINNERS, MARKS'],
  ['Other', 'expense', ''],
  ['Income', 'income', 'PAY, PAYROLL, PAY DEP, DIRECT DEP, SALARY'],
  ['Savings', 'savings', ''],
  ['Credit Card Payment', 'debt', 'TD VISA, VISA PAYMENT, PAYMENT - THANK YOU, PAYMENT THANK YOU, PAYMENT - THANK, MASTERCARD PAYMENT'],
  ['Transfers', 'ignore', 'TFR-TO, TFR-FR, E-TRANSFER, INTERAC E-TRF'],
  ['Uncategorized', 'expense', ''],
];
const KINDS = ['expense', 'income', 'savings', 'debt', 'ignore'];
const FREQS = ['weekly', 'biweekly', 'semimonthly', 'monthly'];
const INTERVALS = [5, 10, 15, 30];

/** A message that is safe and useful to show to the user. */
function UserError(msg) { const e = new Error(msg); e.user = true; return e; }

function openDb() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw UserError('This script must be made from inside a Google Sheet (Extensions → Apps Script).');
  const db = { ss: ss, t: {}, dirty: {}, tz: ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone() };
  if (!ss.getSheetByName('Categories')) {
    db.t.Categories = DEFAULT_CATEGORIES.map((c, i) => ({ name: c[0], kind: c[1], goal: null, goal_period: 'month',
      keywords: c[2], sort: c[0] === 'Uncategorized' ? 999 : i * 10 }));
    db.dirty.Categories = true;
  }
  return db;
}

function rowsFrom_(db, name, values) {
  const cols = TABLES[name], rows = [];
  for (const v of values) {
    if (!v || v.every(c => c === '' || c === null)) continue;
    const o = {};
    cols.forEach((c, i) => {
      let x = v[i] === undefined ? '' : v[i];
      if (x instanceof Date) x = Utilities.formatDate(x, db.tz, 'yyyy-MM-dd');
      if (NUMERIC[c]) x = (x === '' || x === null) ? 0 : Number(x);
      else if (c === 'goal') x = (x === '' || x === null) ? null : Number(x);
      else x = x === null ? '' : String(x);
      o[c] = x;
    });
    rows.push(o);
  }
  return rows;
}

function table(db, name) {
  if (db.t[name]) return db.t[name];
  const cols = TABLES[name];
  const sh = db.ss.getSheetByName(name);
  db.t[name] = sh && sh.getLastRow() > 1 ? rowsFrom_(db, name, sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).getValues()) : [];
  return db.t[name];
}

function save(db) {
  for (const name of Object.keys(db.dirty)) {
    const cols = TABLES[name], rows = db.t[name];
    let sh = db.ss.getSheetByName(name);
    if (!sh) sh = db.ss.insertSheet(name);
    const data = [cols].concat(rows.map(r => cols.map(c => r[c] === null || r[c] === undefined ? '' : String(r[c]))));
    sh.clearContents();
    const rng = sh.getRange(1, 1, data.length, cols.length);
    rng.setNumberFormat('@');
    rng.setValues(data);
    sh.setFrozenRows(1);
    // Remove the empty "Sheet1" a new spreadsheet starts with.
    const first = db.ss.getSheetByName('Sheet1');
    if (first && db.ss.getSheets().length > 1 && first.getLastRow() === 0) db.ss.deleteSheet(first);
  }
  db.dirty = {};
}

function settingsMap(db) {
  if (!db.settings) {
    db.settings = {};
    for (const r of table(db, 'Settings')) db.settings[r.key] = r.value;
  }
  return db.settings;
}
function getSetting(db, key, dflt) { const v = settingsMap(db)[key]; return v === undefined || v === '' ? dflt : v; }
function setSetting(db, key, value) {
  const s = settingsMap(db);
  s[key] = value === null || value === undefined ? '' : String(value);
  db.t.Settings = Object.keys(s).map(k => ({ key: k, value: s[k] }));
  db.dirty.Settings = true;
}
function nextId(db, name) {
  return table(db, name).reduce((m, r) => Math.max(m, r.id || 0), 0) + 1;
}
function todayStr(db) { return Utilities.formatDate(new Date(), db.tz, 'yyyy-MM-dd'); }
function nowStr(db) { return Utilities.formatDate(new Date(), db.tz, "yyyy-MM-dd'T'HH:mm:ss"); }
function addDaysStr(s, n) {
  const p = s.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.toISOString().slice(0, 10);
}
function dayDiff(a, b) { return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5); }

// ---------------------------------------------------------------------------
// Categorising
// ---------------------------------------------------------------------------
/** 'TIM HORTONS #1234 HALIFAX' -> 'TIM HORTONS HALIFAX'. Used to remember your category choices. */
function merchantKey(desc) {
  const s = String(desc || '').toUpperCase().replace(/[^A-Z0-9&' ]+/g, ' ');
  const words = s.split(/\s+/).filter(w => w && !/\d/.test(w));
  return words.slice(0, 3).join(' ') || String(desc || '').toUpperCase().trim();
}
function splitKeywords(text) {
  return String(text || '').split(/[,\n]/).map(k => k.trim().toUpperCase()).filter(Boolean);
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\\-\/]/g, '\\$&');

// Built-in store names, used after your own rules and keywords. Each entry lists the categories it
// can go to, best first; the first one you have is used (so deleting a category just skips it).
const BUILTIN = [
  [['Groceries'], 'SOBEY, LOBLAW, SUPERSTORE, NO FRILLS, NOFRILLS, FOODLAND, COSTCO, SAVE ON FOODS, SAVE-ON, METRO, FOOD BASICS, ' +
    'FRESHCO, ZEHRS, IGA, WHOLE FOODS, SAFEWAY, BULK BARN, GIANT TIGER, CO-OP, COOP, PROVIGO, MAXI, FORTINOS, VALU-MART, ' +
    'YOUR INDEPENDENT, INDEPENDENT GROCER, WALMART SUPERCENTER, FARM BOY, T&T, LONGOS, SUPERMARKET, GROCERY, GROCERIES, ' +
    'BUTCHER, MEAT, PRODUCE, FARMERS MARKET, BAKERY, SUPERSTORE, ATLANTIC SUPERSTORE, PETE\'S, LAWTON\'S FOOD, CAPE BRETON CO'],
  [['Eating Out'], 'TIM HORTON, TIMHORTON, MCDONALD, MCDONALDS, STARBUCKS, SUBWAY, PIZZA, PIZZERIA, A&W, A & W, WENDY, BURGER, KFC, ' +
    'DOORDASH, DOOR DASH, SKIPTHEDISHES, SKIP THE DISHES, UBER EATS, UBEREATS, UBER* EATS, RESTAURANT, PUB, CAFE, COFFEE, ' +
    'DAIRY QUEEN, HARVEY, MARY BROWN, SWISS CHALET, POPEYES, DOMINO, PIZZA HUT, LITTLE CAESARS, GREEK, SUSHI, GRILL, ' +
    'DINER, BISTRO, TAVERN, BAR & GRILL, KITCHEN, TACO, CHIPOTLE, FRESHII, BOOSTER JUICE, SECOND CUP, COWS, ' +
    'MONTANA, KELSEY, EAST SIDE MARIO, BOSTON PIZZA, JACK ASTOR, CHUCK E, DONAIR, SHAWARMA, FISH & CHIPS, TAKEOUT, ' +
    'FRIENDLY, BAKE, DUNKIN, COLD STONE, PANAGO, PIZZA DELIGHT, GREco, BEAVERTAILS, OSMOW, MUCHO BURRITO, BARBURRITO, ' +
    'CHICKEN, WINGS, SMOKE\'S POUTINERIE, ICE CREAM, DESSERT, EATERY, DELI'],
  [['Gas'], 'SHELL, ESSO, PETRO-CANADA, PETRO CANADA, PETROCAN, PETRO, IRVING, ULTRAMAR, HUSKY, PIONEER, CIRCLE K, MOBIL, ' +
    'CHEVRON, SUNOCO, FAS GAS, ON THE RUN, CO-OP GAS, GAS BAR, GASBAR, FUEL, MACEWEN, WILSONS, WILSON\'S GAS, OLCO, ESSO, COUCHE-TARD, ' +
    'NEEDS CONVENIENCE, GAS STATION, CANADIAN TIRE GAS, COSTCO GAS, COSTCO FUEL'],
  [['Subscriptions'], 'NETFLIX, SPOTIFY, DISNEY, DISNEYPLUS, DISNEY PLUS, APPLE.COM, APPLE COM, ITUNES, PRIME VIDEO, AMAZON PRIME, AMZN PRIME, ' +
    'PRIME MEMBER, CRAVE, YOUTUBE, GOOGLE, PATREON, XBOX, PLAYSTATION, PARAMOUNT, AUDIBLE, OPENAI, CHATGPT, ADOBE, ' +
    'MICROSOFT, MSFT, ICLOUD, DROPBOX, STEAM, NINTENDO, TWITCH, SIRIUS, SIRIUSXM, HBO, DAZN, TSN, SPORTSNET, ' +
    'SUBSCRIPTION, MEMBERSHIP, ONLYFANS, CLAUDE, ANTHROPIC, CANVA, DUOLINGO, CALM, HEADSPACE, PELOTON, GOODLIFE, GYM, ' +
    'FITNESS, PLANET FITNESS, ANYTIME FITNESS'],
  [['Boat/Motor Parts'], 'MARINE, BOAT, OUTBOARD, YAMAHA, MERCURY, EVINRUDE, BRP, MARINA, WEST MARINE, SEA-DOO, SEADOO, ' +
    'SUZUKI MARINE, HONDA MARINE, PROPELLER, BOATHOUSE, BOATING, MARINE SUPPLY, NAUTICAL, HARBOUR, YACHT, OUTBOARDS, ' +
    'POWERSPORTS, POWER SPORTS, SMALL ENGINE, MOTORSPORTS'],
  [['Bills & Utilities'], 'BELL, ROGERS, TELUS, FIDO, KOODO, VIRGIN, FREEDOM MOBILE, HYDRO, NS POWER, NOVA SCOTIA POWER, ' +
    'NB POWER, ENBRIDGE, HERITAGE GAS, INSURANCE, INS, EASTLINK, SHAW, COGECO, PUBLIC MOBILE, CHATR, LUCKY MOBILE, ' +
    'MUNICIPALITY, MUNICIPAL, PROPERTY TAX, WATER, HRM, HALIFAX WATER, RENT, MORTGAGE, CONDO, INTACT, AVIVA, ' +
    'DESJARDINS, WAWANESA, PORTAGE, BELAIR, ECONOMICAL, TD INSURANCE, COOPERATORS, CO-OPERATORS, SECURITY NATIONAL, ' +
    'BILL PAYMENT, BILL PMT, UTILITY, UTILITIES, STARLINK, SASKTEL, VIDEOTRON, ACCESS NOVA SCOTIA, SERVICE NOVA SCOTIA'],
  [['Bank Fees', 'Bills & Utilities', 'Other'], 'MONTHLY ACCOUNT FEE, ACCOUNT FEE, MONTHLY FEE, SERVICE CHARGE, SERV CHG, ' +
    'OVERDRAFT, OD INT, OD FEE, NSF, INTEREST CHARGE, PURCHASE INTEREST, ANNUAL FEE, CASH ADVANCE FEE, FOREIGN TRANSACTION, ' +
    'ATM FEE, NETWORK FEE, INTERAC FEE, ETRANSFER FEE, E-TFR FEE, TD FEE, PLAN FEE'],
  [['Health', 'Pharmacy', 'Shopping'], 'SHOPPERS DRUG, SHOPPERS, LAWTONS, LAWTON\'S, GUARDIAN, REXALL, JEAN COUTU, PHARMASAVE, ' +
    'PHARMACY, PHARMACIE, DRUG MART, DRUGSTORE, MEDICAL, CLINIC, DENTAL, DENTIST, OPTOMETR*, OPTICAL, PHYSIO*, CHIRO*, MASSAGE, ' +
    'HOSPITAL, VET, VETERINARY'],
  [['Car', 'Vehicle', 'Auto', 'Other'], 'AUTO PARTS, NAPA, PART SOURCE, PARTSOURCE, LORDCO, KAL TIRE, OK TIRE, MR LUBE, MIDAS, ' +
    'JIFFY LUBE, SPEEDY, CAR WASH, AUTOMOTIVE, AUTO SERVICE, TIRE SHOP, PARKING, IMPARK, PRECISE PARKLINK, HONK, ' +
    'REGISTRY OF MOTOR, ACCESS NS, TOLL, MACDONALD BRIDGE, HALIFAX HARBOUR BRIDGE, COBEQUID PASS'],
  [['Shopping'], 'AMAZON, AMZN, AMZ, WALMART, WAL-MART, CANADIAN TIRE, DOLLARAMA, DOLLAR TREE, HOME DEPOT, RONA, KENT, ' +
    'PRINCESS AUTO, BEST BUY, WINNERS, MARKS, MARK\'S, HOMESENSE, HOME HARDWARE, LOWE\'S, LOWES, IKEA, STAPLES, ' +
    'SPORT CHEK, SPORTCHEK, CABELA, BASS PRO, SAIL, TOYS, INDIGO, CHAPTERS, EBAY, ETSY, TEMU, SHEIN, ALIEXPRESS, ' +
    'PAYPAL, SHOPIFY, H&M, OLD NAVY, GAP, AMERICAN EAGLE, AEROPOSTALE, BOOTLEGGER, SPORTING LIFE, LULULEMON, ' +
    'FOOT LOCKER, SPORT, HARDWARE, LIQUIDATION, THE BAY, HUDSON, COSTCO WHOLESALE, MICHAELS, BED BATH, STRUCTUBE, ' +
    'LEON, BRICK, VISIONS, LONDON DRUGS, SEARS, GIANT TIGER, PET VALU, PETSMART, PETLAND, BMR, CASTLE, TSC, ' +
    'APPLE STORE, SAMSUNG, THE SOURCE, EB GAMES, GAMESTOP'],
  [['Alcohol & Cannabis', 'Alcohol', 'Other'], 'NSLC, LCBO, SAQ, ANBL, NLC, BEER STORE, LIQUOR, WINE, BREWERY, ' +
    'BREWING, DISTILLERY, CANNABIS, SQDC, OCS'],
  [['Entertainment', 'Fun', 'Other'], 'CINEPLEX, LANDMARK CINEMA, THEATRE, THEATER, TICKETMASTER, ' +
    'BOWLING, GOLF, ARCADE, MUSEUM, CONCERT, EVENTBRITE, LOTO, LOTTERY, LOTTO, CASINO'],
  [['Travel', 'Other'], 'AIR CANADA, WESTJET, PORTER, FLAIR, AIRBNB, HOTEL, MOTEL, INN, EXPEDIA, BOOKING.COM, VIA RAIL, ' +
    'MARINE ATLANTIC, BAY FERRIES, NORTHUMBERLAND FERR*, MARITIME BUS, AIRPORT'],
  [['Transportation', 'Car', 'Other'], 'UBER TRIP, UBER *TRIP, LYFT, TAXI, CAB, HALIFAX TRANSIT, TRANSIT, PRESTO, BUS'],
  [['Credit Card Payment'], 'TD VISA, VISA PAYMENT, PAYMENT - THANK YOU, PAYMENT THANK YOU, PAYMENT RECEIVED, MASTERCARD, ' +
    'MASTERCARD PAYMENT, MC PAYMENT, AMEX, AMERICAN EXPRESS, CAPITAL ONE, CIBC VISA, RBC VISA, SCOTIA VISA, BMO MASTERCARD, ' +
    'TD VISA PREAUTH, VISA PREAUTH, CREDIT CARD PAYMENT, CC PAYMENT, ROGERS BANK, TRIANGLE MASTERCARD, PC FINANCIAL MC'],
  [['Savings'], 'TFSA, RRSP, FHSA, SAVINGS, SAVING, INVESTMENT, WEALTHSIMPLE, QUESTRADE, EQ BANK, TANGERINE SAV, ' +
    'KOHO SAVE, DIRECT INVESTING, MUTUAL FUND'],
  [['Transfers'], 'TFR-TO, TFR-FR, TFR TO, TFR FR, TRANSFER TO, TRANSFER FROM, E-TRANSFER, E-TFR, ETRANSFER, ETFR, ' +
    'INTERAC E-TRF, INTERAC ETRNSFR, SEND E-TFR, E-TRANSFER SENT, CANCEL E-TFR, INTERNET TRANSFER, ONLINE TRANSFER, ' +
    'WWW TRF, MOBILE TRF'],
  [['Cash', 'Other'], 'ATM W/D, ATM WITHDRAWAL, ATM WD, CASH WITHDRAWAL, WITHDRAWAL, ABM, CASH ADVANCE, GC ATM'],
  [['Income'], 'PAY, PAYROLL, PAY DEP, DIRECT DEP, DIRECT DEPOSIT, SALARY, CANADA GST, GST CREDIT, GST/HST, CCB, ' +
    'CANADA CHILD, CANADA FED, CANADA PRO, CANADA RIT, EI CANADA, EMPLOYMENT INS, TAX REFUND, CPP, OAS, ' +
    'QUICKBOOKS PAYROLL, INTUIT PAYROLL, INTUIT CANADA, QBO PAYROLL, EMPLOYER'],
];

// Bank prefixes that hide the store's name, e.g. 'SQ *JOES CAFE' or 'VISA DEBIT PUR 123 JOES CAFE'.
const PREFIX_RE = /^(?:(?:VISA DEBIT(?: PUR(?:CHASE)?| RETAIL PURCHASE)?|INTERAC (?:PURCHASE|RETAIL PURCHASE)|DEBIT PURCHASE|PURCHASE|POS(?: PURCHASE)?|OPOS|FPOS|IDP PURCHASE|PRE-?AUTH(?:ORIZED)?(?: DEBIT| PAYMENT)?|PAP|SQ ?\*|TST ?\*|TST-|SP ?\*|PP ?\*|PAYPAL ?\*|DD ?\*|CKE ?\*|ZTL ?\*|WPY ?\*|GOOGLE ?\*|IC ?\*|APPLE PAY|\d{3,}|#|\*|-)\s*)+/;
function cleanDesc(desc) {
  return String(desc || '').toUpperCase().replace(/\s+/g, ' ').trim().replace(PREFIX_RE, '').trim();
}
// A keyword must be a whole word (MOBIL doesn't match MOBILE) but may end in S or 'S (MCDONALD matches MCDONALDS).
// A keyword ending in * matches the start of a word (CHIRO* matches CHIROPRACTOR).
const kwRe = kw => /\*$/.test(kw) ? new RegExp('(?:^|[^A-Z0-9])' + escapeRe(kw.slice(0, -1)))
  : new RegExp('(?:^|[^A-Z0-9])' + escapeRe(kw) + "(?:'?S)?(?![A-Z0-9])");

function categorizer(db) {
  const cats = table(db, 'Categories').slice().sort((a, b) => a.sort - b.sort || (a.name < b.name ? -1 : 1));
  const names = new Set(cats.map(c => c.name)), kinds = {};
  cats.forEach(c => (kinds[c.name] = c.kind));
  const rules = {};
  for (const r of table(db, 'Rules')) if (names.has(r.category)) rules[r.merchant_key] = r.category;
  // Your own choices, even without "remember": the most recent category you picked for each store.
  const picked = {};
  for (const t of table(db, 'Transactions'))
    if (t.category_locked && names.has(t.category) && t.category !== 'Uncategorized') picked[merchantKey(cleanDesc(t.description))] = t.category;
  // Learned stores matched loosely: 'JOES CAFE HALIFAX' also matches 'JOES CAFE DARTMOUTH'.
  const loose = {};
  const GENERIC = /^(?:SEND|E|TFR|ETFR|TRANSFER|INTERAC|PAYMENT|PMT|BILL|ATM|ABM|DEBIT|CREDIT|TO|FROM|THE|ONLINE|INTERNET|MOBILE|WWW|CANCEL|DEPOSIT|WITHDRAWAL|FEE|MONTHLY|SERVICE|CHARGE|PREAUTH|PAY|PAYROLL|CANADA|TD|VISA)$/;
  const addLoose = (key, cat) => { if (key.split(' ').slice(0, 2).some(x => x.length <= 1 || GENERIC.test(x))) return;
    const w = key.split(' '); if (w[0] && (w.length > 1 ? (w[0] + ' ' + w[1]) : w[0]).length >= 5) loose[w.length > 1 ? w[0] + ' ' + w[1] : w[0]] = cat; };
  Object.entries(picked).forEach(([k, c]) => addLoose(k, c));
  Object.entries(rules).forEach(([k, c]) => { addLoose(k, c); addLoose(merchantKey(cleanDesc(k)), c); });
  const compiled = cats.map(c => ({ name: c.name, kind: c.kind, res: splitKeywords(c.keywords).map(kwRe) }));
  const builtin = BUILTIN.map(([choices, kws]) => ({ name: choices.find(n => names.has(n)), res: splitKeywords(kws).map(kwRe) }))
    .filter(b => b.name);
  const okFor = (name, isCredit) => !(kinds[name] === 'income' && !isCredit); // a paycheque is always money coming in
  return function (desc, isCredit) {
    const clean = cleanDesc(desc), ck = merchantKey(clean);
    for (const k of [merchantKey(desc), ck]) if (rules[k]) return rules[k];
    if (picked[ck] && okFor(picked[ck], isCredit)) return picked[ck];
    const w = ck.split(' ');
    for (const k of [w[0] + ' ' + w[1], w[0]]) if (loose[k] && okFor(loose[k], isCredit)) return loose[k];
    const text = ' ' + String(desc || '').toUpperCase().replace(/\s+/g, ' ') + ' ' + clean;
    for (const c of compiled) if (okFor(c.name, isCredit) && c.res.some(re => re.test(text))) return c.name;
    for (const b of builtin) if (okFor(b.name, isCredit) && b.res.some(re => re.test(text))) return b.name;
    return 'Uncategorized';
  };
}

// ---------------------------------------------------------------------------
// CSV import (TD format: date, description, withdrawal, deposit, balance)
// ---------------------------------------------------------------------------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
function parseAmount(s) {
  s = String(s || '').trim().replace(/\$|,|CAD/g, '').trim();
  if (!s) return null;
  const neg = (s[0] === '(' && s[s.length - 1] === ')') || s[0] === '-';
  s = s.replace(/^[()\-+ ]+|[()\-+ ]+$/g, '');
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const v = parseFloat(s);
  return neg ? -v : v;
}
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function mkDate(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}
function parseDate(s) {
  s = String(s || '').trim();
  let m;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/))) return mkDate(m[3], m[1], m[2]);
  if ((m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/))) return mkDate(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/)) && MON[m[2].toLowerCase()]) return mkDate(m[3], MON[m[2].toLowerCase()], m[1]);
  if ((m = s.match(/^([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})$/)) && MON[m[1].toLowerCase()]) return mkDate(m[3], MON[m[1].toLowerCase()], m[2]);
  return null;
}
function readCsvRows(text) {
  let rows = parseCsv(text);
  if (!rows.length) return [];
  let cols = { date: 0, desc: 1, out: 2, in: 3, amount: null };
  if (parseDate(rows[0][0]) === null) { // there is a header row: work out the columns from it
    const header = rows[0].map(h => h.trim().toLowerCase());
    rows = rows.slice(1);
    cols = { date: null, desc: null, out: null, in: null, amount: null };
    header.forEach((h, i) => {
      if (h.includes('date') && cols.date === null) cols.date = i;
      else if (/desc|merchant|payee|transaction/.test(h) && cols.desc === null) cols.desc = i;
      else if (/withdraw|debit|money out/.test(h)) cols.out = i;
      else if (/deposit|credit|money in/.test(h)) cols.in = i;
      else if (h.includes('amount')) cols.amount = i;
    });
    if (cols.date === null || cols.desc === null) throw UserError("I couldn't find the Date and Description columns in this file.");
  }
  const cell = (r, i) => i !== null && i < r.length ? r[i] : '';
  const out = [];
  for (const r of rows) {
    const d = parseDate(cell(r, cols.date));
    if (!d) continue;
    const desc = cell(r, cols.desc).replace(/\s+/g, ' ').trim();
    let o = parseAmount(cell(r, cols.out)), n = parseAmount(cell(r, cols.in));
    if (cols.amount !== null && o === null && n === null) {
      const a = parseAmount(cell(r, cols.amount));
      if (a === null) continue;
      if (a < 0) o = -a; else n = a;
    }
    out.push([d, desc, o, n]);
  }
  return out;
}
function sha1(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}

function importCsv(db, b) {
  const account = String(b.account || '').trim().slice(0, 60);
  const tx = table(db, 'Transactions'), cat = categorizer(db);
  const keys = new Set(tx.map(t => t.import_key).filter(Boolean));
  let added = 0, dupes = 0, merged = 0, id = nextId(db, 'Transactions');
  const seen = {}, now = nowStr(db);
  for (const [d, desc, o, n] of readCsvRows(b.text)) {
    let amount, credit;
    if (o) { amount = Math.abs(o); credit = 0; } else if (n) { amount = Math.abs(n); credit = 1; } else continue;
    const base = [account, d, desc, amount.toFixed(2), String(credit)].join('|');
    seen[base] = (seen[base] || 0) + 1;
    const key = sha1(base + '|' + seen[base]);
    if (keys.has(key)) { dupes++; continue; }
    keys.add(key);
    // Was this already logged from an email alert or a scanned receipt? Then link them instead of double counting.
    const lo = addDaysStr(d, -6), hi = addDaysStr(d, 1);
    const cand = tx.filter(t => (t.source === 'email' || t.source === 'scan') && !t.matched && t.is_credit === credit &&
      Math.abs(t.amount - amount) < 0.005 && t.date >= lo && t.date <= hi)
      .sort((a, x) => Math.abs(dayDiff(a.date, d)) - Math.abs(dayDiff(x.date, d)))[0];
    if (cand) {
      Object.assign(cand, { description: desc, import_key: key, matched: 1, account: account });
      if (!cand.category_locked) cand.category = cat(desc, credit);
      merged++;
      continue;
    }
    tx.push({ id: id++, date: d, description: desc, amount: amount, is_credit: credit, category: cat(desc, credit),
      category_locked: 0, source: 'csv', account: account, import_key: key, email_id: '', matched: 0, note: '', created_at: now });
    added++;
  }
  if (added + dupes + merged === 0) throw UserError('No transactions found. Is this a TD statement CSV file?');
  db.dirty.Transactions = true;
  return { added: added, duplicates: dupes, merged: merged };
}

// ---------------------------------------------------------------------------
// TD purchase alert emails (read-only Gmail access)
// ---------------------------------------------------------------------------
const AMOUNT_SRC = '(?:CA|C|CAD\\s?)?\\$\\s?([0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]{2})?|[0-9]+(?:\\.[0-9]{2})?)';
const AMOUNT_RE = new RegExp(AMOUNT_SRC);
const MERCHANT_RE = /\b(?:at|from|At|From)\s+(.{2,80}?)(?=\s+(?:on|was|has|have|using|for|with|in the amount|has been|is)\s|\s*\.\s|\s*\.$|\s*\n|\s*,\s+(?:on|using|with)\s|$)/;

function htmlToText(h) {
  h = h.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>|<\/td>|<\/li>|<\/h\d>/gi, '\n');
  h = h.replace(/<[^>]+>/g, ' ');
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', dollar: '$' };
  return h.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(c) ? String.fromCodePoint(c) : m; }
    return named[e.toLowerCase()] !== undefined ? named[e.toLowerCase()] : m;
  });
}

function parseAlert(subject, body) {
  let text = String(body || '').replace(/[ \t\r\f\v ]+/g, ' ');
  text = text.replace(/\n\s*\n+/g, '\n').trim();
  subject = subject || '';
  const full = subject + '\n' + text, low = full.toLowerCase();
  if (/payment (?:has been |was )?(?:received|posted)|balance (?:is|alert)|statement is ready/.test(low) && !low.includes('purchase'))
    return { reason: 'Not a purchase (looks like a payment or balance notice)' };
  if (!/purchase|transaction|charge|spent|authori[sz]|made at|refund|withdrawal/.test(low))
    return { reason: "Doesn't look like a purchase alert" };
  let m = AMOUNT_RE.exec(text), where = text;
  if (!m) { m = AMOUNT_RE.exec(subject); where = subject; }
  if (!m) return { reason: 'No dollar amount found' };
  const amount = parseFloat(m[1].replace(/,/g, ''));
  let merchant = null;
  const lm = text.match(/^\s*(?:merchant(?: name)?|retailer|store|where|location|description)\s*[:\-]\s*(.+)$/im);
  if (lm) merchant = lm[1];
  if (!merchant) {
    const after = where === text ? text.slice(m.index + m[0].length) : text;
    const mm = after.match(MERCHANT_RE) || text.match(MERCHANT_RE);
    if (mm) merchant = mm[1];
  }
  merchant = String(merchant || '').replace(/\s+/g, ' ').trim().replace(/^[ .,:;-]+|[ .,:;-]+$/g, '');
  if (!merchant || new RegExp('^(?:' + AMOUNT_SRC + ')$').test(merchant)) merchant = 'Purchase (merchant not found in email)';
  const isCredit = /\brefund|\breturn(?:ed)?\b|\bcredit (?:of|was|has)/.test(low) ? 1 : 0;
  const acct = full.match(/ending (?:in |with )?(?:\*|x|#)?\s?(\d{3,4})\b/i);
  return { parsed: { amount: amount, merchant: merchant.slice(0, 80), is_credit: isCredit,
    account: acct ? 'Card ending ' + acct[1] : 'Email alert' } };
}

function decodePart(part) {
  const data = part.body && part.body.data;
  if (!data) return '';
  const ct = ((part.headers || []).find(h => /^content-type$/i.test(h.name)) || {}).value || '';
  const cs = (ct.match(/charset="?([^";]+)/i) || [])[1] || 'UTF-8';
  const bytes = Utilities.base64DecodeWebSafe(data);
  try { return Utilities.newBlob(bytes).getDataAsString(cs); } catch (e) { return Utilities.newBlob(bytes).getDataAsString('UTF-8'); }
}
function emailText(payload) {
  const plain = [], html = [];
  (function walk(p) {
    if (!p) return;
    if (p.parts && p.parts.length) { p.parts.forEach(walk); return; }
    if (p.filename) return;
    if (p.mimeType === 'text/plain') plain.push(decodePart(p));
    else if (p.mimeType === 'text/html') html.push(htmlToText(decodePart(p)));
  })(payload);
  const pt = plain.join('\n'), ht = html.join('\n');
  // Prefer the plain version, unless only the HTML version contains the dollar amount.
  if (pt.trim() && (AMOUNT_RE.test(pt) || !AMOUNT_RE.test(ht))) return pt;
  return ht || pt;
}

function gmailCheck(db) {
  if (typeof Gmail === 'undefined')
    throw UserError("The Gmail service isn't turned on. Make sure you pasted the appsscript.json file from the guide, then deploy again.");
  const started = Date.now();
  const start = getSetting(db, 'gmail_start_date', addDaysStr(todayStr(db), -14));
  let since = start;
  const last = getSetting(db, 'gmail_last_check', '');
  if (last) { const l = addDaysStr(last.slice(0, 10), -3); if (l > since) since = l; }
  let q = 'after:' + addDaysStr(since, -1).replace(/-/g, '/') + ' -in:sent -in:drafts';
  const from = getSetting(db, 'gmail_from', '').trim();
  if (from) q += ' from:(' + from.replace(/[()"]/g, '') + ')';

  const emails = table(db, 'Emails'), tx = table(db, 'Transactions'), cat = categorizer(db);
  const known = new Set(emails.map(e => e.msg_id));
  let ids = [], token = null;
  do {
    const res = Gmail.Users.Messages.list('me', { q: q, maxResults: 100, pageToken: token || undefined });
    (res.messages || []).forEach(m => ids.push(m.id));
    token = res.nextPageToken;
  } while (token && ids.length < 1000);
  ids = ids.filter(id => !known.has(id)).reverse(); // oldest first

  let logged = 0, skipped = 0, more = false, id = nextId(db, 'Transactions');
  for (const mid of ids) {
    if (Date.now() - started > 240000) { more = true; break; } // Google stops scripts after 6 minutes
    const msg = Gmail.Users.Messages.get('me', mid, { format: 'full' });
    const when = new Date(Number(msg.internalDate) || Date.now());
    const received = Utilities.formatDate(when, db.tz, "yyyy-MM-dd'T'HH:mm");
    if (received.slice(0, 10) < start) { emails.push({ msg_id: mid, received: received, subject: '', status: 'Before the start date', snippet: '', txn_id: 0 }); continue; }
    const subject = ((msg.payload.headers || []).find(h => /^subject$/i.test(h.name)) || {}).value || '';
    const body = emailText(msg.payload);
    const r = parseAlert(subject, body);
    let txnId = 0;
    if (r.parsed) {
      txnId = id++;
      tx.push({ id: txnId, date: received.slice(0, 10), description: r.parsed.merchant, amount: r.parsed.amount,
        is_credit: r.parsed.is_credit, category: cat(r.parsed.merchant, r.parsed.is_credit), category_locked: 0, source: 'email',
        account: r.parsed.account, import_key: '', email_id: mid, matched: 0, note: '', created_at: nowStr(db) });
      logged++;
    } else skipped++;
    emails.push({ msg_id: mid, received: received, subject: subject.slice(0, 200), status: r.parsed ? 'logged' : r.reason,
      snippet: body.replace(/\s+/g, ' ').trim().slice(0, 600), txn_id: txnId });
  }
  // keep the email log from growing forever
  emails.sort((a, b) => (a.received < b.received ? 1 : -1));
  if (emails.length > 3000) emails.length = 3000;
  db.dirty.Emails = true;
  db.dirty.Transactions = true;
  const status = logged + ' new purchase(s) logged, ' + skipped + ' other email(s) skipped' + (more ? ' (more to read next time)' : '');
  setSetting(db, 'gmail_last_check', nowStr(db));
  setSetting(db, 'gmail_last_result', status);
  setSetting(db, 'gmail_last_error', '');
  return { logged: logged, skipped: skipped, status: status };
}

/** Runs on its own every few minutes once you turn on "Check automatically". */
function autoCheck() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const db = openDb();
    try { gmailCheck(db); }
    catch (e) { setSetting(db, 'gmail_last_error', friendly(e)); setSetting(db, 'gmail_last_check', nowStr(db)); }
    save(db);
  } finally { lock.releaseLock(); }
}

function setAutoCheck(on, minutes) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'autoCheck').forEach(t => ScriptApp.deleteTrigger(t));
  if (on) ScriptApp.newTrigger('autoCheck').timeBased().everyMinutes(minutes).create();
}

function friendly(e) {
  const m = String((e && e.message) || e).replace(/^(Exception|Error|GoogleJsonResponseException):\s*/i, '');
  if (/insufficient|permission|authoriz/i.test(m) && !(e && e.user))
    return 'Google needs your permission again. Open the Apps Script editor, run the "setup" function and allow access. (' + m + ')';
  return m;
}

// ---------------------------------------------------------------------------
// Actions the app can ask for
// ---------------------------------------------------------------------------
function num(v, name, allowNone) {
  if ((v === null || v === undefined || v === '') && allowNone) return null;
  const n = Number(String(v).replace(/[$,]/g, ''));
  if (String(v).trim() === '' || !isFinite(n)) throw UserError(name + ' must be a number');
  if (Math.abs(n) >= 1e8) throw UserError(name + ' looks too big. Please check it.');
  return Math.round(n * 100) / 100;
}
function validDate(v, name) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !mkDate(s.slice(0, 4), s.slice(5, 7), s.slice(8, 10))) throw UserError((name || 'Date') + ' must be a date');
  return s;
}
function catExists(db, name) { return table(db, 'Categories').some(c => c.name === name); }

function getData(db) {
  const tx = table(db, 'Transactions').map(t => ({ id: t.id, date: t.date, description: t.description, amount: t.amount,
    is_credit: t.is_credit, category: t.category, category_locked: t.category_locked, source: t.source, account: t.account,
    matched: t.matched, note: t.note }));
  tx.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  const cats = table(db, 'Categories').slice().sort((a, b) => a.sort - b.sort || (a.name < b.name ? -1 : 1));
  const inc = table(db, 'Income').slice().sort((a, b) => (a.effective_date < b.effective_date ? -1 : 1));
  const emails = table(db, 'Emails').filter(e => e.subject || e.status !== 'Before the start date').slice()
    .sort((a, b) => (a.received < b.received ? 1 : -1)).slice(0, 60);
  const settings = Object.assign({}, settingsMap(db));
  settings.gmail_configured = settings.gmail_enabled === '1' || !!settings.gmail_last_check;
  return { transactions: tx, categories: cats, income: inc, emails: emails, settings: settings,
    today: todayStr(db), sheet_url: db.ss.getUrl() };
}

const ACTIONS = {
  '/api/import_csv': importCsv,

  '/api/transaction/add'(db, b) {
    const desc = String(b.description || '').trim().slice(0, 120);
    if (!desc) throw UserError('Please enter a description');
    const amount = Math.abs(num(b.amount, 'Amount'));
    if (!amount) throw UserError("Amount can't be zero");
    const credit = [1, true, '1', 'true'].indexOf(b.is_credit) >= 0 ? 1 : 0;
    const cat = String(b.category || '').trim() || categorizer(db)(desc, credit);
    if (!catExists(db, cat)) throw UserError('Unknown category');
    table(db, 'Transactions').push({ id: nextId(db, 'Transactions'), date: validDate(b.date), description: desc, amount: amount,
      is_credit: credit, category: cat, category_locked: b.category ? 1 : 0, source: b.source === 'scan' ? 'scan' : 'manual',
      account: String(b.account || 'Manual').slice(0, 60), import_key: '', email_id: '', matched: 0,
      note: String(b.note || '').slice(0, 200), created_at: nowStr(db) });
    db.dirty.Transactions = true;
    return { ok: true };
  },

  '/api/transaction/category'(db, b) {
    const id = Number(b.id), cat = b.category;
    if (!catExists(db, cat)) throw UserError('Unknown category');
    const tx = table(db, 'Transactions'), row = tx.find(t => t.id === id);
    if (!row) throw UserError('Transaction not found');
    row.category = cat; row.category_locked = 1;
    let changed = 1;
    if (b.remember) {
      const key = merchantKey(row.description), rules = table(db, 'Rules');
      const rule = rules.find(r => r.merchant_key === key);
      if (rule) rule.category = cat; else rules.push({ merchant_key: key, category: cat });
      db.dirty.Rules = true;
      for (const t of tx) if (t.id !== id && merchantKey(t.description) === key) { t.category = cat; t.category_locked = 0; changed++; }
    }
    // What you just picked can help with other unsorted ones from the same store.
    const sorter = categorizer(db);
    for (const t of tx) if (!t.category_locked && t.category === 'Uncategorized') {
      const c = sorter(t.description, t.is_credit); if (c !== 'Uncategorized') { t.category = c; changed++; }
    }
    db.dirty.Transactions = true;
    return { changed: changed };
  },

  '/api/transaction/delete'(db, b) {
    db.t.Transactions = table(db, 'Transactions').filter(t => t.id !== Number(b.id));
    db.dirty.Transactions = true;
    return { ok: true };
  },

  '/api/recategorize'(db, b) {
    const cat = categorizer(db); let n = 0;
    for (const t of table(db, 'Transactions')) {
      if (t.category_locked || (b && b.only_uncategorized && t.category !== 'Uncategorized')) continue;
      const c = cat(t.description, t.is_credit);
      if (c !== t.category) { t.category = c; n++; }
    }
    db.dirty.Transactions = true;
    return { changed: n };
  },

  '/api/category/save'(db, b) {
    const name = String(b.name || '').trim().slice(0, 40), old = String(b.old_name || '').trim();
    if (!name) throw UserError('Category needs a name');
    if (/^__/.test(name)) throw UserError("A category name can't start with __");
    const same = x => x.toLowerCase() === name.toLowerCase();
    // Adding (not editing) a category that already exists would wipe its keywords and goal.
    if (!old && table(db, 'Categories').some(c => same(c.name))) throw UserError('There is already a category called ' + table(db, 'Categories').find(c => same(c.name)).name);
    const kind = b.kind || 'expense';
    if (KINDS.indexOf(kind) < 0) throw UserError('Unknown category type');
    const period = b.goal_period === 'week' ? 'week' : 'month';
    const goal = num(b.goal, 'Goal', true);
    if (goal !== null && goal < 0) throw UserError("A goal can't be below zero");
    const kws = splitKeywords(b.keywords).join(', ');
    const cats = table(db, 'Categories');
    if (old && old !== name) {
      if (old === 'Uncategorized') throw UserError("'Uncategorized' can't be renamed");
      if (table(db, 'Categories').some(c => c.name !== old && same(c.name))) throw UserError('There is already a category called ' + name);
      cats.filter(c => c.name === old).forEach(c => (c.name = name));
      table(db, 'Transactions').filter(t => t.category === old).forEach(t => (t.category = name));
      table(db, 'Rules').filter(r => r.category === old).forEach(r => (r.category = name));
      db.dirty.Transactions = db.dirty.Rules = true;
    }
    const c = cats.find(x => x.name === name);
    if (c) Object.assign(c, { kind: kind, goal: goal, goal_period: period, keywords: kws });
    else cats.push({ name: name, kind: kind, goal: goal, goal_period: period, keywords: kws,
      sort: cats.filter(x => x.name !== 'Uncategorized').reduce((m, x) => Math.max(m, x.sort), 0) + 10 });
    db.dirty.Categories = true;
    return { ok: true };
  },

  '/api/category/delete'(db, b) {
    const name = b.name;
    if (name === 'Uncategorized') throw UserError("'Uncategorized' can't be deleted");
    table(db, 'Transactions').filter(t => t.category === name).forEach(t => { t.category = 'Uncategorized'; t.category_locked = 0; });
    db.t.Rules = table(db, 'Rules').filter(r => r.category !== name);
    db.t.Categories = table(db, 'Categories').filter(c => c.name !== name);
    db.dirty.Transactions = db.dirty.Rules = db.dirty.Categories = true;
    return { ok: true };
  },

  '/api/income/add'(db, b) {
    if (FREQS.indexOf(b.frequency) < 0) throw UserError('Pick how often you are paid');
    const amount = num(b.amount, 'Pay amount');
    if (amount <= 0) throw UserError('Pay amount must be more than zero');
    table(db, 'Income').push({ id: nextId(db, 'Income'), effective_date: validDate(b.effective_date, 'Start date'), amount: amount, frequency: b.frequency });
    db.dirty.Income = true;
    return { ok: true };
  },

  '/api/income/delete'(db, b) {
    db.t.Income = table(db, 'Income').filter(i => i.id !== Number(b.id));
    db.dirty.Income = true;
    return { ok: true };
  },

  '/api/settings': saveSettings,

  '/api/gmail/save'(db, b) {
    const minutes = INTERVALS.indexOf(Number(b.gmail_interval_min)) >= 0 ? Number(b.gmail_interval_min) : 15;
    const on = !!b.gmail_enabled;
    setSetting(db, 'gmail_from', String(b.gmail_from || '').trim().slice(0, 100));
    saveSettings(db, { gmail_start_date: b.gmail_start_date, gmail_interval_min: minutes });
    setAutoCheck(on, minutes);
    setSetting(db, 'gmail_enabled', on ? '1' : '0');
    return { ok: true };
  },

  '/api/gmail/check'(db) {
    try { return gmailCheck(db); }
    catch (e) { setSetting(db, 'gmail_last_error', friendly(e)); setSetting(db, 'gmail_last_check', nowStr(db)); save(db); throw e; }
  },

  /** Replaces everything with data from a backup (or from the browser-only version of the app). */
  '/api/import_all'(db, b) {
    const tables = b && b.tables;
    if (!tables || typeof tables !== 'object' || !Array.isArray(tables.Categories)) throw UserError("That doesn't look like a My Budget backup.");
    for (const name of Object.keys(TABLES)) {
      const values = Array.isArray(tables[name]) ? tables[name] : [];
      const header = values[0] || [];
      const idx = TABLES[name].map(c => header.indexOf(c));
      db.t[name] = rowsFrom_(db, name, values.slice(1).map(r => idx.map(i => (i < 0 || !Array.isArray(r) ? '' : r[i]))));
      db.dirty[name] = true;
    }
    if (!db.t.Categories.some(c => c.name === 'Uncategorized'))
      db.t.Categories.push({ name: 'Uncategorized', kind: 'expense', goal: null, goal_period: 'month', keywords: '', sort: 999 });
    db.settings = null;
    // these belong to the place the data came from, not to this one
    ['gmail_enabled', 'gmail_last_check', 'gmail_last_error', 'gmail_last_result'].forEach(k => setSetting(db, k, ''));
    return { transactions: db.t.Transactions.length };
  },

  '/api/gmail/test'(db, b) {
    const r = parseAlert(b.subject || '', b.text || '');
    if (r.parsed) r.parsed.category = categorizer(db)(r.parsed.merchant, r.parsed.is_credit);
    return { parsed: r.parsed || null, reason: r.reason || null };
  },
};

const SETTING_KEYS = ['savings_goal_amount', 'savings_goal_date', 'savings_start_balance', 'warn_percent', 'gmail_interval_min', 'gmail_start_date'];
function saveSettings(db, b) {
  for (const k of Object.keys(b)) {
    if (SETTING_KEYS.indexOf(k) < 0) continue;
    let v = b[k] === null || b[k] === undefined ? '' : String(b[k]).trim();
    if (v && ['savings_goal_amount', 'savings_start_balance', 'warn_percent', 'gmail_interval_min'].indexOf(k) >= 0)
      v = String(Math.round(num(v, k.replace(/_/g, ' ')) * 100) / 100);
    if (v && (k === 'savings_goal_date' || k === 'gmail_start_date')) v = validDate(v);
    setSetting(db, k, v);
  }
  return { ok: true };
}

/** The web page calls this for everything. It returns the result plus fresh data. */
function runAction_(path, body) {
  try {
    if (path === '/api/data') return { result: null, data: getData(openDb()) };
    const fn = ACTIONS[path];
    if (!fn) throw UserError('Unknown action');
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw UserError('The app is busy (probably checking Gmail). Try again in a moment.');
    try {
      const db = openDb();
      const result = fn(db, body || {});
      save(db);
      return { result: result, data: getData(db) };
    } finally { lock.releaseLock(); }
  } catch (e) {
    if (!e.user) console.error(e && e.stack || e);
    throw new Error(friendly(e));
  }
}

/** Run this once from the editor: it asks Google for permission and creates the data tabs. */
function setup() {
  const db = openDb();
  for (const name of Object.keys(TABLES)) { table(db, name); db.dirty[name] = true; }
  save(db);
  if (typeof Gmail !== 'undefined') Gmail.Users.getProfile('me');
  ScriptApp.getProjectTriggers();
  const p = props_();
  if (p.getProperty('pw_hash')) {
    console.log('All set! Your app password is already set. (To reset it, run the "forgotPassword" function.)');
  } else {
    let code = p.getProperty('setup_code');
    if (!code) { code = Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase(); p.setProperty('setup_code', code); }
    console.log('All set! Your setup code is:  ' + code + '   You will type it in the app once, to choose your password.');
  }
}

/** Forgot your app password? Run this from the editor, then run "setup" to get a new setup code. */
function forgotPassword() {
  const p = props_();
  ['pw_hash', 'pw_salt', 'setup_code', 'fail_count', 'fail_until'].forEach(k => p.deleteProperty(k));
  clearSessions_(p);
  console.log('Password removed and all devices logged out. Now run "setup" to get a new setup code.');
}
