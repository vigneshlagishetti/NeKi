import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.join(root, "public", "ocr");
const coreDestination = path.join(destination, "core");
const languageDestination = path.join(destination, "lang");

await Promise.all([
  mkdir(coreDestination, { recursive: true }),
  mkdir(languageDestination, { recursive: true }),
]);

const coreFiles = [
  "tesseract-core-relaxedsimd-lstm.wasm.js",
  "tesseract-core-relaxedsimd-lstm.wasm",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-lstm.wasm",
];
const coreSource = path.join(root, "node_modules", "tesseract.js-core");
const workerSource = path.join(
  root,
  "node_modules",
  "tesseract.js",
  "dist",
  "worker.min.js",
);

async function copyIfChanged(source, target) {
  try {
    const [sourceBytes, targetBytes] = await Promise.all([
      readFile(source),
      readFile(target),
    ]);
    if (sourceBytes.equals(targetBytes)) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await copyFile(source, target);
}

await Promise.all([
  copyIfChanged(workerSource, path.join(destination, "worker.min.js")),
  ...coreFiles.map((file) =>
    copyIfChanged(path.join(coreSource, file), path.join(coreDestination, file)),
  ),
  ...["eng", "tel"].map((language) =>
    copyIfChanged(
      path.join(
        root,
        "node_modules",
        "@tesseract.js-data",
        language,
        "4.0.0_best_int",
        language + ".traineddata.gz",
      ),
      path.join(languageDestination, language + ".traineddata.gz"),
    ),
  ),
]);

console.log("Local English and Telugu photo-list OCR assets are ready.");
