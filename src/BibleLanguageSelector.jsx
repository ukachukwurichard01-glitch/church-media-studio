import React, { useEffect, useMemo, useState } from "react";
import bibleCatalog from "./data/bible-catalog.json";
import bibleVref from "./data/bible-vref.txt?raw";

const REPOSITORY_RAW = "https://raw.githubusercontent.com/BibleNLP/ebible/main/corpus/";
const DB_NAME = "primora-bible-repository-offline";
const STORE_NAME = "translations";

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

function openBibleDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("Offline storage is not available on this device."));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open offline Bible storage."));
  });
}

async function dbRequest(mode, operation) {
  const db = await openBibleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const request = operation(tx.objectStore(STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Offline Bible storage request failed."));
    tx.oncomplete = () => db.close();
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("Offline Bible storage was interrupted.")); };
  });
}

const readRecord = key => dbRequest("readonly", store => store.get(key));
const saveRecord = record => dbRequest("readwrite", store => store.put(record));
const readAllRecords = () => dbRequest("readonly", store => store.getAll());
const deleteRecord = key => dbRequest("readwrite", store => store.delete(key));

export default function BibleLanguageSelector({ book, chapter, onVerses, onName }) {
  const [language, setLanguage] = useState("English");
  const [translationId, setTranslationId] = useState("KJV");
  const [status, setStatus] = useState("King James Version is included with PRIMORA.");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedOffline, setSavedOffline] = useState(true);
  const [packs, setPacks] = useState([]);
  const [storageInfo, setStorageInfo] = useState({ bytes: 0, quota: 0 });

  const referenceIndex = useMemo(() => buildReferenceIndex(bibleVref), []);
  const languages = useMemo(() => {
    const all = [...new Set(bibleCatalog.translations.map(item => item.language))];
    const priority = ["English", "Igbo", "Hausa", "Yoruba", "Nigerian Pidgin"];
    const preferred = priority.map(name => all.find(item => normalizeName(item) === normalizeName(name))).filter(Boolean);
    const remaining = all.filter(item => !preferred.includes(item)).sort((a, b) => a.localeCompare(b));
    return [...preferred, ...remaining];
  }, []);

  const options = useMemo(() => bibleCatalog.translations
    .filter(item => normalizeName(item.language) === normalizeName(language))
    .sort((a, b) => a.title.localeCompare(b.title)), [language]);

  const selectedTranslation = useMemo(
    () => bibleCatalog.translations.find(item => item.id === translationId),
    [translationId]
  );

  const refreshPacks = async () => {
    try {
      const records = await readAllRecords();
      setPacks(records.map(record => ({
        key: record.key,
        translationName: record.translationName,
        language: record.language,
        savedAt: record.savedAt,
        byteLength: record.byteLength || 0
      })));
      const bytes = records.reduce((sum, record) => sum + (record.byteLength || new Blob([record.text || ""]).size), 0);
      const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : {};
      setStorageInfo({ bytes, quota: estimate.quota || 0 });
    } catch {
      setPacks([]);
    }
  };

  useEffect(() => {
    refreshPacks();
  }, []);

  useEffect(() => {
    let active = true;
    setError("");
    setBusy(false);

    if (translationId === "KJV") {
      onVerses(null);
      onName("King James Version (KJV · bundled offline)");
      setSavedOffline(true);
      setStatus("King James Version is included with PRIMORA and works offline.");
      return () => { active = false; };
    }

    if (!selectedTranslation) {
      onVerses(null);
      setSavedOffline(false);
      setStatus("Choose a Bible translation.");
      return () => { active = false; };
    }

    setBusy(true);
    readRecord(translationId).then(record => {
      if (!active) return;
      if (!record?.text) {
        onVerses(null);
        setSavedOffline(false);
        setStatus(navigator.onLine
          ? "Ready to download this translation from the GitHub Bible repository."
          : "This translation has not been downloaded to this device yet.");
        return;
      }
      const verses = getChapterFromText(record.text, book, chapter, referenceIndex);
      if (!verses.length) {
        onVerses(null);
        setError(book + " " + chapter + " is not included in this edition.");
        setSavedOffline(true);
        setStatus("Offline translation available · this passage is not in the source edition.");
        return;
      }
      onVerses(verses);
      onName(record.translationName || selectedTranslation.title);
      setSavedOffline(true);
      setStatus("Offline Bible ready · " + verses.length + " verses loaded from this device.");
    }).catch(e => {
      if (!active) return;
      onVerses(null);
      setSavedOffline(false);
      setError(e.message || "Could not read the offline Bible pack.");
      setStatus("Offline Bible storage unavailable.");
    }).finally(() => {
      if (active) setBusy(false);
    });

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
    setStatus(first ? "Select Download to save " + first.shortTitle + " for offline reading." : "No downloadable translation is listed for this language.");
  };

  const downloadSelectedTranslation = async () => {
    if (!selectedTranslation) return;
    if (!navigator.onLine) {
      setError("Connect to the internet to download this translation. Downloaded translations work offline afterwards.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("Downloading " + selectedTranslation.shortTitle + " from the public GitHub repository…");
    try {
      const response = await fetch(REPOSITORY_RAW + encodeURIComponent(selectedTranslation.file));
      if (!response.ok) throw new Error("The repository file could not be downloaded (HTTP " + response.status + ").");
      const text = await response.text();
      const lineCount = text.replace(/\r/g, "").split("\n").filter((line, index, all) => !(index === all.length - 1 && line === "")).length;
      const expectedLines = bibleVref.trimEnd().split(/\r?\n/).length;
      if (lineCount !== expectedLines) throw new Error("This repository file does not match PRIMORA’s verse-reference index, so it was not saved.");
      const record = {
        key: selectedTranslation.id,
        translationId: selectedTranslation.translationId,
        translationName: selectedTranslation.title,
        language: selectedTranslation.language,
        file: selectedTranslation.file,
        copyright: selectedTranslation.copyright,
        licenseType: selectedTranslation.licenseType,
        licenseVersion: selectedTranslation.licenseVersion,
        licenseUrl: selectedTranslation.licenseUrl,
        sourceUrl: selectedTranslation.sourceUrl,
        savedAt: new Date().toISOString(),
        byteLength: new Blob([text]).size,
        text
      };
      await saveRecord(record);
      await refreshPacks();
      const verses = getChapterFromText(text, book, chapter, referenceIndex);
      onName(selectedTranslation.title);
      setSavedOffline(true);
      if (!verses.length) {
        onVerses(null);
        setStatus("Downloaded and saved offline · this edition does not contain " + book + " " + chapter + ". Choose a book included in this translation.");
        return;
      }
      onVerses(verses);
      setStatus("Downloaded successfully · " + lineCount.toLocaleString() + " verse-reference rows · ready for offline use.");
    } catch (e) {
      setError(e.message || "Could not download this Bible translation.");
      setStatus("Translation download did not complete.");
    } finally {
      setBusy(false);
    }
  };

  const removePack = async pack => {
    if (!window.confirm("Remove " + pack.translationName + " from this device?")) return;
    try {
      await deleteRecord(pack.key);
      await refreshPacks();
      if (translationId === pack.key) {
        onVerses(null);
        setSavedOffline(false);
      }
      setStatus("Offline translation removed from this device.");
    } catch (e) {
      setError(e.message || "Could not remove this offline translation.");
    }
  };

  return <div className="bible-language-tools">
    <div className="bible-language-row">
      <label>Bible language / dialect · {languages.length} entries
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
      {selectedTranslation.licenseType && <span>Licence: CC {selectedTranslation.licenseType.toUpperCase()}{selectedTranslation.licenseVersion ? " " + selectedTranslation.licenseVersion : ""}</span>}
      {selectedTranslation.licenseUrl && <a href={selectedTranslation.licenseUrl} target="_blank" rel="noreferrer">Licence terms</a>}
      <a href={selectedTranslation.sourceUrl} target="_blank" rel="noreferrer">Source text on GitHub</a>
    </div>}

    <div className="bible-language-status">
      <span>Repository catalogue · {bibleCatalog.languageCount} language codes · {bibleCatalog.translationCount} translations</span>
      <span>{status}</span>
      {savedOffline && <strong>Offline ready</strong>}
    </div>

    <div className="bible-language-actions">
      {selectedTranslation && <button type="button" className="primary-btn" onClick={downloadSelectedTranslation} disabled={busy || !navigator.onLine}>
        {busy ? "Downloading…" : (packs.some(pack => pack.key === translationId) ? "↻ Refresh offline translation" : "↓ Download translation for offline use")}
      </button>}
      {translationId === "KJV" && <span className="hint">KJV is already bundled with PRIMORA.</span>}
      {selectedTranslation && <span className="hint">The Bible text is downloaded from GitHub, stored locally, and then available without internet. No Bible API is used.</span>}
    </div>

    <div className="bible-language-status">
      <span>Local Bible storage: {(storageInfo.bytes / 1048576).toFixed(2)} MB{storageInfo.quota ? " · estimated device quota " + (storageInfo.quota / 1073741824).toFixed(1) + " GB" : ""}</span>
      <span>Verse reference index: {bibleVref.trimEnd().split(/\r?\n/).length.toLocaleString()} references</span>
    </div>

    {packs.length > 0 && <div className="bible-offline-packs">
      <strong>Downloaded translations ({packs.length})</strong>
      {packs.map(pack => <div className="bible-offline-pack" key={pack.key}>
        <span>{pack.translationName} · {pack.language} · {(pack.byteLength / 1048576).toFixed(2)} MB</span>
        <button type="button" className="secondary-btn" onClick={() => removePack(pack)}>Remove</button>
      </div>)}
    </div>}

    {error && <span className="translation-error">{error}</span>}
    <span className="hint">PRIMORA’s catalogue and verse index are bundled locally. Bible text is sourced from the public BibleNLP/eBible repository. Each translation keeps its own copyright and licence conditions; check those terms before redistribution or commercial use.</span>
  </div>;
}
