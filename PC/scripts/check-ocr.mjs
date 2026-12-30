import {files,read} from "./note-ocr-assets.mjs";
import {gunzipSync} from "node:zlib";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const errors=[];
try {require.resolve("tesseract.js")} catch {errors.push("tesseract.js is missing")}
for(const [name,[source]] of files){
  try {
    const bytes=read(source);
    if(!bytes.length)throw Error("empty asset");
    if(name.endsWith(".gz")&&!gunzipSync(bytes).length)throw Error("empty language model");
    if(name.endsWith(".wasm")&&!WebAssembly.validate(bytes))throw Error("invalid WebAssembly");
    console.log(name,bytes.length);
  }catch(error){errors.push(source+": "+error.message)}
}
if(errors.length){
 console.error("OCR resources are unavailable. Restore dependencies with npm ci in PC before building.");
 for(const error of errors)console.error(error);
 process.exitCode=1;
}
