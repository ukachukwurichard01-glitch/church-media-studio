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

async function dbRequest(mode, operation) {
  const db = await openBibleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const request = operation(tx.objectStore(STORE_NAME));
    request.onsuccess = () => { const value = request.result; db.close(); resolve(value); };
    request.onerror = () => { const error = request.error; db.close(); reject(error); };
  });
}

const readRecord = key => dbRequest("readonly", store => store.get(key));
const saveRecord = record => dbRequest("readwrite", store => store.put(record));
const readAllRecords = () => dbRequest("readonly", store => store.getAll());
const deleteRecord = key => dbRequest("readwrite", store => store.delete(key));

function extractVerses(data) {
  const content = data?.chapter?.content || data?.content || [];
  return content.filter(item => item.type === "verse" || (item.verse && item.text))
    .map(item => Array.isArray(item.text) ? item.text.map(part => part.text || "").join("") : String(item.text || ""));
}

function normalizeName(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getChapterFromPack(pack, book, chapter) {
  const wanted = normalizeName(book);
  const selectedBook = (pack?.books || []).find(item =>
    [item.commonName, item.name, item.shortName, item.title, item.id].some(name => normalizeName(name) === wanted)
  );
  const selectedChapter = selectedBook?.chapters?.find(item =>
    Number(item.chapter?.number ?? item.number) === Number(chapter)
  );
  return selectedChapter ? extractVerses(selectedChapter) : [];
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
  const [packs, setPacks] = useState([]);
  const [packProgress, setPackProgress] = useState("");
  const [storageInfo, setStorageInfo] = useState({ bytes: 0, quota: 0 });

  const refreshPacks = async () => {
    try {
      const records = await readAllRecords();
      setPacks(records.filter(record => record.kind === "complete-translation" || record.kind === "book-pack"));
      const bytes = records.reduce((sum, record) => sum + new Blob([JSON.stringify(record)]).size, 0);
      const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : {};
      setStorageInfo({ bytes, quota: estimate.quota || 0 });
    } catch { setPacks([]); }
  };

  useEffect(() => {
    let active = true;
    const cached = (() => {
      try { return JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) || "null"); }
      catch { return null; }
    })();
    if (Array.isArray(cached) && cached.length) {
      setTranslations(cached);
      setCatalogStatus("Saved catalogue · " + cached.length + " translations");
    }
    fetch(API + "/available_translations.json")
      .then(response => { if (!response.ok) throw new Error("The online Bible catalogue could not be be loaded."); return response.json(); })
      .then(data => {
        if (!active) return;
        const all = (data.translations || []).filter(t =>
          t.id && (t.availableFormats || []).includes("json") && (t.languageEnglishName || t.languageName)
        );
        setTranslations(all);
        localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(all));
        setCatalogStatus("Live catalogue · " + all.length + " translations");
        setError("");
      })
      .catch(e => {
        if (!active) return;
        setCatalogStatus(cached?.length ? "Using saved catalogue · connect to refresh" : "Catalogue unavailable · connect once to load languages");
        if (!cached?.length) setError(e.message || "Bible catalogue unavailable.");
      });
    refreshPacks();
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

  const selectedPack = packs.find(pack => pack.translationId === translationId);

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
      let hasOfflineCopy = false;
      setBusy(true);
      setError("");
      try {
        const completePack = await readRecord(translationId + ":COMPLETE").catch(() => null);
        if (completePack?.data) {
          const offlineVerses = getChapterFromPack(completePack.data, book, chapter);
          if (offlineVerses.length) {
            if (!active) return;
            onVerses(offlineVerses);
            onName(translation.name || translation.englishName || translationId);
            setSavedOffline(true);
            hasOfflineCopy = true;
            setStatus("Offline Bible pack · " + offlineVerses.length + " verses");
            if (!navigator.onLine) return;
          } else if (!navigator.onLine) {
            throw new Error(book + " " + chapter + " is not in this downloaded pack.");
          }
        }
        const bookPack = await readRecord(translationId + ":BOOK:" + normalizeName(book)).catch(() => null);
        if (bookPack?.data) {
          const bookVerses = getChapterFromPack(bookPack.data, book, chapter);
          if (bookVerses.length) {
            if (!active) return;
            onVerses(bookVerses);
            onName(translation.name || translation.englishName || translationId);
            setSavedOffline(true);
            hasOfflineCopy = true;
            setStatus("Offline book pack · " + bookVerses.length + " verses");
            if (!navigator.onLine) return;
          }
        }
        const chapterKey = translationId + ":" + normalizeName(book) + ":" + chapter;
        const cached = await readRecord(chapterKey).catch(() => null);
        if (cached?.verses?.length) {
          if (!active) return;
          onVerses(cached.verses);
          onName(translation.name || translation.englishName || translationId);
          setSavedOffline(true);
          hasOfflineCopy = true;
          setStatus("Offline chapter ready · " + cached.verses.length + " verses");
          if (!navigator.onLine) return;
        }
        if (!navigator.onLine) throw new Error("This chapter is not downloaded. Connect to the internet and download the translation or chapter first.");
        setStatus("Loading " + (translation.name || translationId) + "…");
        const bookResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/books.json");
        if (!bookResponse.ok) throw new Error("This translation's book list is unavailable.");
        const bookData = await bookResponse.json();
        const wanted = normalizeName(book);
        const found = (bookData.books || []).find(b =>
          [b.commonName, b.name, b.shortName, b.title, b.id].some(name => normalizeName(name) === wanted)
        );
        if (!found) throw new Error(book + " is not included in this translation.");
        const chapterResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/" + encodeURIComponent(found.id) + "/" + chapter + ".simple.json");
        if (!chapterResponse.ok) throw new Error("Could not load " + book + " " + chapter + " in this translation.");
        const chapterData = await chapterResponse.json();
        const verses = extractVerses(chapterData);
        if (!verses.length) throw new Error("No verses were returned for this chapter.");
        if (!active) return;
        onVerses(verses);
        onName(translation.name || translation.englishName || translationId);
        setStatus("Online chapter loaded · " + verses.length + " verses");
      } catch (e) {
        if (!active) return;
        setError(e.message || "Translation could not be loaded.");
        setStatus("Translation unavailable");
        if (!hasOfflineCopy) onVerses(null);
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

  const downloadCompleteBible = async () => {
    if (!selectedTranslation || !translationId || translationId === "KJV") return;
    if (!navigator.onLine) { setError("Connect to the internet to download this Bible pack."); return; }
    const license = selectedTranslation.license || {};
    if (license.publicDomain !== true && license.derivatives !== "allowed") {
      const accepted = window.confirm(
        "This translation is not clearly marked as public domain or as allowing derivative copies. Check its licence before downloading a complete offline copy. Continue only if you have permission for personal offline storage."
      );
      if (!accepted) return;
    }
    setBusy(true);
    setError("");
    setPackProgress("Preparing " + (selectedTranslation.name || translationId) + "…");
    try {
      const response = await fetch(API + "/" + encodeURIComponent(translationId) + "/complete.simple.json");
      if (!response.ok) throw new Error("A complete offline file is not available for this translation. You can still save chapters individually.");
      const data = await response.json();
      if (!Array.isArray(data.books) || !data.books.length) throw new Error("The downloaded file did not contain Bible books.");
      const record = {
        key: translationId + ":COMPLETE",
        kind: "complete-translation",
        translationId,
        translationName: selectedTranslation.name || selectedTranslation.englishName || translationId,
        language,
        licenseUrl: selectedTranslation.licenseUrl || "",
        savedAt: new Date().toISOString(),
        data
      };
      await saveRecord(record);
      await refreshPacks();
      const current = getChapterFromPack(data, book, chapter);
      if (current.length) {
        onVerses(current);
        onName(record.translationName);
        setSavedOffline(true);
      }
      setStatus("Complete Bible downloaded · available offline");
      setPackProgress("Download complete · " + data.books.length + " books stored on this device.");
    } catch (e) {
      setError(e.message || "Could not download the complete Bible.");
      setPackProgress("");
    } finally {
      setBusy(false);
    }
  };

  const downloadCurrentBook = async () => {
    if (!selectedTranslation || !translationId || translationId === "KJV") return;
    if (!navigator.onLine) { setError("Connect to the internet to download this book."); return; }
    const license = selectedTranslation.license || {};
    if (license.publicDomain !== true && license.derivatives !== "allowed") {
      const accepted = window.confirm("Check this translation's licence before storing a complete book. Continue only if personal offline storage is permitted.");
      if (!accepted) return;
    }
    setBusy(true);
    setError("");
    setPackProgress("Finding chapters in " + book + "…");
    try {
      const booksResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/books.json");
      if (!booksResponse.ok) throw new Error("Could not load the translation's book list.");
      const booksData = await booksResponse.json();
      const wanted = normalizeName(book);
      const selectedBook = (booksData.books || []).find(item =>
        [item.commonName, item.name, item.shortName, item.title, item.id].some(name => normalizeName(name) === wanted)
      );
      if (!selectedBook) throw new Error(book + " is not included in this translation.");
      const chapterCount = Number(selectedBook.numberOfChapters || selectedBook.chapterCount || selectedBook.chapters?.length || 0);
      if (!chapterCount) throw new Error("The source did not provide a chapter count for " + book + ".");
      const chapters = [];
      for (let number = 1; number <= chapterCount; number++) {
        setPackProgress("Downloading " + book + " · chapter " + number + " of " + chapterCount + "…");
        const response = await fetch(API + "/" + encodeURIComponent(translationId) + "/" + encodeURIComponent(selectedBook.id) + "/" + number + ".simple.json");
        if (!response.ok) throw new Error("Download stopped at " + book + " chapter " + number + ". Your earlier saved content is preserved.");
        const data = await response.json();
        const verses = extractVerses(data);
        if (!verses.length) throw new Error("No verses returned for " + book + " chapter " + number + ".");
        chapters.push({ number, content: verses.map((text, index) => ({ type: "verse", verse: index + 1, text })) });
      }
      const record = {
        key: translationId + ":BOOK:" + normalizeName(book),
        kind: "book-pack",
        translationId,
        translationName: selectedTranslation.name || selectedTranslation.englishName || translationId,
        language,
        book,
        licenseUrl: selectedTranslation.licenseUrl || "",
        savedAt: new Date().toISOString(),
        data: { books: [{ commonName: book, name: book, id: selectedBook.id, chapters }] }
      };
      await saveRecord(record);
      await refreshPacks();
      const verses = getChapterFromPack(record.data, book, chapter);
      if (verses.length) {
        onVerses(verses);
        onName(record.translationName);
        setSavedOffline(true);
      }
      setStatus(book + " downloaded · available offline");
      setPackProgress(book + " saved · " + chapterCount + " chapters downloaded.");
    } catch (e) {
      setError(e.message || "Could not download this book.");
    } finally { setBusy(false); }
  };

  const saveCurrentChapter = async () => {
    if (!translationId || translationId === "KJV" || !navigator.onLine) return;
    setBusy(true);
    setError("");
    try {
      const translation = selectedTranslation;
      const bookResponse = await fetch(API + "/" + encodeURIComponent(translationId) + "/books.json");
      if (!bookResponse.ok) throw new Error("Could not retrieve the book list.");
      const bookData = await bookResponse.json();
      const wanted = normalizeName(book);
      const found = (bookData.books || []).find(b =>
        [b.commonName, b.name, b.shortName, b.title, b.id].some(name => normalizeName(name) === wanted)
      );
      if (!found) throw new Error(book + " is not included in this translation.");
      const response = await fetch(API + "/" + encodeURIComponent(translationId) + "/" + encodeURIComponent(found.id) + "/" + chapter + ".simple.json");
      if (!response.ok) throw new Error("Could not download this chapter.");
      const data = await response.json();
      const verses = extractVerses(data);
      if (!verses.length) throw new Error("No verses were returned.");
      await saveRecord({
        key: translationId + ":" + normalizeName(book) + ":" + chapter,
        kind: "chapter",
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

  const removePack = async pack => {
    if (!window.confirm("Remove the downloaded " + pack.translationName + " Bible pack from this device?")) return;
    try {
      await deleteRecord(pack.key);
      await refreshPacks();
      setStatus("Offline Bible pack removed from this device.");
      setSavedOffline(false);
    } catch (e) { setError(e.message || "Could not remove this Bible pack."); }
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
      {savedOffline && <strong>Offline reading ready</strong>}
    </div>
    <div className="bible-language-actions">
      <button type="button" className="primary-btn" onClick={downloadCompleteBible} disabled={busy || !translationId || translationId === "KJV" || !navigator.onLine}>
        {busy ? "Downloading…" : "↓ Download complete Bible for offline use"}
      </button>
      <button type="button" className="secondary-btn" onClick={saveCurrentChapter} disabled={busy || !translationId || translationId === "KJV" || !navigator.onLine}>
        Save this chapter
      </button>
      {translationId === "KJV" && <span className="hint">KJV is already bundled with PRIMORA.</span>}
      {translationId !== "KJV" && <span className="hint">Complete downloads require a published complete file. If unavailable, save chapters individually.</span>}
    </div>
    {packProgress && <div className="bible-language-status"><strong>{packProgress}</strong></div>}
    {translationId !== "KJV" && <button type="button" className="secondary-btn" onClick={downloadCurrentBook} disabled={busy || !translationId || !navigator.onLine}>↓ Download {book} offline</button>}
    <div className="bible-language-status">
      <span>Local Bible storage: {(storageInfo.bytes / 1048576).toFixed(2)} MB{storageInfo.quota ? " · estimated limit " + (storageInfo.quota / 1073741824).toFixed(1) + " GB" : ""}</span>
    </div>
    {packs.length > 0 && <div className="bible-offline-packs">
      <strong>Downloaded offline content ({packs.length})</strong>
      {packs.map(pack => <div className="bible-offline-pack" key={pack.key}>
        <span>{pack.translationName} · {pack.language}{pack.kind === "book-pack" ? " · " + pack.book : " · Complete Bible"}</span>
        <button type="button" className="secondary-btn" onClick={() => removePack(pack)}>Remove</button>
      </div>)}
    </div>}
    {error && <span className="translation-error">{error}</span>}
    {!translations.length && <span className="hint">Connect once to load the language catalogue. Downloaded Bibles remain available offline.</span>}
  </div>;
}
