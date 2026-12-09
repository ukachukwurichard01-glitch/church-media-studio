import React, { useEffect, useMemo, useState } from "react";

const API = "https://bible.helloao.org/api";
const CATALOG_CACHE_KEY = "primora-bible-catalog-v1";
const DB_NAME = "primora-bible-offline";
const STORE_NAME = "chapters";

function openBibleDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("Offline storage is not available in this browser."));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open offline Bible storage."));
  });
}

async function readCachedChapter(key) {
  const db = await openBibleDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function saveCachedChapter(record) {
  const db = await openBibleDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(record);
    request.onsuccess = () => { db.close(); resolve(true); };
    request.onerror = () => { db.close(); reject(request.error || new Error("Could not save this chapter offline.")); };
  });
}

function extractVerses(data) {
  const content = data?.chapter?.content || data?.content || [];
  return content.filter(item => item.type === "verse" || (item.verse && item.text))
    .map(item => Array.isArray(item.text) ? item.text.map(part => part.text || "").join("") : String(item.text || ""));
}

function normalizeName(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export default function BibleLanguageSelector({ book, chapter, onVerses, onName }) {
  const [translations, setTranslations] = useState([]);
  const [language, setLanguage] = useState("English");
  const [translationId, setTranslationId] = useState("KJV");
  const [status, setStatus] = useState("Offline KJV Bible selected");
  const [error, setError] = useState("");
  const [catalogStatus, setCatalogStatus] = useState("Loading language catalogue…");
  const [busy, setBusy] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  useEffect(() => {
    let active = true;
    const cached = (() => {
      try { return JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) || "null"); }
      catch { return null; }
    })();
    if (Array.isArray(cached) && cached.length) {
      setTranslations(cached);
      setCatalogStatus("Language catalogue available · " + cached.length + " translations cached");
    }
    fetch(API + "/available_translations.json")
      .then(response => { if (!response.ok) throw new Error("The online Bible catalogue could not be loaded."); return response.json(); })
      .then(data => {
        if (!active) return;
        const all = (data.translations || []).filter(t =>
          t.id && (t.availableFormats || []).includes("json") && (t.languageEnglishName || t.languageName)
        );
        setTranslations(all);
        localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(all));
        setCatalogStatus("Live catalogue loaded · " + all.length + " translations");
        setError("");
      })
      .catch(e => {
        if (!active) return;
        setCatalogStatus(cached?.length ? "Using saved language catalogue · connect to refresh" : "Catalogue unavailable · connect to load languages");
        if (!cached?.length) setError(e.message || "Bible catalogue unavailable.");
      });
    return () => { active = false; };
  }, []);

  const languages = useMemo(() => {
    const names = new Map();
    translations.forEach(t => {
      const name = String(t.languageEnglishName || t.languageName || "").trim();
      if (name) names.set(name.toLowerCase(), name);
    });
    const all = [...names.values()];
    const priority = ["English", "Igbo", "Hausa", "Yoruba"];
    const preferred = priority.filter(name => all.some(x => x.toLowerCase() === name.toLowerCase()));
    const remaining = all.filter(name => !preferred.some(x => x.toLowerCase() === name.toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
    return [...preferred, ...remaining].slice(0, 100);
  }, [translations]);

  const options = useMemo(() => translations.filter(t =>
    String(t.languageEnglishName || t.languageName || "").toLowerCase() === language.toLowerCase()
  ), [translations, language]);

  const selectedTranslation = useMemo(() =>
    translations.find(t => String(t.id) === translationId), [translations, translationId]);

  useEffect(() => {
    let active = true;
    setSavedOffline(false);
    if (!translationId || translationId === "KJV") {
      onVerses(null);
      onName("King James Version (KJV · offline)");
      setStatus("Offline KJV Bible selected");
      setError("");
      return () => { active = false; };
    }
    const translation = translations.find(t => String(t.id) === translationId);
    if (!translation) return () => { active = false; };

    const load = async () => {
      setBusy(true);
      setError("");
      const key = translationId + ":" + normalizeName(book) + ":" + chapter;
      try {
        const cached = await readCachedChapter(key).catch(() => null);
        if (cached?.verses?.length) {
          if (!active) return;
          onVerses(cached.verses);
          onName(translation.name || translation.englishName || translationId);
          setSavedOffline(true);
          setStatus("Offline chapter ready · " + cached.verses.length + " verses");
        }
        if (!navigator.onLine) {
          if (!cached?.verses?.length) throw new Error("This chapter is not saved offline. Connect to the internet and load it first.");
          return;
        }
        setStatus("Loading " + (translation.name || translationId) + "…");
        const bookResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/books.json");
        if (!bookResponse.ok) throw new Error("This translation's book list is unavailable.");
        const bookData = await bookResponse.json();
        const wanted = normalizeName(book);
        const found = (bookData.books || []).find(b =>
          [b.commonName, b.name, b.shortName, b.title].some(name => normalizeName(name) === wanted)
        );
        if (!found) throw new Error(book + " is not included in this translation. It contains " + (translation.numberOfBooks || "a partial number of") + " books.");
        const chapterResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/" + encodeURIComponent(found.id) + "/" + chapter + ".simple.json");
        if (!chapterResponse.ok) throw new Error("Could not load " + book + " " + chapter + " in this translation.");
        const chapterData = await chapterResponse.json();
        const verses = extractVerses(chapterData);
        if (!verses.length) throw new Error("No verses were returned for this chapter.");
        if (!active) return;
        onVerses(verses);
        onName(translation.name || translation.englishName || translationId);
        setStatus("Online chapter loaded · " + verses.length + " verses");
        setSavedOffline(Boolean(cached?.verses?.length));
      } catch (e) {
        if (!active) return;
        if (!navigator.onLine) {
          setError(e.message || "This chapter is not available offline.");
          if (!savedOffline) onVerses(null);
        } else {
          setError(e.message || "Translation could not be loaded.");
          if (!savedOffline) onVerses(null);
        }
        setStatus("Translation unavailable");
      } finally {
        if (active) setBusy(false);
      }
    };
    load();
    return () => { active = false; };
  }, [translationId, translations, book, chapter, onVerses, onName]);

  const changeLanguage = value => {
    setLanguage(value);
    setTranslationId(value === "English" ? "KJV" : "");
    onVerses(null);
    onName(value === "English" ? "King James Version (KJV · offline)" : value + " Bible");
    setStatus(value === "English" ? "Offline KJV Bible selected" : "Choose a translation for " + value);
    setError("");
  };

  const saveCurrentChapter = async () => {
    if (!translationId || translationId === "KJV") return;
    setBusy(true);
    setError("");
    try {
      const translation = selectedTranslation;
      const bookResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/books.json");
      if (!bookResponse.ok) throw new Error("Could not retrieve the book list.");
      const bookData = await bookResponse.json();
      const wanted = normalizeName(book);
      const found = (bookData.books || []).find(b =>
        [b.commonName, b.name, b.shortName, b.title].some(name => normalizeName(name) === wanted)
      );
      if (!found) throw new Error(book + " is not included in this translation.");
      const response = await fetch(API + "/" + encodeURIComponent(translationId) + "/" + encodeURIComponent(found.id) + "/" + chapter + ".simple.json");
      if (!response.ok) throw new Error("Could not download this chapter.");
      const data = await response.json();
      const verses = extractVerses(data);
      if (!verses.length) throw new Error("No verses were returned.");
      await saveCachedChapter({
        key: translationId + ":" + normalizeName(book) + ":" + chapter,
        translationId,
        translationName: translation?.name || translationId,
        language,
        book,
        chapter,
        verses,
        savedAt: new Date().toISOString()
      });
      onVerses(verses);
      onName(translation?.name || translationId);
      setSavedOffline(true);
      setStatus("Saved on this device · " + verses.length + " verses");
    } catch (e) {
      setError(e.message || "Could not save this chapter offline.");
    } finally {
      setBusy(false);
    }
  };

  return <div className="bible-language-tools">
    <div className="bible-language-row">
      <label>Bible language · first 100
        <select value={language} onChange={e => changeLanguage(e.target.value)}>
          {languages.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <label>Bible translation
        <select value={translationId} onChange={e => setTranslationId(e.target.value)}>
          {language === "English" && <option value="KJV">King James Version · Offline</option>}
          {options.map(t => <option key={t.id} value={t.id}>{t.name || t.englishName || t.id} · {t.numberOfBooks || "?"} books</option>)}
        </select>
      </label>
    </div>
    {selectedTranslation && <div className="bible-translation-meta">
      <span>{selectedTranslation.numberOfBooks === 66 ? "Complete 66-book catalogue entry" : (selectedTranslation.numberOfBooks || "Unknown") + " books available"}</span>
      <span>{selectedTranslation.textDirection === "rtl" ? "Right-to-left" : "Left-to-right"}</span>
      {selectedTranslation.licenseNotice && <span>{selectedTranslation.licenseNotice}</span>}
      {selectedTranslation.licenseUrl && <a href={selectedTranslation.licenseUrl} target="_blank" rel="noreferrer">Translation licence</a>}
    </div>}
    <div className="bible-language-status">
      <span>{catalogStatus} · {languages.length}/100 languages listed</span>
      <span>{status}</span>
      {savedOffline && <strong>Current chapter saved offline</strong>}
    </div>
    <div className="bible-language-actions">
      <button type="button" className="secondary-btn" onClick={saveCurrentChapter} disabled={busy || !translationId || translationId === "KJV" || !navigator.onLine}>
        {busy ? "Working…" : "↓ Save this chapter offline"}
      </button>
      {translationId === "KJV" && <span className="hint">KJV is already bundled with PRIMORA.</span>}
      {translationId !== "KJV" && <span className="hint">Saves the selected chapter on this device for offline use.</span>}
    </div>
    {error && <span className="translation-error">{error}</span>}
    {!translations.length && <span className="hint">Connect to the internet once to load the language catalogue.</span>}
  </div>;
}
