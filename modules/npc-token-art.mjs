const directory = "systems/trudvang-chronicles/assets/tokens";

export const DEFAULT_NPC_TOKEN = `${directory}/npc.webp`;

export function bestiaryTokenArt(id) {
  return `${directory}/bestiary/${id}.webp`;
}

export function pregeneratedTokenPortrait({id, race}) {
  if (race === "dwarf") return "dwarves";
  if (race === "elf") return "elves";
  const role = id.slice(id.indexOf("-") + 1);
  return role === "weaver" ? "vitner-weaver" : role;
}

export function pregeneratedTokenArt(profile) {
  return `${directory}/pregen/${pregeneratedTokenPortrait(profile)}.webp`;
}
