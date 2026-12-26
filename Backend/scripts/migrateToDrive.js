// Copies files already in Backend/uploads to Google Drive.
// Safe to run again: files that are already uploaded are not uploaded twice.
// Usage:  npm run drive:migrate
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const mongoose = require("mongoose");

const StoredFile = require("../models/StoredFile");
const { isDriveEnabled, getDrive } = require("../config/drive");
const { UPLOADS_DIR, addFile, processPending } = require("../services/driveStorage");

const MIME_TYPES = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const main = async () => {
  if (!isDriveEnabled()) throw new Error("Set GOOGLE_DRIVE_ENABLED=true in Backend/.env first");
  getDrive(); // fails early if a setting is missing

  await mongoose.connect(process.env.MONGO_URI);
  await StoredFile.init();

  const entries = await fs.promises.readdir(UPLOADS_DIR, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());

  for (const { name } of files) {
    const { size } = await fs.promises.stat(path.join(UPLOADS_DIR, name));
    await addFile({
      filename: name,
      originalName: name,
      mimeType: MIME_TYPES[path.extname(name).toLowerCase()] || "application/octet-stream",
      size,
    });
  }

  console.log(`Found ${files.length} file(s). Uploading...`);
  await processPending();

  const uploaded = await StoredFile.countDocuments({ status: "uploaded" });
  const pending = await StoredFile.countDocuments({ status: "pending" });
  const failed = await StoredFile.countDocuments({ lastError: { $ne: "" } });
  console.log(`Uploaded: ${uploaded}, pending: ${pending}, with errors: ${failed}`);
  if (pending || failed) process.exitCode = 1;
};

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
