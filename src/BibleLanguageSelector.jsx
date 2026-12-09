import React, { useEffect, useMemo, useRef, useState } from "react";
import bibleCatalog from "./data/bible-offline-catalog.json";
import bibleVref from "./data/bible-vref.txt?raw";

const BOOK_TO_OSIS = {
  genesis:"GEN", exodus:"EXO", leviticus:"LEV", numbers:"NUM", deuteronomy:"DEU",
  joshua:"JOS", judges:"JDG", ruth:"RUT", "1 samuel":"1SA", "2 samuel":"2SA",
  "1 kings":"1KI", "2 kings":"2KI", "1 chronicles":"1CH", "2 chronicles":"2CH",
  ezra:"EZR", nehemiah:"NEH", esther:"EST", job:"JOB", psalms:"PSA", proverbs:"PRO",
  ecclesiastes:"ECC", "song of solomon":"SNG", isaiah:"ISA", jeremiah:"JER",
  lamentations:"LAM", ezekiel:"EZK", daniel:"DAN", hosea:"HOS", joel:"JOL",
  amos:"AMO", obadiah:"OBA", jonah:"JON", micah:"MIC", nahum:"NAM",
  habakkuk:"HAB", zephaniah:"ZEP", haggai:"HAG", zechariah:"ZEC", malachi:"MAL",
  matthew:"MAT", mark:"MRK", luke:"LUK", john:"JHN", acts:"ACT", romans:"ROM",
  "1 corinthians":"1CO", "2 corinthians":"2CO", galatians:"GAL", ephesians:"EPH",
  philippians:"PHP", colossians:"COL", "1 thessalonians":"1TH", "2 thessalonians":"2TH",
  "1 timothy":"1TI", "2 timothy":"2TI", titus:"TIT", philemon:"PHM", hebrews:"HEB",
  james:"JAS", "1 peter":"1PE", "2 peter":"2PE", "1 john":"1JN", "2 john":"2JN",
  "3 john":"3JN", jude:"JUD", revelation:"REV"
};

function normalizeName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

function buildReferenceIndex(source) {
  const index = new Map();
  source.split(/\r?\n/).forEach((line, lineIndex) => {
    const match = line.trim().match(/^([A-Z0-9]{3})\s+(\d+):(\d+)$/);
    if (!match) return;
    const key = match[1] + ":" + Number(match[2]);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push({ lineIndex, verse: Number(match[3]) });
  });
  return index;
}

function getChapterFromText(source, book, chapter, referenceIndex) {
  const osis = BOOK_TO_OSIS[normalizeName(book)];
  if (!osis || !source || !referenceIndex) return [];
  const lines = source.replace(/\r/g, "").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const references = referenceIndex.get(osis + ":" + Number(chapter)) || [];
  return references.map(reference => String(lines[reference.lineIndex] || "").trim())
    .filter(verse => verse && verse !== "<range>");
}

async function readBundledBible(fileName) {
  if (window.churchStudio?.readBibleFile) {
    return window.churchStudio.readBibleFile(fileName);
  }
  const url = import.meta.env.BASE_URL + "bibles/" + encodeURIComponent(fileName) + ".gz";
  const response = await fetch(url);
  if (!response.ok) throw new Error("Bundled Bible file is missing (" + response.status + "). Rebuild PRIMORA to restore its offline Bible packs.");
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot open the compressed offline Bible pack. Use the PRIMORA desktop application.");
  }
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

