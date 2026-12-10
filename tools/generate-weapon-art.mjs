// Rebuild the square weapon and shield artwork from the official French source scans.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join, parse} from "node:path";
import sharp from "sharp";

const root = process.cwd();
const sourceDirectory = join(root, "game doc", "fr", "images", "armes");
const outputDirectory = join(root, "assets", "weapons");
const contentPath = join(root, "data", "starter-content.json");
const artwork = [
  ["barda_axi.jpeg", ["BattleAxe"]],
  ["barda_faldir.jpeg", ["BardaFaldir"]],
  ["barda_hammri.jpeg", ["BardaHammri"]],
  ["barda_klot.jpeg", ["BardaKlot"]],
  ["barda_makir.jpeg", ["BardaMakir"]],
  ["barda_swerd.jpeg", ["BardaSwerd"]],
  ["bastjur_kedja.jpeg", ["BastjurKedja"]],
  ["blodstor.jpg", ["Blodstor"]],
  ["bouclier_moyen.jpeg", ["MediumShield", "MediumFurShield", "MediumMetalShield"]],
  ["breid_spjot.jpeg", ["BreidSpjot"]],
  ["breid_swerd.jpeg", ["Broadsword"]],
  ["dropi_axi.jpeg", ["DropiAxi"]],
  ["glaaf.jpeg", ["Glaaf"]],
  ["grand_bouclier.jpeg", ["LargeShield", "LargeFurShield", "LargeMetalShield"]],
  ["hakk.jpeg", ["Hakk"]],
  ["hring_seax.jpeg", ["HringSeax"]],
  ["klubb.jpeg", ["Klubb"]],
  ["krossbogur.jpeg", ["Crossbow"]],
  ["krum_swerd.jpeg", ["KrumSwerd"]],
  ["lang_bogi.jpeg", ["Longbow"]],
  ["lill_spjot.jpeg", ["LillSpjot", "LillSpjotThrown"]],
  ["miekka.jpeg", ["Miekka", "MiekkaThrown"]],
  ["nagli_klubb.jpeg", ["NagliKlubb"]],
  ["petit_bouclier.jpeg", ["SmallShield", "SmallFurShield", "SmallMetalShield"]],
  ["seax.jpeg", ["Seax", "SeaxThrown"]],
  ["slingu.jpeg", ["Slingu"]],
  ["spjot.jpeg", ["LongSpear"]],
  ["split axi.jpeg", ["SplitAxi", "SplitAxiThrown"]],
  ["staaf_spjot.jpeg", ["StaafSpjot", "StaafSpjotThrown"]],
  ["stafur.jpeg", ["Stafur"]],
  ["stafur_slingu.jpeg", ["StafurSlingu"]],
  ["stakk_swerd.jpeg", ["StakkSwerd"]],
  ["stjorn_makir.jpeg", ["StjornMakir"]],
  ["tunkur_krossbogur.jpeg", ["TunkurKrossbogur"]],
  ["tve_bogi.jpeg", ["TveBogi"]],
  ["tvei_axi.jpeg", ["TwoHandedAxe"]],
  ["tvei_faldir.jpeg", ["TveiFaldir"]],
  ["tvei_hakk.jpeg", ["TveiHakk"]],
  ["tvei_hammri.jpeg", ["TveiHammri"]],
  ["tvei_klubb.jpeg", ["TveiKlubb"]],
  ["tvei_swerd.jpeg", ["TwoHandedSword"]],
  ["veidi_bogi.jpeg", ["HuntingBow"]],
  ["villtur_axi.jpeg", ["BeardedAxe"]],
  ["vitner_stafur.jpg", ["VitnerStafur"]],
  ["volk_krossbogur.jpeg", ["VolkKrossbogur"]]
];

const slug = filename => parse(filename).name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const content = JSON.parse(readFileSync(contentPath, "utf8"));
const itemById = new Map(content.items
  .filter(item => item.type === "weapon" || item.type === "shield")
  .map(item => [item.nameKey.split(".").at(-2), item]));
