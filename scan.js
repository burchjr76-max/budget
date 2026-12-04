// Reads photos and PDFs of receipts and pay stubs, right on this device.
// Photos are read with Tesseract (vendor/tesseract); PDFs with PDF.js (vendor/pdfjs).
// Nothing is uploaded anywhere.
'use strict';
const Scan = (() => {
  let ocr = null;

  function loadScript(src) {
    return new Promise((ok, bad) => {
      const s = document.createElement('script'); s.src = src; s.onload = ok;
      s.onerror = () => bad(new Error("Couldn't load the text reader. Check your internet connection and try again."));
      document.head.appendChild(s);
    });
  }
  async function getOcr(progress) {
    if (ocr) return ocr;
    if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js?v=1');
    progress('Getting the text reader ready (only slow the first time)…', 0);
    ocr = await Tesseract.createWorker('eng', 1, {
      workerPath: new URL('vendor/tesseract/worker.min.js', location.href).href,
      corePath: new URL('vendor/tesseract-core', location.href).href,
      langPath: new URL('vendor/lang', location.href).href,
      workerBlobURL: false,
      logger: m => { if (m.status === 'recognizing text') progress('Reading the text…', m.progress); },
    });
    return ocr;
  }

  // Shrink big phone photos and make them grey and crisp, which helps the reader.
  async function prepareImage(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); }
    catch (e) { throw new Error("This browser can't open that kind of photo. Take a screenshot of it, or choose a JPEG or PNG."); }
    const scale = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      v = Math.max(0, Math.min(255, (v - 128) * 1.4 + 140));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  async function readPdf(file, progress) {
    const pdfjs = await import(new URL('vendor/pdfjs/pdf.min.js?v=1', location.href).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.js?v=1', location.href).href;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, 3); n++) {
      progress('Reading the PDF…', n / Math.min(doc.numPages, 3));
      const page = await doc.getPage(n);
      const items = (await page.getTextContent()).items.filter(i => i.str && i.str.trim());
      if (items.length) {
        // put words that sit on the same line back together, top to bottom
        const lines = [];
        for (const it of items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])) {
          const y = it.transform[5], line = lines.find(l => Math.abs(l.y - y) < 3);
          if (line) line.parts.push(it); else lines.push({ y, parts: [it] });
        }
        pages.push(lines.map(l => l.parts.sort((a, b) => a.transform[4] - b.transform[4]).map(p => p.str.trim()).join('  ')).join('\n'));
      } else {
        // a scanned PDF (just a picture): draw it and read it like a photo
        const vp = page.getViewport({ scale: 2 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        const w = await getOcr(progress);
        pages.push((await w.recognize(c)).data.text);
      }
    }
    return pages.join('\n');
  }

  async function readFile(file, progress) {
    if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) return readPdf(file, progress);
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name))
      throw new Error('Choose a photo or a PDF file.');
    const img = await prepareImage(file);
    const w = await getOcr(progress);
    return (await w.recognize(img)).data.text;
  }

  // ---------- finding the numbers ----------
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, '0');
  function mk(y, m, d) {
    y = +y; m = +m; d = +d; if (y < 100) y += 2000;
    const t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d && y > 2000 && y < 2100 ? `${y}-${pad(m)}-${pad(d)}` : null;
  }
  /** Every date in a piece of text, as yyyy-mm-dd. */
  function datesIn(text, today) {
    const out = [];
    const push = v => v && out.push(v);
    const MONRE = '(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?';
    let m, re;
    re = /\b(20\d\d)[-\/.](\d{1,2})[-\/.](\d{1,2})\b/g; while ((m = re.exec(text))) push(mk(m[1], m[2], m[3]));
    re = /\b(\d{1,2})[-\/.](\d{1,2})[-\/.](20\d\d|\d\d)\b/g;
    while ((m = re.exec(text))) {
      const a = +m[1], b = +m[2];
      const md = mk(m[3], a, b), dm = mk(m[3], b, a);
      if (md && dm && md !== dm) { // could be month/day or day/month: pick the one that isn't in the future and is closest to today
        const ok = [md, dm].filter(x => x <= today).sort().reverse();
        push(ok[0] || md);
      } else push(md || dm);
    }
    re = new RegExp('\\b' + MONRE + '\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)\\b', 'gi');
    while ((m = re.exec(text))) push(mk(m[3], MON[m[1].toLowerCase()], m[2]));
    re = new RegExp('\\b(\\d{1,2})\\s+' + MONRE + ',?\\s+(20\\d\\d)\\b', 'gi');
    while ((m = re.exec(text))) push(mk(m[3], MON[m[2].toLowerCase()], m[1]));
    return out;
  }
  /** Every money amount in a line, as numbers. Handles 1,234.56 and OCR slips like "12 . 50". */
  function amountsIn(line) {
    const out = [], re = /(-?)\$?\s?(\d{1,3}(?:[ ,]\d{3})+|\d+)\s?[.,]\s?(\d{2})(?!\d|[.\/-]\d)/g;
    let m;
    while ((m = re.exec(line))) out.push(parseFloat(m[2].replace(/[ ,]/g, '') + '.' + m[3]) * (m[1] ? -1 : 1));
    return out;
  }
  const linesOf = text => String(text || '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

  function guessKind(text) {
    return /net\s*pay|gross\s*(pay|earnings)|pay\s*period|earnings|deductions|\bcpp\b|\bei\b|federal\s*tax|year[- ]to[- ]date|\bytd\b/i.test(text) ? 'paystub' : 'receipt';
  }

  function parseReceipt(text, today) {
    const lines = linesOf(text);
    let total = null;
    const totalish = lines.filter(l => /\b(grand\s*total|total|amount\s*due|balance\s*due|amount\s*paid|to\s*pay)\b/i.test(l) &&
      !/sub\s*-?\s*total|total\s*(savings|saved|discount|tax|items?|qty|quantity|points)|you\s*saved/i.test(l));
    const totals = totalish.map(l => amountsIn(l)).filter(a => a.length).map(a => a[a.length - 1]).filter(v => v > 0);
    if (totals.length) total = Math.max(...totals);
    else { const all = lines.flatMap(amountsIn).filter(v => v > 0); if (all.length) total = Math.max(...all); }
    // the store is usually one of the first lines with real words in it
    const junk = /receipt|welcome|thank|store\s*#|tel|phone|www\.|\.com|invoice|cashier|^\W*$|\d{3}[-\s]\d{3}[-\s]\d{4}/i;
    const store = (lines.slice(0, 6).find(l => /[A-Za-z]{3,}/.test(l) && !junk.test(l) && (l.match(/\d/g) || []).length <= 4) || '')
      .replace(/[^A-Za-z0-9&'.\- ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const dates = datesIn(text, today).filter(d => d <= today);
    return { kind: 'receipt', store: store.toUpperCase(), total, date: dates[0] || today };
  }

  function parsePayStub(text, today) {
    const lines = linesOf(text);
    const firstAmount = re => { for (const l of lines) if (re.test(l)) { const a = amountsIn(l).filter(v => v > 0); if (a.length) return a[0]; } return null; };
    const net = firstAmount(/net\s*(pay|amount|earnings|cheque|deposit)|take[- ]home|deposit\s*amount|amount\s*deposited|direct\s*deposit/i);
    const gross = firstAmount(/gross\s*(pay|earnings|amount)?|total\s*earnings/i);
    const dateOn = re => { for (const l of lines) if (re.test(l)) { const d = datesIn(l, '2100-01-01'); if (d.length) return d; } return []; };
    const payDate = dateOn(/pay\s*date|payment\s*date|cheque\s*date|deposit\s*date|pay\s*day|check\s*date/i)[0];
    let period = dateOn(/pay\s*period|period\s*(start|end|begin|from)|period\s*:|from\s.*\sto\s/i);
    if (period.length < 2) {
      const s = dateOn(/period\s*(start|begin)|start\s*date/i)[0], e = dateOn(/period\s*end|end\s*date/i)[0];
      if (s && e) period = [s, e];
    }
    let frequency = '';
    if (period.length >= 2) {
      const days = Math.abs(Date.parse(period[1]) - Date.parse(period[0])) / 864e5 + 1;
      frequency = days <= 8 ? 'weekly' : days <= 14.5 ? 'biweekly' : days <= 17 ? 'semimonthly' : days <= 32 ? 'monthly' : '';
    }
    if (!frequency && /bi-?weekly|every\s*2\s*weeks/i.test(text)) frequency = 'biweekly';
    else if (!frequency && /semi-?monthly/i.test(text)) frequency = 'semimonthly';
    else if (!frequency && /\bweekly\b/i.test(text)) frequency = 'weekly';
    else if (!frequency && /\bmonthly\b/i.test(text)) frequency = 'monthly';
    const all = datesIn(text, today);
    const employer = (lines.slice(0, 5).find(l => /[A-Za-z]{3,}/.test(l) && !/pay\s*(stub|slip|statement)|earnings\s*statement|quickbooks|intuit|^page\b/i.test(l) &&
      (l.match(/\d/g) || []).length <= 3) || '').replace(/[^A-Za-z0-9&'.\- ]/g, '').trim().slice(0, 50);
    return { kind: 'paystub', net, gross, date: payDate || period[1] || all.filter(d => d <= today).sort().reverse()[0] || today,
      frequency, employer };
  }

  return { readFile, guessKind, parseReceipt, parsePayStub, datesIn, amountsIn };
})();
