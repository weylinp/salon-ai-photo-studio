const backgrounds: Record<string, Record<string, string>> = {
  winter: {
    realistic: "an elegant winter pet portrait studio, subtle snow accents, soft warm studio lighting, tasteful evergreen details",
    playful: "a cheerful Christmas-inspired portrait set with tasteful festive decorations, warm lights, and a playful seasonal atmosphere"
  },
  spring: {
    realistic: "a natural spring garden portrait setting with delicate flowers, fresh greenery, soft daylight, and professional depth of field",
    playful: "a bright cheerful spring set with colorful flowers, gentle pastel accents, and playful seasonal details"
  },
  summer: {
    realistic: "a refined summer outdoor portrait setting with warm sunshine, soft greenery, and natural professional lighting",
    playful: "a fun tasteful tropical summer portrait set with bright seasonal colors, subtle palm and sunshine details"
  },
  fall: {
    realistic: "a professional autumn portrait setting with warm foliage, a few tasteful pumpkins, and soft golden light",
    playful: "a playful fall portrait set with pumpkins, colorful autumn leaves, and warm seasonal colors"
  }
};

export function householdPortraitPrompt(season: string, style: string, dogCount: number) {
  const scene = backgrounds[season]?.[style] ?? backgrounds.winter.realistic;
  return `Create ONE cohesive, photorealistic group portrait using the dogs in the reference images. The reference images are separate individual portraits, and each contains one specific dog. Include exactly ${dogCount} dogs in the final image, one for each reference image. Preserve each dog as the same individual shown in its own reference: match its coat colors, markings, face, eyes, nose, ears, size, body proportions, and distinctive features. Keep the dogs visually separate and recognizable; do not blend their features, omit a dog, duplicate a dog, or add another animal. Arrange them naturally together in one group pose with realistic relative sizes, all dogs fully visible, with no ears, paws, or tails cut off. Use a single consistent scene: ${scene}. Give the group a balanced professional pet-photography composition, natural contact shadows, realistic fur, and consistent lighting. Do not reuse the separate backgrounds from the reference portraits. No text, logo, watermark, people, props covering the dogs, or collage/panel layout.`;
}

export function editPrompt(season: string, style: string, focusOnForegroundDog = false) {
  const scene = backgrounds[season]?.[style] ?? backgrounds.winter.realistic;
  const foregroundDogInstruction = focusOnForegroundDog
    ? `
OWNER OVERRIDE — FOREGROUND SUBJECT:
- The intended subject is the single prominent dog in the foreground.
- Preserve that foreground dog exactly, including identity, face, coat, markings, proportions, and pose.
- Remove any other partially visible dog or animal in the background, and replace that area with the selected seasonal scene.
- Do not include, duplicate, blend, or reconstruct the background animal in the final portrait.
- Do not change or replace the main foreground dog.
`
    : "";
  return `Edit this ONE original dog photograph. Replace only the background with ${scene}.

${foregroundDogInstruction}
SUBJECT PRESERVATION IS THE HIGHEST PRIORITY:
- Keep the exact same dog and preserve its recognizable identity.
- Preserve coat color, texture, markings, face, eyes, nose, ears, body shape, proportions, and expression.
- Keep the dog's pose and body position as close to the original as possible.
- Do not beautify, redesign, re-breed, or invent features.
- Do not add another dog, animal, person, or duplicate subject.
- Do not merge this image with any other image.
- Do not crop off the dog's ears, paws, tail, or body.
- Keep realistic fur edges and natural contact shadows.
- Do not place decorations over the dog.

REMOVE DISTRACTING GROOMING EQUIPMENT:
- Remove grooming loops, restraint loops, restraint leads, leashes, and grooming restraints that are visible in the photo.
- Remove grooming tables, table arms, grooming equipment, clippers, brushes, tools, towels, cords, and other distracting salon clutter.
- When removing an object, naturally reconstruct the area behind it with realistic fur only where needed and a coherent seasonal background.
- Do not remove, reshape, recolor, or replace any part of the dog to remove equipment. Keep the dog's anatomy and coat intact.
- Keep the dog's collar and other identifying accessories unless the user specifically asks to remove them.
- Do not remove ordinary body features, tags, or accessories that are part of the dog's appearance unless specifically requested.
- If a grooming restraint crosses or obscures the dog, remove only the restraint and carefully preserve the underlying dog; do not invent uncertain anatomy.

Create a polished professional pet-grooming portrait with realistic lighting and depth. Minor exposure and contrast improvement is acceptable. The dog must remain the same individual shown in the input. Output one portrait image, no collage, text, logo, or watermark.`;
}