export default function BibleLanguageSelector({ book, chapter, onVerses, onName }) {
  const [language, setLanguage] = useState("English");
  const [translationId, setTranslationId] = useState("KJV");
  const [status, setStatus] = useState("King James Version is included with PRIMORA.");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const textCache = useRef(new Map());

  const referenceIndex = useMemo(() => buildReferenceIndex(bibleVref), []);
  const languages = useMemo(() => {
    const all = [...new Set(bibleCatalog.translations.map(item => item.language))];
    const priority = ["English", "Igbo", "Hausa", "Arabic, Standard"];
    const preferred = priority.map(name => all.find(item => normalizeName(item) === normalizeName(name))).filter(Boolean);
    return [...preferred, ...all.filter(item => !preferred.includes(item)).sort((a, b) => a.localeCompare(b))];
  }, []);

  const options = useMemo(() => bibleCatalog.translations
    .filter(item => normalizeName(item.language) === normalizeName(language))
    .sort((a, b) => a.title.localeCompare(b.title)), [language]);

  const selectedTranslation = useMemo(
    () => bibleCatalog.translations.find(item => item.id === translationId),
    [translationId]
  );

  useEffect(() => {
    let active = true;
    setError("");
    if (translationId === "KJV") {
      onVerses(null);
      onName("King James Version (KJV · bundled offline)");
      setStatus("King James Version is included with PRIMORA and works offline.");
      setBusy(false);
      return () => { active = false; };
    }
    if (!selectedTranslation) {
      onVerses(null);
      setStatus("Choose a bundled Bible translation.");
      setBusy(false);
      return () => { active = false; };
    }

    setBusy(true);
    onVerses(null);
    setStatus("Opening " + selectedTranslation.shortTitle + " from PRIMORA's offline library…");
    const load = async () => {
      try {
        let text = textCache.current.get(selectedTranslation.file);
        if (!text) {
          text = await readBundledBible(selectedTranslation.file);
          if (!active) return;
          textCache.current.set(selectedTranslation.file, text);
        }
        const verses = getChapterFromText(text, book, chapter, referenceIndex);
        if (!active) return;
        onName(selectedTranslation.title || selectedTranslation.shortTitle);
        if (!verses.length) {
          onVerses(null);
          setError(book + " " + chapter + " is not included in this edition.");
          setStatus("Offline edition available · this passage is not part of this translation.");
        } else {
          onVerses(verses);
          setStatus("Offline Bible ready · " + verses.length + " verses loaded from the installed app.");
        }
      } catch (e) {
        if (!active) return;
        onVerses(null);
        setError(e.message || "Could not read the bundled offline Bible.");
        setStatus("The offline Bible pack could not be opened.");
      } finally {
        if (active) setBusy(false);
      }
    };
    load();
    return () => { active = false; };
  }, [translationId, selectedTranslation, book, chapter, referenceIndex, onVerses, onName]);

  const changeLanguage = value => {
    setLanguage(value);
    setError("");
    onVerses(null);
    if (normalizeName(value) === "english") {
      setTranslationId("KJV");
      onName("King James Version (KJV · bundled offline)");
      setStatus("King James Version is included with PRIMORA and works offline.");
      return;
    }
    const first = bibleCatalog.translations
      .filter(item => normalizeName(item.language) === normalizeName(value))
      .sort((a, b) => a.title.localeCompare(b.title))[0];
    setTranslationId(first?.id || "");
    onName(first?.title || value + " Bible");
    setStatus(first ? "Opening the bundled " + first.shortTitle + " translation." : "No bundled translation is listed for this language.");
  };

  return <div className="bible-language-tools">
    <div className="bible-language-row">
      <label>Bible language / dialect · {languages.length + 1} available
        <select value={language} onChange={e => changeLanguage(e.target.value)}>
          {languages.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <label>Bible translation
        <select value={translationId} onChange={e => setTranslationId(e.target.value)}>
          {normalizeName(language) === "english" && <option value="KJV">King James Version · bundled offline</option>}
          {options.map(item => <option key={item.id} value={item.id}>{item.shortTitle} · {item.numberOfBooks} books</option>)}
        </select>
      </label>
    </div>

    {selectedTranslation && <div className="bible-translation-meta">
      <span>{selectedTranslation.numberOfBooks >= 66 ? "Full Bible edition" : "Partial edition"} · {selectedTranslation.numberOfBooks} books</span>
      <span>OT: {selectedTranslation.otBooks} · NT: {selectedTranslation.ntBooks}</span>
      <span>{selectedTranslation.textDirection === "rtl" ? "Right-to-left" : "Left-to-right"}</span>
      {selectedTranslation.dialect && <span>Dialect: {selectedTranslation.dialect}</span>}
      {selectedTranslation.copyright && <span>{selectedTranslation.copyright}</span>}
      {selectedTranslation.licenseType && <span>Licence: {selectedTranslation.licenseType === "Public Domain" ? "Public Domain" : "CC " + selectedTranslation.licenseType.toUpperCase() + (selectedTranslation.licenseVersion ? " " + selectedTranslation.licenseVersion : "")}</span>}
      {selectedTranslation.licenseUrl && <a href={selectedTranslation.licenseUrl} target="_blank" rel="noreferrer">Licence terms</a>}
      {selectedTranslation.sourceUrl && <a href={selectedTranslation.sourceUrl} target="_blank" rel="noreferrer">Source text</a>}
    </div>}

    <div className="bible-language-status">
      <span>PRIMORA offline library · {bibleCatalog.languageCount} bundled languages · {bibleCatalog.translationCount} editions</span>
      <span>{status}</span>
      {translationId === "KJV" && <strong>Offline ready</strong>}
      {!busy && selectedTranslation && !error && <strong>Bundled offline</strong>}
    </div>

    {busy && <div className="bible-language-status"><span>Loading from local application files…</span></div>}
    {error && <span className="translation-error">{error}</span>}
    <span className="hint">These Bible texts are included in the PRIMORA installation. No Bible API, online translation request, or per-language download is used while the app is running. Each edition retains its original copyright and licence.</span>
  </div>;
}
