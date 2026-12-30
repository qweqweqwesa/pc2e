import {mkdirSync,writeFileSync} from "node:fs";
function decode(name) {
  const raw=process.env[name]?.trim();
  if(!raw)throw Error("Missing GitHub Actions secret "+name);
  try {
    const data=JSON.parse(Buffer.from(raw,"base64").toString("utf8").replace(/^\uFEFF/,""));
    if(!data || typeof data!=="object" || data.private_key || data.type==="service_account")throw Error();
    return data;
  } catch {throw Error("Invalid client configuration in "+name)}
}
const firebase=decode("ARCHIVE_WINDOWS_FIREBASE_BASE64");
const oauth=decode("ARCHIVE_WINDOWS_OAUTH_BASE64");
if(!firebase.apiKey || !firebase.projectId || !oauth.installed?.client_secret ||
   !oauth.installed.client_id || oauth.installed.client_id!==firebase.desktopClientId ||
   oauth.installed.project_id!==firebase.projectId) throw Error("Check the Firebase and desktop OAuth project and client ID");
mkdirSync("config",{recursive:true});
for (const [file,data] of [["firebase-public.json",firebase],["google-desktop-oauth.json",oauth]]) {
  writeFileSync("config/"+file,JSON.stringify(data,null,2)+"\n",{mode:0o600});
}
console.log("Client registration validated.");
