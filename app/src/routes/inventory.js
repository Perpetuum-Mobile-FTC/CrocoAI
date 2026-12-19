// Inventar (docs/design-inventar.md §4): thin wrappers over services/inventory + services/inventory-photo.
const express = require("express");
const multer = require("multer");
const { requireAuth } = require("../middleware/auth");
const { wrap } = require("../middleware/error-handler");
const { DomainError } = require("../domain/errors");
const inventory = require("../services/inventory");
const photos = require("../services/inventory-photo");

const MAX_BYTES = 15 * 1024 * 1024;
const mp = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single("photo");
function upload(req, res, next) {
  mp(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new DomainError("INVALID", "Poza depășește 15 MB."));
    if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") return next(new DomainError("INVALID", "Trimite o singură poză (câmpul „photo”)."));
    next(err);
  });
}

const router = express.Router();
router.use(requireAuth);

// Catalog + stock
router.get("/", wrap((req, res) => {
  const items = inventory.list(req.user, { q: req.query.q || undefined, category: req.query.category || undefined, in_stock: req.query.in_stock === "1" });
  res.json({ ...inventory.meta(), ...inventory.rights(req.user), items });
}));
router.post("/items", wrap((req, res) => res.status(201).json({ item: inventory.createItem(req.user, req.body || {}) })));
router.get("/items/:id", wrap((req, res) => res.json({ item: inventory.getItem(req.user, req.params.id) })));
router.put("/items/:id", wrap((req, res) => res.json({ item: inventory.updateItem(req.user, req.params.id, req.body || {}) })));
router.delete("/items/:id", wrap((req, res) => { inventory.deleteItem(req.user, req.params.id); res.json({ ok: true }); }));
router.post("/items/:id/photo", upload, wrap(async (req, res) => res.json({ item: await inventory.setPhoto(req.user, req.params.id, req.file) })));
router.get("/items/:id/photo", wrap((req, res) => {
  const p = inventory.getPhoto(req.user, req.params.id);
  res.setHeader("Content-Type", p.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(p.data);
}));
router.get("/items/:id/log", wrap((req, res) => res.json({ log: inventory.itemLog(req.user, req.params.id, { limit: req.query.limit }) })));
router.post("/items/:id/stock", wrap((req, res) => res.status(201).json({ stock: inventory.addStock(req.user, req.params.id, req.body || {}) })));
router.put("/stock/:id", wrap((req, res) => res.json({ stock: inventory.updateStock(req.user, req.params.id, req.body || {}) })));
router.delete("/stock/:id", wrap((req, res) => { inventory.deleteStock(req.user, req.params.id, req.body || {}); res.json({ ok: true }); }));

// Necesar robot (BOM)
router.get("/bom", wrap((req, res) => res.json({ ...inventory.rights(req.user), ...inventory.bom(req.user, { robot: req.query.robot }) })));
router.post("/bom", wrap((req, res) => res.json({ line: inventory.setBom(req.user, req.body || {}) })));
router.put("/bom/:id", wrap((req, res) => res.json({ line: inventory.updateBom(req.user, req.params.id, req.body || {}) })));
router.delete("/bom/:id", wrap((req, res) => { inventory.deleteBom(req.user, req.params.id); res.json({ ok: true }); }));

// De cumpărat
router.get("/shopping", wrap((req, res) => res.json(inventory.shopping(req.user, { robot: req.query.robot }))));
router.post("/orders", wrap((req, res) => res.status(201).json({ order: inventory.createOrder(req.user, req.body || {}) })));
router.put("/orders/:id", wrap((req, res) => res.json({ order: inventory.updateOrder(req.user, req.params.id, req.body || {}) })));
router.delete("/orders/:id", wrap((req, res) => { inventory.deleteOrder(req.user, req.params.id); res.json({ ok: true }); }));

// Adaugă din poză (AI draft -> review -> confirm)
router.get("/drafts", wrap((req, res) => res.json({ drafts: photos.listDrafts(req.user) })));
router.post("/drafts", upload, wrap(async (req, res) => {
  const draft = await photos.createDraft(req.user, { buffer: req.file && req.file.buffer, location: (req.body || {}).location, channel: "web" });
  res.status(201).json({ draft });
}));
router.get("/drafts/:id", wrap((req, res) => res.json({ draft: photos.getDraft(req.user, req.params.id) })));
router.post("/drafts/:id/confirm", wrap((req, res) => res.json(photos.confirmDraft(req.user, req.params.id, req.body || {}))));
router.post("/drafts/:id/cancel", wrap((req, res) => res.json({ draft: photos.cancelDraft(req.user, req.params.id) })));

module.exports = router;
