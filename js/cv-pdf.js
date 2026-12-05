/*
 * Download the CV as a PDF laid out like the original Word/Google Docs CV:
 * US Letter, Times, centred name, contact row, uppercase section titles,
 * bold organisation + italic role on the left, place and dates on the right,
 * square bullets, two-column skills/awards/certifications at the end.
 *
 * Content is read from the "CV for AI" article (#preview), so the PDF always
 * matches the page. jsPDF is loaded only when the button is clicked.
 */
(function () {
  'use strict';

  var JSPDF_SRC = 'js/vendor/jspdf.umd.min.js';
  var FILE_NAME = 'EduardoDallaTorreCV.pdf';

  // ---------- helpers: reading the page ----------
  // The built-in Times font only covers WinAnsi (cp1252); drop anything else.
  function clean(s) {
    return String(s || '')
      .replace(/[↗→←↑↓✓]/g, '')
      .replace(/[^\x00-\xFF–—‘’“”•…€]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function textOf(el, skip) {
    var c = el.cloneNode(true);
    if (skip) Array.prototype.forEach.call(c.querySelectorAll(skip), function (n) { n.remove(); });
    return clean(c.textContent);
  }
  function kids(el) { return el ? Array.prototype.slice.call(el.children) : []; }

  // Inline nodes -> styled segments [{t, b, i, u, url}]
  function segments(node, base) {
    var out = [];
    base = base || {};
    node.childNodes.forEach(function (n) {
      if (n.nodeType === 3) { out.push(Object.assign({}, base, { t: n.textContent })); return; }
      if (n.nodeType !== 1 || n.classList.contains('md')) return;
      var st = Object.assign({}, base);
      if (n.tagName === 'STRONG' || n.tagName === 'B') st.b = true;
      if (n.tagName === 'EM' || n.tagName === 'I') st.i = true;
      if (n.tagName === 'A') st.url = n.href;
      out = out.concat(segments(n, st));
    });
    return out;
  }

  function parseJobs(section) {
    var jobs = [], job = null, target = null;
    kids(section).forEach(function (n) {
      if (n.tagName === 'H3') {
        var org = n.querySelector('.org');
        job = {
          role: textOf(n, '.md, .org'),
          org: org ? clean(org.textContent).replace(/^[—–-]\s*/, '') : '',
          orgUrl: org && org.querySelector('a') ? org.querySelector('a').href : '',
          date: '', place: '', desc: [], bullets: [], subs: []
        };
        jobs.push(job); target = job;
      } else if (!job) {
        return;
      } else if (n.classList.contains('when-line')) {
        var w = n.querySelector('.when');
        job.date = w ? clean(w.textContent) : '';
        job.place = textOf(n, '.when').replace(/^·\s*/, '');
      } else if (n.classList.contains('desc')) {
        job.desc.push(segments(n));
      } else if (n.classList.contains('sub')) {
        var sw = n.querySelector('.when');
        target = { role: textOf(n, '.when'), date: sw ? clean(sw.textContent) : '', bullets: [] };
        job.subs.push(target);
      } else if (n.tagName === 'UL') {
        kids(n).forEach(function (li) { target.bullets.push(segments(li)); });
      }
    });
    return jobs;
  }

  function readCV() {
    var doc = document.getElementById('preview');
    var q = function (sel) { return doc.querySelector(sel); };
    var meta = textOf(q('.meta')).split(' · ');
    var links = {};
    kids(q('nav.links')).forEach(function (a) {
      var h = a.getAttribute('href') || '';
      if (/^mailto:/.test(h)) links.email = h.replace(/^mailto:/, '');
      else if (/linkedin/.test(h)) links.linkedin = h;
      else if (/github/.test(h)) links.github = h;
    });
    var list = function (sel) {
      var ul = q(sel);
      return ul ? kids(ul).map(function (li) { return segments(li); }) : [];
    };

    return {
      name: textOf(q('h1'), '.md'),
      headline: clean(q('.headline').getAttribute('data-pdf')) || textOf(q('.headline')),
      location: meta[0] || '',
      languages: (meta[1] || '').split(/\s*&\s*/).filter(Boolean),
      links: links,
      summary: kids(q('#summary')).reduce(function (acc, n) {
        if (n.tagName === 'P') acc.push(segments(n));
        else if (n.classList.contains('callout')) kids(n).forEach(function (p) { acc.push(segments(p)); });
        return acc;
      }, []),
      education: kids(q('#education ul')).map(function (li) {
        var strong = li.querySelector('strong');
        var code = li.querySelector('code');
        var rest = textOf(li, 'strong, code').replace(/^[—–-]\s*/, '').replace(/\s*·\s*$/, '');
        return { degree: strong ? clean(strong.textContent) : '', school: rest, date: code ? clean(code.textContent) : '' };
      }),
      experience: parseJobs(q('#experience')),
      volunteer: q('#volunteer') ? parseJobs(q('#volunteer')) : [],
      skills: Array.prototype.map.call(doc.querySelectorAll('#skills tbody tr'), function (tr) {
        return { area: clean(tr.children[0].textContent), items: clean(tr.children[1].textContent) };
      }),
      certifications: list('#certifications ul'),
      awards: list('#awards ul:first-of-type'),
      languageList: list('#awards ul:last-of-type'),
      projects: list('#projects ul')
    };
  }

  // ---------- PDF layout ----------
  function build(cv) {
    var jsPDF = window.jspdf.jsPDF;
    var pdf = new jsPDF({ unit: 'pt', format: 'letter' });
    var PW = 612, PH = 792;
    var L = 40, R = 575, W = R - L;          // margins as in the original PDF
    var TOP = 36, BOTTOM = 40;
    var BODY = 10, LH = 11.8;                // body size / line height
    var y = TOP;

    function font(b, i) { pdf.setFont('times', b && i ? 'bolditalic' : b ? 'bold' : i ? 'italic' : 'normal'); }
    function size(s) { pdf.setFontSize(s); }
    function ensure(h) { if (y + h > PH - BOTTOM) { pdf.addPage(); y = TOP; } }
    function base(s) { return y + s * 0.82; } // baseline for a line starting at y

    // Rich text with wrapping. Returns height; draws only when draw !== false.
    function rich(segs, x, w, opts) {
      opts = opts || {};
      var s = opts.size || BODY, lh = opts.lh || LH;
      var tokens = [];
      segs.forEach(function (seg) {
        var raw = (seg.t || '').replace(/\s+/g, ' ');
        raw.split(/( )/).forEach(function (part) {
          if (part === ' ') { if (tokens.length) tokens[tokens.length - 1].sp = true; return; }
          part = clean(part);
          if (!part) return;
          tokens.push({ t: part, b: seg.b || opts.b, i: seg.i || opts.i, u: seg.u || (opts.boldAsUnderline && seg.b), url: seg.url, sp: false });
        });
      });
      if (opts.boldAsUnderline) tokens.forEach(function (k) { if (k.u) k.b = false; });
      size(s);
      var lines = [[]], lw = 0;
      tokens.forEach(function (k, idx) {
        font(k.b, k.i); k.w = pdf.getTextWidth(k.t);
        font(false, false); var spw = pdf.getTextWidth(' ');
        var prev = idx ? tokens[idx - 1] : null;
        var gap = lines[lines.length - 1].length && prev && prev.sp ? spw : 0;
        if (lines[lines.length - 1].length && lw + gap + k.w > w) { lines.push([]); lw = 0; gap = 0; }
        k.gap = gap; lines[lines.length - 1].push(k); lw += gap + k.w;
      });
      var h = lines.length * lh;
      if (opts.draw === false) return h;
      lines.forEach(function (line) {
        ensure(lh);
        var cx = x, by = base(s);
        line.forEach(function (k, n) {
          cx += k.gap; font(k.b, k.i); size(s);
          pdf.text(k.t, cx, by);
          if (k.u) {                         // underline, joined across the spaces of one phrase
            var from = n && line[n - 1].u ? cx - k.gap : cx;
            pdf.setLineWidth(0.5); pdf.line(from, by + 1.2, cx + k.w, by + 1.2);
          }
          if (k.url) pdf.link(cx, by - s * 0.8, k.w, s, { url: k.url });
          cx += k.w;
        });
        y += lh;
      });
      return h;
    }
    function plain(t, o) { return [Object.assign({ t: t }, o || {})]; }

    // Left text + right-aligned text on the same line.
    function row(leftSegs, right, o) {
      o = o || {};
      var s = o.size || BODY;
      ensure(o.lh || LH);
      var top = y;
      if (right) {
        font(false, false); size(o.rightSize || BODY);
        pdf.text(clean(right), R, base(s), { align: 'right' });
        size(s);
      }
      var rw = right ? (font(false, false), size(o.rightSize || BODY), pdf.getTextWidth(clean(right)) + 12) : 0;
      y = top;
      rich(leftSegs, L, W - rw, { size: s, lh: o.lh || LH });
    }

    function bullet(segs, indent, right) {
      var bx = L + (indent === undefined ? 22 : indent), tx = bx + 14, rx = right || R;
      var h = rich(segs, tx, rx - tx, { draw: false });
      ensure(Math.min(h, LH * 2));
      pdf.setFillColor(0, 0, 0);
      pdf.rect(bx, y + 3.6, 2.8, 2.8, 'F');
      rich(segs, tx, rx - tx);
    }
    // "Stack: a, b" -> bold label, like "Key Skills:" in the original
    function boldLabel(segs) {
      var first = segs[0];
      if (!first || first.b) return segs;
      var m = /^(\s*Stack:)(.*)$/.exec(first.t);
      if (!m) return segs;
      return [{ t: m[1], b: true }, Object.assign({}, first, { t: m[2] })].concat(segs.slice(1));
    }

    function heading(t) {
      ensure(14 + 22 + LH * 2);           // keep a title with at least its first lines
      y += 8;
      font(false, false); size(12);
      pdf.text(t.toUpperCase(), L, base(12));
      y += 19;
    }

    function job(j) {
      ensure(LH * 4);
      // Several roles at one employer (UniFil): org on top, each role below.
      var rolesOnly = j.subs.length > 0 && !j.bullets.length && !j.desc.length;
      if (rolesOnly) {
        // e.g. "UniFil - Centro Universitário Filadélfia", like "GiftPro - SaaS"
        row([{ t: j.role, b: true }, { t: ' - ', b: true }, { t: j.org, b: true, i: true, url: j.orgUrl }], j.place, { size: 11.5, lh: 14 });
        j.subs.forEach(function (s) {
          row(plain(s.role, { i: true }), s.date, { lh: 13 });
          s.bullets.forEach(function (b) { bullet(boldLabel(b)); });
        });
      } else {
        row(plain(j.org, { b: true, url: j.orgUrl }), j.place, { size: 11.5, lh: 14 });
        row(plain(j.role, { i: true }), j.date, { lh: 13 });
        j.desc.forEach(function (d) { y += 1; rich(d, L, W); y += 3; });
        j.bullets.forEach(function (b) { bullet(boldLabel(b)); });
        // grouped lists such as "Technologies" and "Clients"
        j.subs.forEach(function (s) {
          ensure(3 + LH * 3);              // keep the title with its first lines
          y += 3;
          rich(plain(s.role, { b: true }), L, W);
          s.bullets.forEach(function (b) { bullet(boldLabel(b)); });
        });
      }
      y += 5;
    }

    // Two-column blocks: [{title, body: [segs...], underline}]; a block may be
    // an array of blocks stacked in the same column.
    function columns(blocks) {
      var G = 14, CW = (W - G) / 2, X2 = L + CW + G;
      function blockH(b) {
        if (Array.isArray(b)) return b.reduce(function (h, x, k) { return h + blockH(x) + (k ? 10 : 0); }, 0);
        var h = 14;
        b.body.forEach(function (segs) { h += rich(segs, 0, CW, { draw: false, boldAsUnderline: b.underline }) + (b.gap || 0); });
        return h;
      }
      function drawBlock(b, x) {
        if (Array.isArray(b)) { b.forEach(function (x2, k) { if (k) y += 10; drawBlock(x2, x); }); return; }
        font(true, false); size(BODY + 0.5);
        pdf.text(b.title.toUpperCase(), x, base(BODY + 0.5));
        y += 14;
        b.body.forEach(function (segs) { rich(segs, x, CW, { boldAsUnderline: b.underline }); y += b.gap || 0; });
      }
      for (var i = 0; i < blocks.length; i += 2) {
        var a = blocks[i], b = blocks[i + 1];
        var h = Math.max(blockH(a), b ? blockH(b) : 0);
        ensure(Math.min(h, PH - TOP - BOTTOM));
        var top = y;
        drawBlock(a, L); var endA = y;
        if (b) { y = top; drawBlock(b, X2); }
        y = Math.max(endA, y) + 5;
      }
    }

    // ---- Header ----
    font(true, false); size(18);
    pdf.text(cv.name, PW / 2, base(18), { align: 'center' });
    y += 24;
    if (cv.headline) {
      font(false, true); size(10.5);
      pdf.text(cv.headline, PW / 2, base(10.5), { align: 'center', maxWidth: W });
      y += 18;
    }
    var gh = (cv.links.github || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/?$/, '/');
    var li = (cv.links.linkedin || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/?$/, '/');
    font(false, false); size(BODY);
    if (cv.links.email) {
      pdf.text(cv.links.email, L, base(BODY));
      pdf.link(L, y, pdf.getTextWidth(cv.links.email), LH, { url: 'mailto:' + cv.links.email });
    }
    if (gh) {
      pdf.text(gh, R, base(BODY), { align: 'right' });
      pdf.link(R - pdf.getTextWidth(gh), y, pdf.getTextWidth(gh), LH, { url: cv.links.github });
    }
    y += LH + 1;
    pdf.text(cv.location, L, base(BODY));
    if (cv.languages.length) {
      // "Portuguese ▪ English" with a small square, centred
      var parts = cv.languages, sep = 14;
      var total = parts.reduce(function (s, p) { return s + pdf.getTextWidth(p); }, 0) + sep * (parts.length - 1);
      var cx = PW / 2 - total / 2;
      parts.forEach(function (p, k) {
        pdf.text(p, cx, base(BODY));
        cx += pdf.getTextWidth(p);
        if (k < parts.length - 1) { pdf.rect(cx + sep / 2 - 1.4, y + 4.2, 2.8, 2.8, 'F'); cx += sep; }
      });
    }
    if (li) {
      pdf.text(li, R, base(BODY), { align: 'right' });
      pdf.link(R - pdf.getTextWidth(li), y, pdf.getTextWidth(li), LH, { url: cv.links.linkedin });
    }
    y += LH + 4;

    // ---- Summary ----
    if (cv.summary.length) {
      heading('Summary');
      cv.summary.forEach(function (p) { rich(p, L, W); y += 4; });
    }

    // ---- Education ----
    if (cv.education.length) {
      heading('Education');
      cv.education.forEach(function (e) {
        ensure(LH * 3);
        row(plain(e.school, { b: true }), e.date, { size: 11.5, lh: 14 });
        rich(plain(e.degree, { i: true }), L, W);
        y += 5;
      });
    }

    // ---- Experience / Volunteer ----
    if (cv.experience.length) { heading('Experience'); cv.experience.forEach(job); }
    if (cv.volunteer.length) { heading('Volunteer work'); cv.volunteer.forEach(job); }

    // ---- Skills (two columns) ----
    if (cv.skills.length) {
      heading('Skills');
      columns(cv.skills.map(function (s) { return { title: s.area, body: [plain(s.items)] }; }));
    }

    // ---- Awards, certifications, languages (two columns) ----
    // Left column: awards with languages under them; right: certifications
    var leftCol = [], extra = [];
    if (cv.awards.length) leftCol.push({ title: 'Awards', body: cv.awards, underline: true, gap: 3 });
    if (cv.languageList.length) leftCol.push({ title: 'Languages', body: cv.languageList });
    if (leftCol.length) extra.push(leftCol);
    if (cv.certifications.length) extra.push({ title: 'Certifications and courses', body: cv.certifications });
    if (extra.length) { y += 6; columns(extra); }

    // ---- Projects ----
    if (cv.projects.length) {
      heading('Selected projects');
      // two columns of short bullets; project name in bold, still a link
      var items = cv.projects.map(function (p) {
        return p.map(function (s) { return s.url ? Object.assign({}, s, { b: true }) : s; });
      });
      var half = Math.ceil(items.length / 2), mid = L + W / 2;
      var cols = [
        { items: items.slice(0, half), indent: 10, right: mid - 6 },
        { items: items.slice(half), indent: W / 2 + 6, right: R }
      ];
      // each column flows on its own; keep the pair on one page if it fits
      var colH = cols.map(function (c) {
        var tx = L + c.indent + 14;
        return c.items.reduce(function (h, it) { return h + rich(it, tx, c.right - tx, { draw: false }); }, 0);
      });
      ensure(Math.min(Math.max.apply(null, colH), PH - TOP - BOTTOM));
      var top = y, end = y;
      cols.forEach(function (c) {
        y = top;
        c.items.forEach(function (it) { bullet(it, c.indent, c.right); });
        end = Math.max(end, y);
      });
      y = end;
    }

    pdf.setProperties({
      title: cv.name + ' — CV',
      author: cv.name,
      subject: cv.headline,
      creator: location.origin + location.pathname
    });
    return pdf;
  }

  function loadJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = JSPDF_SRC; s.async = true;
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function toast(msg) {
    var t = document.getElementById('toast'), bar = document.querySelector('.bar');
    if (!t) return;
    if (bar) t.style.top = (bar.getBoundingClientRect().bottom + 12) + 'px';
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.classList.remove('show'); }, 2500);
  }

  var btn = document.getElementById('download-pdf');
  if (!btn) return;
  btn.addEventListener('click', function () {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    loadJsPDF()
      .then(function () { build(readCV()).save(FILE_NAME); toast('PDF downloaded ✓'); })
      .catch(function (e) { console.error(e); toast("Sorry, couldn't create the PDF"); })
      .then(function () { btn.removeAttribute('aria-busy'); });
  });

  // exposed for testing
  window.__cvPdf = { readCV: readCV, build: build, load: loadJsPDF };
})();
