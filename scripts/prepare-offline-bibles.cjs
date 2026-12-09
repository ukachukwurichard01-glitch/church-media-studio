const fs = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const manifest = require("../src/data/bible-offline-catalog.json");

const root = path.resolve(__dirname, "..");
const outputDir = path.join(root, "public", "bibles");
const vrefPath = path.join(root, "src", "data", "bible-vref.txt");

function countLines(text) {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

async function cachedPackIsValid(filePath, expectedLines) {
  try {
    const compressed = await fs.readFile(filePath);
    const text = zlib.gunzipSync(compressed).toString("utf8");
    return countLines(text) === expectedLines;
  } catch {
    return false;
  }
}

async function downloadPack(item, expectedLines) {
  const destination = path.join(outputDir, item.file + ".gz");
  if (await cachedPackIsValid(destination, expectedLines)) {
    return { file: item.file, cached: true };
  }

  const url = "https://raw.githubusercontent.com/" + manifest.source + "/" +
    manifest.sourceCommit + "/corpus/" + encodeURIComponent(item.file);

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
      if (!response.ok) throw new Error("HTTP " + response.status + " for " + item.file);
      const source = Buffer.from(await response.arrayBuffer());
      const text = source.toString("utf8");
      const actualLines = countLines(text);
      if (actualLines !== expectedLines) {
        throw new Error(item.file + " has " + actualLines + " rows; expected " + expectedLines + ".");
      }
      const compressed = zlib.gzipSync(source, { level: 9 });
      await fs.writeFile(destination, compressed);
      return { file: item.file, cached: false, bytes: compressed.length };
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError || new Error("Could not prepare " + item.file);
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  const requested = args.filter(arg => arg.startsWith("--file=")).map(arg => arg.slice(7));
  if (!all && requested.length === 0) {
    process.stdout.write("PRIMORA normal builds do not download Bible packs.\n");
    process.stdout.write("Prepare one language: npm.cmd run bibles:prepare -- --file=amo-amo.txt\n");
    process.stdout.write("Prepare all 100 languages: npm.cmd run bibles:prepare -- --all\n");
    return;
  }
  await fs.mkdir(outputDir, { recursive: true });
  const references = await fs.readFile(vrefPath, "utf8");
  const expectedLines = countLines(references);
  if (expectedLines !== manifest.verseReferenceCount) throw new Error("PRIMORA verse-reference index changed. Review the Bible pack manifest before building.");
  const selected = all ? manifest.translations : requested.map(file => {
    const item = manifest.translations.find(entry => entry.file === file);
    if (!item) throw new Error("Unknown Bible pack: " + file + ". Check bible-offline-catalog.json.");
    return item;
  });
  const unique = [...new Map(selected.map(item => [item.file, item])).values()];
  let next = 0, completed = 0;
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= unique.length) return;
      const result = await downloadPack(unique[index], expectedLines);
      completed += 1;
      const size = result.bytes ? " · " + (result.bytes / 1048576).toFixed(2) + " MB compressed" : " · cached";
      process.stdout.write("PRIMORA offline Bibles " + completed + "/" + unique.length + " · " + result.file + size + "\n");
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, unique.length) }, worker));
  if (all) {
    const attribution = [
      "# PRIMORA bundled Bible translations", "",
      "Source repository: https://github.com/" + manifest.source,
      "Pinned source commit: " + manifest.sourceCommit, "",
      "PRIMORA bundles these translation texts unchanged. Translation-specific copyright and licence terms remain in force. The licence shown below applies to each individual translation, not to the whole collection.", "",
      "| Language | Edition | Books | Copyright | Licence | Source |",
      "|---|---|---:|---|---|---|",
      ...manifest.translations.map(item => "| " + item.language.replace(/\|/g, "\\|") + " | " +
        String(item.shortTitle || item.title).replace(/\|/g, "\\|") + " | " + item.numberOfBooks + " | " +
        String(item.copyright || "See source licence").replace(/\|/g, "\\|") + " | " +
        item.licenseType + (item.licenseVersion ? " " + item.licenseVersion : "") + " | " +
        (item.sourceUrl || "").replace(/\|/g, "\\|") + " |")
    ].join("\n");
    await fs.writeFile(path.join(outputDir, "ATTRIBUTION.md"), attribution, "utf8");
  }
  process.stdout.write("\nPrepared " + unique.length + " offline Bible pack(s).\n");
}
main().catch(error => {
  console.error("\nOFFLINE BIBLE PREPARATION FAILED:", error.message || error);
  process.exitCode = 1;
});
