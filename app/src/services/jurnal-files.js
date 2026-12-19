// Disk storage for Caiet + Outreach evidence (docs/design-caiet-outreach.md): data/jurnal/<area>/<id>/<uuid>.<ext>.
// Never served statically - only through the authorized routes (routes/caiet.js, routes/outreach.js).
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const sharp = require("sharp");
const { DomainError } = require("../domain/errors");
const { NOTEBOOK_FILE_MAX_SIZE } = require("../domain/rules");
const { originalName } = require("./assignment-files");

const root = () => path.resolve(process.env.JURNAL_DIR || path.join(__dirname, "..", "..", "data", "jurnal"));
const VIEW_WIDTH = 1600;
// Shown in the browser / the printable page; everything else downloads.
const INLINE_RE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/i;
const IMAGE_RE = /^image\/(png|jpe?g|webp|heic|heif)$/i;

function absPath(rel) {
  const abs = path.resolve(root(), String(rel || ""));
  if (!abs.startsWith(root() + path.sep)) throw new DomainError("NOT_FOUND", "Fișier negăsit.");
  return abs;
}

function check(file) {
  if (!file || !file.buffer) throw new DomainError("INVALID", "Fișier lipsă.");
  if (file.size > NOTEBOOK_FILE_MAX_SIZE) throw new DomainError("INVALID", `Fișier prea mare (max ${NOTEBOOK_FILE_MAX_SIZE / 1048576} MB).`);
}

// file = multer-like { buffer, size, mimetype, originalname } -> { filename, path, view_path, mime, size }.
// Images also get a resized JPEG "view" (phone photos are 3-5 MB; the printable page shows many).
async function save(relDir, file) {
  check(file);
  const filename = originalName(file);
  const ext = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 10);
  const id = crypto.randomUUID();
  const rel = path.join(relDir, id + ext);
  const abs = absPath(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, file.buffer);
  let viewRel = null;
  const mime = file.mimetype || "application/octet-stream";
  if (IMAGE_RE.test(mime)) {
    try {
      viewRel = path.join(relDir, `${id}.view.jpg`);
      await sharp(file.buffer).rotate().resize({ width: VIEW_WIDTH, withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(absPath(viewRel));
    } catch (err) {
      viewRel = null; // HEIC or a broken image: only the original is kept
    }
  }
  return { filename, path: rel, view_path: viewRel, mime, size: file.size };
}

function remove(...rels) {
  for (const rel of rels) {
    if (!rel) continue;
    try { fs.unlinkSync(absPath(rel)); } catch {}
  }
}

function removeDir(relDir) {
  fs.rmSync(absPath(relDir), { recursive: true, force: true });
}

// For the routes: { abs, name, mime, inline }.
function open(row, { original = false } = {}) {
  const useView = !original && row.view_path;
  const abs = absPath(useView ? row.view_path : row.path);
  if (!fs.existsSync(abs)) throw new DomainError("NOT_FOUND", "Fișier negăsit pe disc.");
  const mime = useView ? "image/jpeg" : (row.mime || "application/octet-stream");
  return { abs, name: row.filename, mime, inline: INLINE_RE.test(mime) };
}

const isImage = (row) => !!row.view_path || /^image\/(png|jpe?g|gif|webp)$/i.test(row.mime || "");

module.exports = { root, save, remove, removeDir, open, isImage, absPath };
