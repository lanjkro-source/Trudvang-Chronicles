import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import sharp from "sharp";
import {BESTIARY_ENTRIES} from "../modules/bestiary-catalog-data.mjs";
import {PREGENERATED_ACTORS} from "../modules/pregenerated-actor-data.mjs";
import {DEFAULT_NPC_TOKEN, bestiaryTokenArt, pregeneratedTokenArt, pregeneratedTokenPortrait} from "../modules/npc-token-art.mjs";

const check = process.argv.includes("--check");
const crops = JSON.parse(await readFile(new URL("./token-crops.json", import.meta.url), "utf8"));
const assetPath = path => path.replace(/^systems\/trudvang-chronicles\//, "");
const size = 256;
const svg = content => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">${content}</svg>`);
const mask = svg('<circle cx="128" cy="128" r="124" fill="white"/>');
const frame = svg('<circle cx="128" cy="128" r="118" fill="none" stroke="#2b180e" stroke-width="12"/>' +
  '<circle cx="128" cy="128" r="118" fill="none" stroke="#ff891f" stroke-width="8"/>');
const silhouette = svg('<rect width="256" height="256" fill="#302b26"/>' +
  '<circle cx="128" cy="94" r="34" fill="#f1e4ce"/>' +
  '<path d="M55 216v-10c0-35 33-61 73-61s73 26 73 61v10z" fill="#f1e4ce"/>');

const assets = new Map([[assetPath(DEFAULT_NPC_TOKEN), {source: silhouette}]]);
for (const {id, actor} of BESTIARY_ENTRIES) {
  // A crop records the normalized focal point, square size and optional portrait index.
  const crop = crops.bestiary[id];
  const portrait = actor.system.portraits[crop?.[3] ?? 0];
  assets.set(assetPath(bestiaryTokenArt(id)), {source: assetPath(portrait), crop});
}
for (const profile of PREGENERATED_ACTORS) {
  const portrait = pregeneratedTokenPortrait(profile);
  assets.set(assetPath(pregeneratedTokenArt(profile)), {source: `assets/art/journals/${portrait}.png`, crop: crops.pregen[portrait]});
}
assert(Object.keys(crops.bestiary).every(id => assets.has(assetPath(bestiaryTokenArt(id)))), "Unknown bestiary token crop.");

async function renderToken(source, [x, y, scale] = [.5, .5, 1]) {
  const image = sharp(source);
  const {width, height} = await image.metadata();
  const side = Math.max(1, Math.round(Math.min(width, height) * scale));
  const offset = (center, length) => Math.round(Math.max(0, Math.min(length - side, length * center - side / 2)));
  const square = await image.extract({left: offset(x, width), top: offset(y, height), width: side, height: side})
    .resize(size, size).flatten({background: "#e9dfcc"}).png().toBuffer();
  return sharp(square).ensureAlpha().composite([{input: mask, blend: "dest-in"}, {input: frame}])
    .webp({quality: 91, alphaQuality: 100}).toBuffer();
}

async function verifyToken(target) {
  const image = sharp(target);
  const {width, height, format, hasAlpha} = await image.metadata();
  assert.deepEqual([width, height, format, hasAlpha], [size, size, "webp", true], target);
  const pixels = await image.raw().toBuffer();
  const pixel = (x, y) => pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 4);
  for (const [x, y] of [[0, 0], [255, 0], [0, 255], [255, 255], [128, 0], [0, 128], [255, 128], [128, 255]]) {
    assert.equal(pixel(x, y)[3], 0, target);
  }
  for (const [x, y] of [[128, 10], [10, 128], [246, 128], [128, 246]]) {
    const [red, green, blue, alpha] = pixel(x, y);
    assert(red >= 225 && green >= 105 && green <= 170 && blue <= 65 && alpha === 255, `Missing orange rim: ${target}`);
  }
  assert.equal(pixel(128, 128)[3], 255, target);
}

for (const [target, {source, crop}] of assets) {
  if (typeof source === "string") await readFile(source);
  if (!check) {
    await mkdir(dirname(target), {recursive: true});
    await writeFile(target, await renderToken(source, crop));
  }
  await verifyToken(target);
}
console.log(`${check ? "Verified" : "Generated"} ${assets.size} round NPC token textures.`);
