// One-time setup: signs in to the Google account that will hold the files,
// creates the Drive folder and prints the two values to add to Backend/.env.
// Run it on a computer with a browser:  npm run drive:auth
const crypto = require("crypto");
const http = require("http");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { drive, auth } = require("@googleapis/drive");

const PORT = 53682;
const REDIRECT = `http://127.0.0.1:${PORT}`;
const FOLDER_NAME = process.env.GOOGLE_DRIVE_FOLDER_NAME || "NLK Dashboard Uploads";

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_DRIVE_FOLDER_ID } = process.env;

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error("Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to Backend/.env first.");
  process.exit(1);
}

const oauth = new auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, REDIRECT);
const state = crypto.randomBytes(16).toString("hex");

const url = oauth.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: ["https://www.googleapis.com/auth/drive.file"],
  state,
});

const server = http.createServer(async (req, res) => {
  const params = new URL(req.url, REDIRECT).searchParams;
  if (params.get("state") !== state) {
    res.writeHead(400).end("Not the expected sign-in response.");
    return;
  }

  try {
    if (params.get("error")) throw new Error(params.get("error"));

    const { tokens } = await oauth.getToken(params.get("code"));
    oauth.setCredentials(tokens);

    let folderId = GOOGLE_DRIVE_FOLDER_ID;
    if (!folderId) {
      const { data } = await drive({ version: "v3", auth: oauth }).files.create({
        requestBody: { name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" },
        fields: "id",
      });
      folderId = data.id;
    }

    res.end("Done. You can close this tab and go back to the terminal.");
    console.log("\nAdd these lines to Backend/.env:\n");
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
    console.log(`GOOGLE_DRIVE_FOLDER_ID=${folderId}`);
  } catch (err) {
    res.writeHead(500).end("Sign-in failed, check the terminal.");
    console.error(`Sign-in failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("Open this link in your browser and allow access:\n");
  console.log(url);
});
