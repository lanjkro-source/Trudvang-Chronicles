// Foundry's serialized Token constants are also needed by the offline pack builder.
const DISPLAY_ON_CONTROL = 10;
const DISPLAY_ON_HOVER = 30;
const CUSTOM_TURN_MARKER = 2;

export function tokenPrototypeDefaults({actorLink, disposition, vision = null}) {
  return {
    actorLink,
    disposition,
    lockRotation: true,
    displayName: DISPLAY_ON_HOVER,
    displayBars: DISPLAY_ON_CONTROL,
    bar1: {attribute: "resources.body"},
    bar2: {attribute: "resources.combat"},
    turnMarker: {mode: CUSTOM_TURN_MARKER, disposition: true},
    sight: vision
      ? {enabled: true, range: vision.range, visionMode: vision.mode, saturation: -1, attenuation: 0}
      : {enabled: true, range: 0, visionMode: "basic"},
    detectionModes: {
      lightPerception: {enabled: true, range: null},
      ...(vision ? {darkvision: {enabled: true, range: vision.range}} : {})
    }
  };
}
