/*
 * Generazione locale di un file Word .docx senza dipendenze esterne.
 * Un DOCX è un archivio ZIP con documenti XML Office Open XML.
 * Funziona in browser e in Node per i test automatici.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QuizDocx = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const encoder = new TextEncoder();

  function xmlEscape(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function run(text, opts) {
    opts = opts || {};
    const props = [];
    if (opts.bold) props.push('<w:b/>');
    if (opts.italic) props.push('<w:i/>');
    if (opts.color) props.push('<w:color w:val="' + opts.color + '"/>');
    if (opts.size) props.push('<w:sz w:val="' + opts.size + '"/>');
    if (opts.font) props.push('<w:rFonts w:ascii="' + opts.font + '" w:hAnsi="' + opts.font + '"/>');
    const rPr = props.length ? '<w:rPr>' + props.join('') + '</w:rPr>' : '';
    return '<w:r>' + rPr + '<w:t xml:space="preserve">' + xmlEscape(text) + '</w:t></w:r>';
  }

  function paragraph(runs, opts) {
    opts = opts || {};
    const p = [];
    if (opts.style) p.push('<w:pStyle w:val="' + opts.style + '"/>');
    if (opts.keepNext) p.push('<w:keepNext/>');
    if (opts.keepLines) p.push('<w:keepLines/>');
    if (opts.left) p.push('<w:ind w:left="' + opts.left + '"/>');
    if (opts.bottomBorder) {
      p.push('<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="8" w:color="D9E1EA"/></w:pBdr>');
    }
    return '<w:p><w:pPr>' + p.join('') + '</w:pPr>' + runs + '</w:p>';
  }

  function stylesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:lang w:val="it-IT"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="243247"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:before="80" w:after="70"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:color w:val="183B56"/><w:sz w:val="44"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:after="70"/></w:pPr><w:rPr><w:color w:val="596579"/><w:sz w:val="19"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Identity"><w:name w:val="Identity"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="150" w:after="100"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Instructions"><w:name w:val="Instructions"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="30" w:after="180"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="8" w:color="D9E1EA"/></w:pBdr></w:pPr><w:rPr><w:i/><w:color w:val="596579"/><w:sz w:val="20"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Question"><w:name w:val="Question"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="180" w:after="55"/></w:pPr><w:rPr><w:b/><w:color w:val="183B56"/><w:sz w:val="23"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="AnswerOption"><w:name w:val="Answer option"/><w:basedOn w:val="Normal"/><w:pPr><w:keepLines/><w:spacing w:after="45" w:line="250" w:lineRule="auto"/><w:ind w:left="360"/></w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:style>' +
      '</w:styles>';
  }

  function documentXml(questions, settings) {
    const items = [];
    items.push(paragraph(run('Test di prova'), { style: 'Title' }));

    const timeLabel = settings.mode === 'timed'
      ? String(Number(settings.timeLimit) || 20) + ' secondi per domanda'
      : 'senza limite di tempo';
    const speedLabel = settings.speedBonus ? 'attivo' : 'non attivo';
    const orderLabel = settings.shuffleQuestions ? 'casuale' : 'ordine del file';
    const meta = questions.length + (questions.length === 1 ? ' domanda' : ' domande') +
      '  |  Tempo: ' + timeLabel +
      '  |  Bonus velocità: ' + speedLabel +
      '  |  Ordine domande: ' + orderLabel;
    items.push(paragraph(run(meta), { style: 'Meta' }));

    items.push(paragraph(
      run('Nome e cognome: ', { bold: true }) + run('__________________________________    ') +
      run('Data: ', { bold: true }) + run('________________'),
      { style: 'Identity' }
    ));
    items.push(paragraph(run('Indica una sola risposta per ogni domanda.'), { style: 'Instructions' }));

    questions.forEach(function (q, index) {
      if (!q || typeof q.text !== 'string' || !q.text.trim()) throw new Error('Testo di una domanda mancante.');
      if (!Array.isArray(q.options) || q.options.length < 2) throw new Error('Una domanda non contiene abbastanza opzioni.');
      const number = String(index + 1) + '. ';
      items.push(paragraph(run(number, { bold: true }) + run(q.text), { style: 'Question', keepNext: true, keepLines: true }));
      q.options.forEach(function (option, optionIndex) {
        const letter = String.fromCharCode(65 + optionIndex) + ') ';
        items.push(paragraph(
          run(letter, { bold: true, color: '183B56' }) + run(option),
          { style: 'AnswerOption', keepNext: optionIndex < q.options.length - 1, keepLines: true, left: 360 }
        ));
      });
    });

    const footerRef = '<w:footerReference w:type="default" r:id="rId2"/>';
    const section =
      '<w:sectPr>' + footerRef +
      '<w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1134" w:right="1275" w:bottom="1134" w:left="1275" w:header="720" w:footer="720" w:gutter="0"/>' +
      '</w:sectPr>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<w:body>' + items.join('') + section + '</w:body></w:document>';
  }

  function footerXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="100"/></w:pPr>' +
      '<w:r><w:rPr><w:color w:val="7A8494"/><w:sz w:val="18"/></w:rPr><w:t>Pagina </w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:t>1</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '</w:p></w:ftr>';
  }

  const crcTable = (function () {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  }());

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function zipStore(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const date = new Date();
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const dosDate = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();

    files.forEach(function (file) {
      const name = encoder.encode(file.name);
      const data = encoder.encode(file.text);
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length + data.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filenames
      lv.setUint16(8, 0, true);      // no compression (STORE)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      local.set(data, 30 + name.length);
      localParts.push(local);

      const central = new Uint8Array(46 + name.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      central.set(name, 46);
      centralParts.push(central);
      offset += local.length;
    });

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const total = offset + centralSize + end.length;
    const out = new Uint8Array(total);
    let at = 0;
    localParts.forEach(function (part) { out.set(part, at); at += part.length; });
    centralParts.forEach(function (part) { out.set(part, at); at += part.length; });
    out.set(end, at);
    return out;
  }

  function buildDocx(input) {
    input = input || {};
    const questions = input.questions;
    const settings = input.settings || {};
    if (!Array.isArray(questions) || !questions.length) throw new Error('Non ci sono domande da esportare.');
    if (questions.length > 500) throw new Error('Il documento può contenere al massimo 500 domande.');

    const files = [
      {
        name: '[Content_Types].xml',
        text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
          '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
          '</Types>',
      },
      {
        name: '_rels/.rels',
        text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
      },
      {
        name: 'word/document.xml',
        text: documentXml(questions, settings),
      },
      {
        name: 'word/_rels/document.xml.rels',
        text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
          '</Relationships>',
      },
      {
        name: 'word/styles.xml',
        text: stylesXml(),
      },
      {
        name: 'word/footer1.xml',
        text: footerXml(),
      },
    ];
    return zipStore(files);
  }

  return { buildDocx, MIME };
}));
