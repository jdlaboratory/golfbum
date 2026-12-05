// 수정 비밀번호를 정하거나 바꿀 때 auth.json 을 새로 만든다.
//
//   node tools/make_auth.mjs <새 비밀번호>
//
// auth.json 에는 비밀번호 자체가 아니라 비밀번호로만 풀리는 확인값이 들어간다.
// 비밀번호를 바꾸면 공용 토큰도 지워지므로, 사이트에서 새 비밀번호로 들어가
// '관리자 · 공용 토큰 등록'을 한 번 다시 해야 한다.
import { webcrypto as crypto } from "crypto";
import { writeFileSync } from "fs";

const password = process.argv[2];
if (!password) {
  console.error("사용법: node tools/make_auth.mjs <새 비밀번호>");
  process.exit(1);
}

const ITER = 600000; // app.js 와 같아야 한다
const b64 = (u8) => Buffer.from(u8).toString("base64");
const salt = crypto.getRandomValues(new Uint8Array(16));
const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" },
  base,
  { name: "AES-GCM", length: 256 },
  false,
  ["encrypt"]
);
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("golfbum")));

const auth = { v: 1, iter: ITER, salt: b64(salt), check: { iv: b64(iv), ct: b64(ct) }, token: null };
writeFileSync(new URL("../auth.json", import.meta.url), JSON.stringify(auth, null, 2) + "\n");
console.log("auth.json 을 만들었습니다. (공용 토큰은 사이트에서 다시 등록)");
