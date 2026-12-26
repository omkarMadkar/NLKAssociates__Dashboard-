const { drive, auth } = require("@googleapis/drive");

// Read env values lazily so dotenv has already run by the time they are used.
const isDriveEnabled = () => process.env.GOOGLE_DRIVE_ENABLED === "true";
const shouldDeleteLocal = () => process.env.GOOGLE_DRIVE_DELETE_LOCAL === "true";
const getFolderId = () => process.env.GOOGLE_DRIVE_FOLDER_ID;

const REQUIRED = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
  "GOOGLE_DRIVE_FOLDER_ID",
];

const missingDriveSettings = () => REQUIRED.filter((key) => !process.env[key]);

let client = null;

const getDrive = () => {
  if (client) return client;

  const missing = missingDriveSettings();
  if (missing.length) {
    throw new Error(`Missing Google Drive settings in .env: ${missing.join(", ")}`);
  }

  const oauth = new auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
  );
  oauth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });

  client = drive({ version: "v3", auth: oauth });
  return client;
};

module.exports = {
  isDriveEnabled,
  shouldDeleteLocal,
  getFolderId,
  missingDriveSettings,
  getDrive,
};