const mappedIds = new Set(artwork.flatMap(([, ids]) => ids));
const missing = [...itemById.keys()].filter(id => !mappedIds.has(id));
const unknown = [...mappedIds].filter(id => !itemById.has(id));
if (missing.length || unknown.length) {
  throw new Error(`Weapon artwork mapping mismatch; missing: ${missing.join(", ")}; unknown: ${unknown.join(", ")}`);
}
mkdirSync(outputDirectory, {recursive: true});

function foregroundBounds(raw, width, height, channels) {
  let left = width, top = height, right = -1, bottom = -1;
  let weightSum = 0, xSum = 0, ySum = 0, xxSum = 0, yySum = 0, xySum = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * channels;
    const brightness = (raw[offset] + raw[offset + 1] + raw[offset + 2]) / 3;
    if (brightness >= 248) continue;
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
    const weight = 248 - brightness;
    weightSum += weight; xSum += x * weight; ySum += y * weight;
    xxSum += x * x * weight; yySum += y * y * weight; xySum += x * y * weight;
  }
  if (right < left || !weightSum) throw new Error("Could not find artwork against the white scan background.");
  const meanX = xSum / weightSum, meanY = ySum / weightSum;
  const varianceX = xxSum / weightSum - meanX * meanX;
  const varianceY = yySum / weightSum - meanY * meanY;
  const covariance = xySum / weightSum - meanX * meanY;
  const axisDegrees = Math.atan2(2 * covariance, varianceX - varianceY) * 90 / Math.PI;
  return {left, top, right, bottom, axisDegrees};
}

for (const [source, itemIds] of artwork) {
  const inputPath = join(sourceDirectory, source);
  const decoded = await sharp(inputPath).flatten({background: "#ffffff"}).raw().toBuffer({resolveWithObject: true});
  const bounds = foregroundBounds(decoded.data, decoded.info.width, decoded.info.height, decoded.info.channels);
  const pad = Math.ceil(Math.max(bounds.right - bounds.left + 1, bounds.bottom - bounds.top + 1) * 0.02);
  const left = Math.max(0, bounds.left - pad), top = Math.max(0, bounds.top - pad);
  const right = Math.min(decoded.info.width, bounds.right + 1 + pad);
  const bottom = Math.min(decoded.info.height, bounds.bottom + 1 + pad);
  const width = right - left, height = bottom - top;
  if (width <= 0 || height <= 0 || left + width > decoded.info.width || top + height > decoded.info.height) {
    throw new Error(`Invalid crop for ${source}: ${JSON.stringify({left, top, width, height, image: decoded.info, bounds})}`);
  }
  const shield = itemIds.some(id => id.includes("Shield"));
  const angle = shield ? 0 : ((-45 - bounds.axisDegrees + 90) % 180 + 180) % 180 - 90;
  const cropBytes = await sharp(inputPath).extract({left, top, width, height}).toBuffer();
  const cropped = await sharp(cropBytes).rotate(angle, {background: "#ffffff"})
    .resize(460, 460, {fit: "inside", withoutEnlargement: false}).flatten({background: "#ffffff"}).png().toBuffer();
  const basename = `${slug(source)}.webp`;
  const targetPath = join(outputDirectory, basename);
  await sharp({create: {width: 512, height: 512, channels: 3, background: "#ffffff"}})
    .composite([{input: cropped, gravity: "centre"}]).webp({quality: 92, effort: 6}).toFile(targetPath);
  const img = `systems/trudvang-chronicles/assets/weapons/${basename}`;
  for (const id of itemIds) itemById.get(id).img = img;
}

writeFileSync(contentPath, `${JSON.stringify(content, null, 2)}\n`, "utf8");
console.log(`Generated ${artwork.length} 512×512 images and updated ${mappedIds.size} weapon/shield entries.`);
