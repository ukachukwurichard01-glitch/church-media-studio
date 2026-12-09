# PRIMORA Bible repository sources

PRIMORA's Bible language selector no longer uses the HelloAO Bible API.

## Sources

- Translation catalogue and source files: [BibleNLP/ebible](https://github.com/BibleNLP/ebible)
  - `metadata/translations.csv` supplies translation names, language codes, book coverage, redistribution and download flags.
  - `metadata/lang_details.tsv` maps translations to the repository's corpus filenames.
  - `corpus/` contains the verse-aligned text files.
  - `metadata/licenses/` contains source copyright/licence notices where supplied.
- Verse reference order: [DavidBaines/ebible_data](https://github.com/davidbaines/ebible_data), `metadata/vref.txt`.
  - The index contains 41,899 references. Corpus line N maps to reference line N.

## Current bundled catalogue

The generated catalogue in `src/data/bible-catalog.json` currently contains 1,068 downloadable, redistributable translation entries, 871 distinct ISO language codes and 891 display-language labels (including separate dialect labels). It includes Nigerian language resources such as Hausa, Igbo, Yoruba, Amo, Ika, Ikwere, Busa, Bokobaru and others. The exact available book coverage differs by translation; the selector displays its Old Testament and New Testament book counts.

Only source entries marked both `Redistributable=True` and `downloadable=True` are included. Entries marked non-redistributable, including the current Nigerian Pidgin entry, are excluded. Translation-specific copyright and licence metadata is retained in the catalogue.

## Offline behaviour

1. The language catalogue and verse-reference index are bundled in PRIMORA.
2. When a user selects a translation and chooses **Download translation for offline use**, PRIMORA downloads that translation's plain-text corpus file from the GitHub repository.
3. PRIMORA maps the downloaded lines to Bible book/chapter/verse references using the bundled `vref.txt` index.
4. The downloaded text is saved in local IndexedDB storage. After that, the translation can be read without an internet connection.
5. Users can remove downloaded translations from the local storage manager.

The app does not call a Bible API. Internet access is needed only to download a translation that has not already been saved on the device. The bundled King James Version remains available offline.

## Licensing

The source repository states that the Bible texts have their own licences; the repository's software licence does not automatically apply to the texts. PRIMORA retains each entry's copyright, licence type and licence URL where available. Users must follow the individual translation's terms, especially attribution, non-commercial and no-derivatives conditions. Do not assume that every translation may be redistributed with a commercial PRIMORA installer.

## Data format verification

The repository README describes one verse per line aligned to the canonical `vref.txt` list. The Hausa, Igbo and Yoruba corpus files were checked against the 41,899-line reference index; each contains 41,899 aligned rows after removing its final newline.
