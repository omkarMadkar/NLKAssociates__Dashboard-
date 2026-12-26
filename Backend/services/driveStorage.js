const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");

const StoredFile = require("../models/StoredFile");
const {
  isDriveEnabled,
  shouldDeleteLocal,
  getFolderId,
  getDrive,
} = require("../config/drive");

const UPLOADS_DIR = path.join(__dirname, "..", "uploads");
const RETRY_EVERY_MS = 5 * 60 * 1000;

const localPath = (filename) => path.join(UPLOADS_DIR, path.basename(filename));

const md5OfFile = async (filePath) => {
  const hash = crypto.createHash("md5");
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest("hex");
};

// A previous attempt may have reached Drive but stopped before MongoDB was
// updated. Looking the name up first avoids creating a second copy.
const findOnDrive = async (filename) => {
  const escaped = filename.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const { data } = await getDrive().files.list({
    q: `'${getFolderId()}' in parents and name = '${escaped}' and trashed = false`,
    fields: "files(id, md5Checksum)",
    pageSize: 10,
  });
  return data.files || [];
};

const uploadOne = async (record) => {
  const source = localPath(record.filename);
  const checksum = await md5OfFile(source);

  let remote = (await findOnDrive(record.filename)).find((f) => f.md5Checksum === checksum);

  if (!remote) {
    const { data } = await getDrive().files.create({
      requestBody: { name: record.filename, parents: [getFolderId()] },
      media: { mimeType: record.mimeType, body: fs.createReadStream(source) },
      fields: "id, md5Checksum",
    });
    remote = data;
  }

  if (remote.md5Checksum !== checksum) {
    throw new Error("Checksum of the Drive copy does not match the local file");
  }

  record.driveFileId = remote.id;
  record.status = "uploaded";
  record.lastError = "";
  await record.save();
};

// Removes the local copy only after Drive confirms it holds the same bytes.
const deleteLocalCopy = async (record) => {
  const source = localPath(record.filename);

  if (fs.existsSync(source)) {
    const { data } = await getDrive().files.get({
      fileId: record.driveFileId,
      fields: "md5Checksum, trashed",
    });
    if (data.trashed || data.md5Checksum !== (await md5OfFile(source))) {
      throw new Error("Drive copy is missing or different, local file kept");
    }
    await fs.promises.unlink(source);
  }

  record.localDeleted = true;
  record.lastError = "";
  await record.save();
};

const processRecord = async (record) => {
  try {
    if (record.status === "pending") await uploadOne(record);
    if (shouldDeleteLocal() && !record.localDeleted) await deleteLocalCopy(record);
  } catch (err) {
    record.attempts += 1;
    record.lastError = err.message;
    await record.save();
    console.error(`[Drive] ${record.filename}: ${err.message}`);
  }
};

const doProcessPending = async () => {
  const filter = shouldDeleteLocal()
    ? { $or: [{ status: "pending" }, { localDeleted: false }] }
    : { status: "pending" };

  // Files that failed less often go first, so one bad file cannot block others.
  const records = await StoredFile.find(filter).sort({ attempts: 1, createdAt: 1 });

  // One at a time, to stay gentle on the server's internet connection.
  for (const record of records) await processRecord(record);
};

let running = null;
let runAgain = false;

// Only one worker runs at a time. A call made while it is busy schedules one
// more pass, so newly added files are not left waiting for the timer.
const processPending = () => {
  if (running) {
    runAgain = true;
    return running;
  }

  running = (async () => {
    do {
      runAgain = false;
      await doProcessPending();
    } while (runAgain);
  })()
    .catch((err) => console.error(`[Drive] Worker failed: ${err.message}`))
    .finally(() => {
      running = null;
    });

  return running;
};

const addFile = ({ filename, originalName, mimeType, size }) =>
  StoredFile.updateOne(
    { filename },
    { $setOnInsert: { filename, originalName, mimeType, size } },
    { upsert: true },
  );

// Express middleware, placed after multer. The browser gets its response
// straight away; the copy to Drive happens in the background.
const queueDriveUpload = async (req, res, next) => {
  if (!isDriveEnabled()) return next();

  try {
    for (const file of req.files || []) {
      await addFile({
        filename: file.filename,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
      });
    }
    processPending();
  } catch (err) {
    // The file is still safe on disk; `npm run drive:migrate` picks it up later.
    console.error(`[Drive] Could not queue upload: ${err.message}`);
  }

  next();
};

// Handles /uploads/<name> when the file is no longer on the local disk.
const serveFromDrive = async (req, res, next) => {
  if (!isDriveEnabled()) return next();

  try {
    const record = await StoredFile.findOne({ filename: req.params.filename });
    if (!record || !record.driveFileId) return next();

    // Range lets the browser's PDF viewer request a file in parts.
    const headers = req.headers.range ? { Range: req.headers.range } : {};
    const response = await getDrive().files.get(
      { fileId: record.driveFileId, alt: "media" },
      { responseType: "stream", headers },
    );

    const header = (name) =>
      typeof response.headers.get === "function"
        ? response.headers.get(name)
        : response.headers[name];

    res.status(response.status);
    res.set("Content-Type", record.mimeType);
    res.set("Accept-Ranges", "bytes");
    for (const name of ["content-length", "content-range"]) {
      if (header(name)) res.set(name, header(name));
    }

    const body = response.data.pipe ? response.data : Readable.fromWeb(response.data);
    await pipeline(body, res);
  } catch (err) {
    // The browser closing the tab mid-download is not an error worth reporting.
    if (res.headersSent) return res.destroy();
    console.error(`[Drive] Could not read ${req.params.filename}: ${err.message}`);
    res.status(502).json({ success: false, message: "Could not fetch the file from Google Drive" });
  }
};

const startDriveWorker = () => {
  if (!isDriveEnabled()) return;
  processPending();
  setInterval(processPending, RETRY_EVERY_MS).unref();
};

module.exports = {
  UPLOADS_DIR,
  addFile,
  processPending,
  queueDriveUpload,
  serveFromDrive,
  startDriveWorker,
};
