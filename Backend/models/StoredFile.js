const mongoose = require("mongoose");

// One entry per uploaded file. Maps the local file name (the last part of
// `filePath` in TSRInitiation / Litigation records) to its Google Drive copy.
const storedFileSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true, unique: true },
    originalName: { type: String, default: "" },
    mimeType: { type: String, default: "application/octet-stream" },
    size: { type: Number, default: 0 },
    status: { type: String, enum: ["pending", "uploaded"], default: "pending", index: true },
    driveFileId: { type: String, default: "" },
    localDeleted: { type: Boolean, default: false },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: "" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("StoredFile", storedFileSchema);
